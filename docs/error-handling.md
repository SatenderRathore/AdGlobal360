# Error handling

This covers the error types, the transformation errors, the NHTSA HTTP client, the database, ingestion policy and GraphQL errors. The full plan is in [ROADMAP.md §7](../ROADMAP.md#7-error-handling-strategy).

## Principles

- **Classify where the failure happens.** Each failure becomes a typed `AppError` with a stable `code`, a `retryable` flag and structured `context` for logs.
- **Retry only what's known to be transient.** Errors we don't recognize are rethrown untouched, never retried.
- **Log or throw, never both.** A component either handles an error (and logs it) or throws it for its caller to handle. The HTTP client logs each *retry*, but throws the final error.

## Error types (`src/common/errors`)

| Class | `code` | Retryable | Raised when |
|---|---|---|---|
| `NetworkError` | `NETWORK_ERROR` | yes | `kind: 'timeout'`: the per-attempt deadline expired, during headers or body. `kind: 'connection'`: DNS failure, refused connection, reset, or a socket closed mid-body. `context.causeCode` keeps the system code (`ECONNREFUSED`, `ENOTFOUND`, `UND_ERR_SOCKET`) |
| `HttpStatusError` | `HTTP_STATUS_ERROR` | 408, 429, 5xx except 501/505 | The upstream answered with a non-2xx status. Carries `status`, `retryAfterMs` (from `Retry-After`) and a 200-character body sample |
| `AbortedError` | `ABORTED` | no | The caller's `AbortSignal` fired (for example on shutdown). The signal's reason is kept as `cause` |
| `XmlParseError` | `XML_PARSE_ERROR` | no | The body isn't well-formed XML (empty, truncated, an HTML error page) |
| `TransformationError` | `TRANSFORMATION_ERROR` | no | The XML is valid but not the expected document: wrong structure, `Count` mismatch, or another make's data |
| `ConfigValidationError` | `CONFIG_INVALID` | no | Startup configuration is invalid; the process exits with code 1 |

Parse and validation errors are never retried: the same request would return the same bad document.

## The HTTP client

`NhtsaClient` implements `VehicleSourcePort`. Each call goes through three layers:

```mermaid
flowchart LR
  C["NhtsaClient.fetchVehicleTypes(makeId)"] --> R["withRetry<br/>full jitter, Retry-After"]
  R --> F["fetchText<br/>one GET, per-attempt deadline"]
  F --> N[(NHTSA vPIC)]
  C --> P["parseVehicleTypesXml<br/>(pure domain)"]
```

### Timeouts and cancellation

Each attempt gets its own `AbortSignal.timeout(HTTP_TIMEOUT_MS)`, combined with the caller's signal through `AbortSignal.any`. The same signal guards reading the body, so a body that trickles in slowly also times out.

When a request fails, the classification depends on which signal fired:

- **The caller's signal:** `AbortedError`. It is never retried, and it also cuts a backoff wait short.
- **The deadline:** `NetworkError('timeout')`, which is retried.

### Retries

- **Up to `HTTP_MAX_RETRIES` retries after the first attempt** (default 3, so at most 4 attempts).
- **Waits use exponential backoff with full jitter:** a random wait in `[0, min(max, base · 2^retry))`. With the defaults, the ceilings are 500 ms, 1 s and 2 s. Randomizing the whole interval spreads out many workers that failed in the same outage, instead of having them retry in lockstep.
- **`Retry-After` is a floor with a budget:**
  - The wait is `min(retryAfter + jitter, HTTP_RETRY_MAX_DELAY_MS)`.
  - If the server asks for longer than the max delay, the call fails immediately instead of stalling a worker.
  - Both header forms are parsed: delay-seconds and HTTP-date.

### Statuses

| Status | Retried | Why |
|---|---|---|
| 408, 429 | yes | The upstream is pushing back; the request itself is fine |
| 500, 502, 503, 504, other 5xx | yes | Usually transient |
| 501, 505 | no | "Not implemented" and "version not supported" will never work |
| other 4xx | no | The request is wrong; repeating it won't help |

### Logs

| Event | Level | Fields |
|---|---|---|
| `nhtsa.request` | `debug` | `operation`, `makeId`, `status`, `attempts`, `bodyLength`, `durationMs` |
| `nhtsa.request.retry` | `warn` | `operation`, `makeId`, `attempt`, `maxRetries`, `delayMs`, `err` (the classified error, via `toLog()`) |

The final failure isn't logged by the client. The caller logs it once, with run context.

### Bounded concurrency

`mapWithConcurrency(items, n, fn, { signal })` runs at most `n` calls at once and keeps results in input order. If a call rejects or the signal aborts, no new items start. Calls already in flight are awaited, then the promise rejects, so no work outlives the call. The ingestion fan-out (phase 5) passes an `fn` that returns a `Result` instead of throwing, so one failed make can't sink the batch.

## Verified against real sockets

`test/integration/nhtsa-client.e2e-spec.ts` runs the real client (global fetch, real timers) against a local HTTP server. It checks resets, connections dropped halfway through the body, timeouts, refused connections, a 503 with `Retry-After` followed by success, and a 404 that isn't retried.

One real-world case it exposed: with keep-alive, a pooled socket that the server had already closed fails with `UND_ERR_SOCKET` before the request reaches the server. Retrying connection errors covers it.

## The database

### `PersistenceError`

Every repository method turns failures into `PersistenceError` (`code: PERSISTENCE_ERROR`) through `toPersistenceError`. `retryable` is true only when a repeat can succeed:

| Signal | Retryable values |
|---|---|
| Prisma code | `P1001` unreachable, `P1002`/`P1008` timeouts, `P1017` connection closed, `P2024` pool timeout, `P2034` write conflict or deadlock, `P2037` too many connections |
| Driver-adapter `kind` | `DatabaseNotReachable`, `ConnectionClosed`, `SocketTimeout`, `TooManyConnections`, `TransactionWriteConflict` |
| SQLSTATE | class `08` (connection), `40001` (serialization), `40P01` (deadlock), `53300`, `57P01`–`57P03` (server shutting down or starting) |
| node-postgres message | `Connection terminated…`, `timeout exceeded when trying to connect` (raised with no code at all) |

Several signals are needed because, with Prisma 7's driver adapter, **raw queries report a database outage as the generic `P2010`**. Only model queries get `P1001`. The adapter `kind` is then the only clue. These shapes were probed against real failures and are pinned by unit tests.

Constraint violations, invalid input and SQL errors are not retryable. The log context includes `operation`, `prismaCode`, `adapterKind` and `sqlState`.

`IngestionLockLostError` (`INGESTION_LOCK_LOST`, not retryable) means the run was declared abandoned by another process before it could commit. The transaction rolls back and nothing is written.

### Readiness

- **`/health` (liveness)** has no dependencies, so a database outage never causes restart loops.
- **`/ready` (readiness)** runs `SELECT 1` with a 1.5 s timeout and returns 503 while the database is down.

The response body says only `"status": "down", "message": "Database unavailable"`. The classified error goes to the logs (`event: health.database_down`). Terminus' built-in Prisma indicator would have put the driver's error text (host, port, Prisma internals) in the public body.

The connection pool connects lazily, with a 5 s connect timeout, and replaces broken connections on its own. A database outage therefore doesn't stop the service from starting, and recovery needs no restart.

## GraphQL errors

`formatGraphqlError` (`src/common/graphql/format-error.ts`) decides what a client may see. It is the only place that does, and it has a 100% coverage gate.

| What happened | Client sees | Logged as |
|---|---|---|
| Our own `InvalidInputError`, `UnauthenticatedError`, `FeatureDisabledError`, `IngestionAlreadyRunningError` | Their message and `extensions.code` (`BAD_USER_INPUT`, `UNAUTHENTICATED`, `FEATURE_DISABLED`, `INGESTION_ALREADY_RUNNING`) | `graphql.client_error`, `warn` |
| Syntax, validation, depth limit or variable coercion problems (raised by GraphQL itself) | Their message and `GRAPHQL_PARSE_FAILED` / `GRAPHQL_VALIDATION_FAILED` / `BAD_USER_INPUT` | Only in the `graphql.request` line |
| Anything else: `PersistenceError`, a bug, a driver message | `Internal server error`, `INTERNAL_SERVER_ERROR`; no stack, no details | `graphql.error`, `error`, with the real cause |

Every error gets `extensions.requestId` (the `x-request-id` header and the `requestId` in the logs), added by the observability plugin, so a client report finds its log lines. Nest's default resolver exception handler is replaced by a re-throwing filter, so each error is logged once, at the right level, rather than as a stack trace for every bad `first` argument.

Order of checks for `triggerIngestion`: the API key first (an anonymous caller learns nothing about the feature flag), then the flag, then the lock. Without a configured `ADMIN_API_KEY` nobody is authenticated.

## Ingestion policy

Failures of single makes are expected at 12,500 calls; failures of the whole run must never damage served data. Details and the table of outcomes are in [ingestion-pipeline.md](ingestion-pipeline.md#policies).

- Per-make failures are values (a `Result`), never exceptions, so one bad make cannot reject the batch.
- `INGESTION_BREAKER_THRESHOLD` consecutive failures stop the run early.
- Above `INGESTION_MAX_FAILURE_RATIO` the run is `FAILED` and nothing is written; at or under it the run commits as `PARTIAL` and failed makes keep their previous types.
- A failed makes list, an empty one, or one under half the stored count fails the run.
- The data and the run's final status commit in one transaction. If the lock was lost meanwhile (`IngestionLockLostError`), the transaction rolls back.
- On shutdown the run is aborted, not committed, and marked `FAILED`.
- Whatever fails, the previous snapshot keeps being served.
