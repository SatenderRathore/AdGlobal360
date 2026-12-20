# Logging

Structured JSON on stdout through pino (`nestjs-pino`), so framework logs are JSON as well. Shipping and retention belong to the platform. Set `LOG_PRETTY=true` for readable local output and `LOG_LEVEL` to tune volume.

## Conventions

- Every line that matters has an `event` field with a stable name; filter on it, not on the message.
- **Correlation:** `requestId` is the incoming `x-request-id` or a generated UUID. It is echoed in the response header and in `extensions.requestId` of GraphQL errors. Ingestion lines carry `runId`.
- **Errors** are logged with `err` from `toLog()`: `code`, `retryable`, `message`, structured context, and the cause chain.
- **Log or throw, never both.** Retries are logged as they happen; the final failure is logged once by the caller.
- **Redaction:** `authorization`, `cookie`, `x-api-key`, and fields named `password`, `apiKey`, `databaseUrl`, `DATABASE_URL`, `ADMIN_API_KEY` become `[REDACTED]`. Config errors list variable names, never values.
- **Volume:** per-request upstream success is `debug`. Progress is one `info` line per 1,000 makes.

## Events

| Event | Level | Meaning |
|---|---|---|
| `app.startup` / `app.shutdown` | info | Port, environment, flags / signal and duration |
| `config.invalid` | fatal | Startup refused; issues list variable names and reasons |
| `ingestion.started` | info | `runId`, `trigger` |
| `ingestion.makes_fetched` | info | Makes found (and after the limit) |
| `ingestion.records_rejected` | warn | Invalid records skipped inside a valid document |
| `ingestion.progress` | info | Every 1,000 makes: done, succeeded, failed |
| `ingestion.make_failed` | warn | One make's types could not be fetched |
| `ingestion.finished` | info | Final status, stats, `durationMs` |
| `ingestion.failed` | error | Run failed: reason, error |
| `ingestion.skipped` / `ingestion.startup_fresh` | info | Another run holds the lock / snapshot is fresh |
| `ingestion.abandoned_run_released` | warn | A stale `RUNNING` row was closed |
| `ingestion.heartbeat_failed` / `ingestion.lock_lost` | warn / error | Heartbeat trouble; another process took over, nothing is committed |
| `ingestion.startup_failed` / `.schedule_failed` / `.cli_failed` / `.fail_record_failed` | error | A trigger or the failure bookkeeping itself failed |
| `ingestion.scheduled` | info | Cron registered |
| `nhtsa.request` | debug | One upstream call: status, attempts, `durationMs` |
| `nhtsa.request.retry` | warn | Attempt, delay, classified error |
| `graphql.request` | info | Operation name, `durationMs`, error count |
| `graphql.client_error` | warn | Input, auth or flag error shown to the client |
| `graphql.error` | error | Unexpected error; the client saw only a generic message |
| `health.database_down` | warn | `/ready` could not reach the database |
| `db.pool_error` | warn | Idle pool client error |

## Useful queries

```bash
# everything about one failed run
npm run start:prod | jq 'select(.runId == "<uuid>")'
# which makes failed and why
... | jq 'select(.event == "ingestion.make_failed") | {makeId, err}'
```
