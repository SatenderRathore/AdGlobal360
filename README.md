# Vehicle Data Service

A backend service that pulls XML from the public [NHTSA vPIC API](https://vpic.nhtsa.dot.gov/api/), transforms it into one unified JSON structure, stores it in PostgreSQL and serves it through a single GraphQL endpoint.

> **Status:** phases 0–10 of [ROADMAP.md](ROADMAP.md) are code complete (including Docker, CI and these docs). Not yet seen: a Docker build, the CI run on GitHub, and a full live ingestion (see [Measured results](#measured-results)). Without Docker on the development machine, the database suites were run against PGlite through `TEST_DATABASE_URL` (all pass except two rollback tests that hit a PGlite limitation).

## Documentation

| Doc | Contents |
|---|---|
| [docs/architecture.md](docs/architecture.md) | Layers, dependency rules, component diagram |
| [docs/ingestion-pipeline.md](docs/ingestion-pipeline.md) | Sequence diagram, stages, failure policies, triggers |
| [docs/error-handling.md](docs/error-handling.md) | Error taxonomy, retries, database and GraphQL errors, ingestion policy |
| [docs/logging.md](docs/logging.md) | Conventions, redaction, every event |
| [docs/configuration.md](docs/configuration.md) | Every environment variable and its precedence |
| [schema.gql](schema.gql) | The generated GraphQL schema |
| [ROADMAP.md](ROADMAP.md) | Design rationale and decisions D1–D43 |

## Tech stack

| Area | Choice |
|---|---|
| Runtime | Node.js 26 (LTS), ESM |
| Framework | NestJS 12 |
| Language | TypeScript 6.0, `strict` + `noUncheckedIndexedAccess` |
| Database | PostgreSQL 17, Prisma 7.10 (driver adapter `@prisma/adapter-pg`) + raw SQL for bulk writes |
| Validation | Zod 4 (configuration and upstream payloads) |
| XML | fast-xml-parser 5 |
| Logging | pino via nestjs-pino (JSON) |
| Tests | Vitest 5 + supertest + Testcontainers (real PostgreSQL) |
| Lint / format | oxlint (type-aware) + Prettier |

## Quick start (Docker)

```bash
docker compose up --build        # Postgres + app; migrations run on start
# open http://localhost:3000/graphql and run: query { latestIngestionRun { status makesSucceeded } }
```

Ingestion is capped at 200 makes by default; override with `INGESTION_MAKES_LIMIT=0 docker compose up --build` for all makes.

## Quick start (local)

Prerequisites: Node.js 26 (`nvm use`), and Docker for the database.

```bash
nvm use
npm ci                          # also generates the Prisma client (postinstall)
cp .env.example .env
docker compose up -d postgres
npm run db:deploy               # apply the migrations
npm run start:dev
```

```bash
curl -i localhost:3000/health   # liveness: {"status":"ok",...}
curl -i localhost:3000/ready    # readiness: 200 with the database up, 503 without it
```

## Scripts

| Command | What it does |
|---|---|
| `npm run start:dev` | Run with watch mode and pretty logs |
| `npm run build` / `npm run start:prod` | Compile to `dist/` / run the compiled app |
| `npm run typecheck` | `tsc --noEmit` over sources and tests |
| `npm run lint` | oxlint with type-aware rules (including architecture rules, see below) |
| `npm run format` / `format:check` | Prettier |
| `npm test` / `npm run test:cov` | Unit tests / with coverage gates |
| `npm run test:e2e` | Boots the real Nest application and tests it over HTTP |
| `npm run test:ci` | Coverage + e2e with JUnit reports in `reports/` (used by CI) |
| `npm run verify` | Everything CI checks, locally |
| `npm run fixtures:capture` | Re-capture real NHTSA responses into `test/fixtures/nhtsa/` |
| `npm run schema:generate` / `schema:check` | Write `schema.gql` from the code / fail if the committed copy is stale (a test checks this too) |
| `npm run db:deploy` | Apply pending migrations (`prisma migrate deploy`) |
| `npm run db:migrate` | Development: create a migration from `schema.prisma` changes and apply it |
| `npm run db:generate` | Regenerate the Prisma client into `src/generated/prisma` (runs on `npm ci`) |

## Configuration

Environment variables, validated with Zod at startup. An invalid config exits with code 1 and one structured log line. See **[docs/configuration.md](docs/configuration.md)** for every variable, its default and the precedence rules. `.env.example` is a ready-to-copy development setup.

## Architecture

```
src/
├── main.ts                 # validates config first, then boots Nest; crash and shutdown handling
├── app.module.ts           # AppModule.forRoot(config)
├── config/                 # Zod schema, env-file loading, AppConfigService
├── common/                 # framework-free: error taxonomy, Result type
├── logging/                # pino options, request ids, lifecycle events
├── database/               # PrismaService (pg pool), database error classification
├── health/                 # GET /health (liveness), GET /ready (database check)
├── generated/prisma/       # Prisma client (generated, gitignored)
└── vehicles/
    ├── vehicles.module.ts  # binds VEHICLE_SOURCE → NhtsaClient, VEHICLE_REPOSITORY → Prisma
    ├── domain/             # pure logic (no Nest, no IO)
    │   ├── xml/xml-parser.ts   # step 1: XML → JSON
    │   ├── transform/          # step 2: JSON → validated domain objects; step 3: combine
    │   └── ports/              # VehicleSourcePort (data source), VehicleRepositoryPort (storage)
    ├── application/
    │   ├── concurrency.ts      # mapWithConcurrency: bounded, ordered fan-out
    │   ├── ingestion.service.ts, manual-ingestion.service.ts
    │   └── vehicle-query.service.ts   # the API's read use cases: validation, cursors
    └── infrastructure/
        ├── http/               # fetchText (one GET + timeout), withRetry (full jitter, Retry-After)
        ├── nhtsa/              # NhtsaClient: implements VehicleSourcePort over HTTP
        └── persistence/        # PrismaVehicleRepository (writes, lock), PrismaVehicleReadRepository (reads)
prisma/
├── schema.prisma           # data model: the source of truth, indexes included
└── migrations/             # generated SQL, applied by `prisma migrate deploy`
```

oxlint enforces these architecture rules in CI:
- `src/vehicles/domain/**` and `src/common/**` must not import NestJS, Prisma, pino, Express or HTTP modules (ports & adapters).
- Dependencies point inward:
  - `domain/` and `common/` must not import `application/`, `infrastructure/` or `presentation/`;
  - `application/` reaches adapters only through ports (DI tokens such as `VEHICLE_SOURCE`).
- Only `src/config/**` may read `process.env`.

### The transformation layer

The brief's target shape is `[{ makeId, makeName, vehicleTypes: [{ typeId, typeName }] }]`. Getting there takes three pure steps:

1. **XML → JSON** (`parseXml`). The document is validated for well-formedness first, so a truncated body fails instead of yielding partial data. List elements are declared, so a single child still becomes a one-item array. `parseTagValue: false` keeps values as strings (a make is literally named `818`). DOCTYPEs are refused, which blocks entity-expansion attacks.
2. **JSON → domain** (Zod schemas). This is the anti-corruption layer:
   - **Envelope.** It's strict, so a renamed upstream element fails loudly instead of reading as zero records. `<Results />` means no records.
   - **Count check.** The `Count` header must match the number of records, which catches truncated responses.
   - **Make check.** A vehicle-types response must be for the requested make (via `SearchCriteria`).
   - **Records.** Bad records are skipped and reported, not fatal. Names are trimmed and entities decoded. Duplicates are dropped.
3. **Combine** (`combineMakesWithVehicleTypes`). Builds the unified structure deterministically: sorted by `makeId`, with each make's types de-duplicated and sorted by `typeId`.

Errors are typed (`XmlParseError`, `TransformationError`, `ConfigValidationError`), each with a stable `code`, a `retryable` flag and structured log context.

### Talking to NHTSA

A full ingest makes about 12,500 HTTP calls, so the client is built to be polite and resilient. Details are in **[docs/error-handling.md](docs/error-handling.md)**.

- **Timeout.** Each attempt has its own deadline, covering the headers and the body (`HTTP_TIMEOUT_MS`).
- **Retries.** Only transient failures are retried: network errors, timeouts, 408, 429 and 5xx (except 501/505). Waits use exponential backoff with full jitter. `Retry-After` is honored as a floor, capped by `HTTP_RETRY_MAX_DELAY_MS`. Parse and validation errors are never retried.
- **Cancellation.** An `AbortSignal` stops requests, backoff waits and the fan-out. A caller abort (`AbortedError`) is kept distinct from a timeout (`NetworkError`).
- **Concurrency.** `mapWithConcurrency` keeps at most `INGESTION_CONCURRENCY` calls in flight (default 3) and returns results in input order.
- **Measured live:** see [Measured results](#measured-results). A sustained 13 requests/s at concurrency 10 got the client blocked (`403`) after about 4 minutes, so the default is now 3.

## GraphQL API

One endpoint, `POST /graphql` (code-first; the generated **[schema.gql](schema.gql)** is committed, and a test fails if it goes stale). In development, open <http://localhost:3000/graphql> for GraphiQL.

```graphql
# 1. The unified JSON shape, exactly as in the brief
query { makes(first: 5) { items { makeId makeName vehicleTypes { typeId typeName } } pageInfo { hasNextPage endCursor } totalCount } }

# 2. Next page (pass the previous pageInfo.endCursor)
query { makes(first: 5, after: "NDQw") { items { makeId makeName } pageInfo { endCursor hasNextPage } } }

# 3. Filter: name search + vehicle type
query { makes(first: 20, filter: { nameContains: "aston", vehicleTypeId: 2 }) { items { makeId makeName vehicleTypes { typeName } } } }

# 4. Single make (null if unknown) and the type list
query { make(makeId: 440) { makeId makeName vehicleTypes { typeId typeName } } vehicleTypes { typeId typeName } }

# 5. Operational
query { latestIngestionRun { status makesTotal makesSucceeded makesFailed startedAt finishedAt } }
```

```bash
# 6. Start an ingestion in the background (needs FEATURE_INGESTION_MUTATION=true and ADMIN_API_KEY)
curl -s localhost:3000/graphql -H 'content-type: application/json' -H "x-api-key: $ADMIN_API_KEY" \
  -d '{"query":"mutation { triggerIngestion { id status } }"}'
```

How the read path stays fast and safe:

| Concern | Approach |
|---|---|
| N+1 on `Make.vehicleTypes` | A DataLoader (created per request in the GraphQL context) batches every make on the page into **one** `WHERE make_id = ANY(...)` query |
| Pagination | Keyset (`WHERE id > cursor ORDER BY id LIMIT first+1`), so page 200 costs the same as page 1. The cursor is opaque base64url of the last `makeId`. `totalCount` is a separate `COUNT(*)` with the same filter |
| Name search | `ILIKE '%x%'` on the trigram index. User text is a bound parameter, and `%`, `_` and `\` are escaped so they match literally |
| Abuse limits | `first` is 1 to `GRAPHQL_MAX_PAGE_SIZE`; name filter at most 100 characters; query depth at most 5 (introspection has its own budget of 20); request bodies over Express's 100 kb default are refused; HTTP batching is off; Apollo's CSRF prevention is on |
| Errors | Clients get `BAD_USER_INPUT`, `UNAUTHENTICATED`, `FEATURE_DISABLED`, `INGESTION_ALREADY_RUNNING`, or a generic `INTERNAL_SERVER_ERROR` with `extensions.requestId` (the same id as the `x-request-id` header and the logs). Messages, stacks and database details of unexpected errors never leave the server. See [docs/error-handling.md](docs/error-handling.md) |
| Hardening | Introspection and GraphiQL follow `GRAPHQL_INTROSPECTION` / `GRAPHQL_PLAYGROUND` (off by default in production). The mutation needs the flag **and** a constant-time-checked `x-api-key`; with no `ADMIN_API_KEY` configured it refuses everyone |
| Not found | `make(makeId)` returns `null`, not an error |

## Data model

```mermaid
erDiagram
  makes ||--o{ make_vehicle_types : has
  vehicle_types ||--o{ make_vehicle_types : classifies
  makes {
    int id PK "NHTSA Make_ID"
    text name "trigram-indexed for name search"
    timestamptz vehicle_types_synced_at "last successful types fetch"
    timestamptz updated_at
  }
  vehicle_types {
    int id PK "NHTSA VehicleTypeId"
    text name
  }
  make_vehicle_types {
    int make_id PK "FK, cascade"
    int vehicle_type_id PK "FK, restrict"
  }
  ingestion_runs {
    uuid id PK
    enum status "RUNNING, SUCCEEDED, PARTIAL, FAILED"
    enum trigger "STARTUP, SCHEDULE, MANUAL, CLI"
    timestamptz heartbeat_at "stale = abandoned lock"
    int_array failed_make_ids
  }
```

- **Normalized:** about 10 vehicle types are shared by about 12,500 makes, so the relationship is many-to-many.
- **Natural keys:** NHTSA's own IDs are the primary keys, which makes upserts idempotent.
- **The ingestion lock:** a partial unique index allows at most one `RUNNING` row in `ingestion_runs`, enforced atomically across replicas.
- **Source of truth:** [`prisma/schema.prisma`](prisma/schema.prisma) declares everything, the trigram and partial indexes included.

`PrismaVehicleRepository` writes a whole snapshot in **one transaction**, so readers see the old data or the new, never a mix:
- **Set-based writes:** each step is one statement over `unnest(...)` arrays.
- **Diffs only:** a re-run with unchanged data writes nothing.
- **Failed makes keep their types:** a make whose vehicle types couldn't be fetched keeps the ones already stored.
- **One commit for data and run:** the run's final status commits together with the data.

Details and tradeoffs are in [ROADMAP.md](ROADMAP.md) §3 and D30–D35.

## Testing

- **Unit** (`test/unit`) covers:
  - every transformation rule;
  - configuration and its precedence rules;
  - the logging helpers;
  - retry, backoff, `Retry-After` and the concurrency pool, made deterministic with fake timers, an injected `sleep`/`random` and controllable promises;
  - error classification in the HTTP client.

  Coverage gates are **100%** lines, branches, functions and statements for `src/vehicles/domain/**`, `src/vehicles/application/**` and `src/vehicles/infrastructure/{http,nhtsa}/**`.
- **Real-data regression** (`test/unit/vehicles/domain/real-fixtures.spec.ts`): parses genuine captured payloads, including the full makes document (12,486 makes as of 2026-12-17, gzipped to 136 KB).
- **e2e** (`test/integration`):
  - boots the real application without a database: `/health` stays 200, `/ready` is 503 with no internals in the body;
  - checks request-ID handling and that each port is wired to its adapter;
  - runs the repository against a **real PostgreSQL 17** in Docker (Testcontainers), with the real migrations applied. This covers schema drift, the run lock (including 10 concurrent starts), stale-run recovery, diff writes, rollback, and a commit of all 12,486 real makes;
  - runs the real HTTP client against a local server, covering resets, bodies cut off mid-stream, timeouts, refused connections and `Retry-After`;
  - runs the **whole pipeline** (`ingestion-pipeline.e2e-spec.ts`): NHTSA is faked with [MSW](https://mswjs.io/) serving the captured fixtures, the real app ingests into PostgreSQL, and the results are read back through GraphQL over HTTP. It covers a clean run with retries, an idempotent re-run, upstream renames/removals/type changes, a PARTIAL run, failed runs that leave the previous data served, and the `triggerIngestion` mutation (concurrency, auth).

No test calls the real NHTSA API. External XML is served from captured fixtures, and any request MSW doesn't handle fails the test. The database suites need Docker running locally; GitHub Actions runners have it.

Without Docker, point them at a **disposable** PostgreSQL 17 instead (every test truncates all tables; the files then run one at a time):

```bash
TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/vehicles_test npm run test:e2e
```

## Running an ingestion

```bash
INGESTION_MAKES_LIMIT=200 npm run ingest   # builds, ingests the first 200 makes, exits
```

Exit codes: `0` data committed (`SUCCEEDED` or `PARTIAL`), `1` failed, `2` skipped because another run holds the lock. The server also ingests on boot when the stored snapshot is older than `INGESTION_STALE_AFTER_HOURS` (`FEATURE_INGEST_ON_STARTUP`), and on `INGESTION_CRON` when `FEATURE_SCHEDULED_INGESTION` is on.

Policies, in order: a failed makes list, an empty one, or one under half the stored count fails the run; `INGESTION_BREAKER_THRESHOLD` consecutive failed makes stop it; above `INGESTION_MAX_FAILURE_RATIO` failed makes it fails; otherwise it commits (`PARTIAL` if any make failed, and those makes keep their previous types). A failed run never touches the served snapshot. `INGESTION_MAKES_LIMIT` is a dev shortcut: it makes the snapshot contain only those makes.

## CI

`.github/workflows/ci.yml` runs on every push and pull request:

| Job | Does | Artifacts |
|---|---|---|
| `lint` | typecheck, oxlint (type-aware, with the architecture rules), Prettier, `schema:check` | none |
| `test` | `npm run test:ci`: unit tests with coverage gates, then e2e against PostgreSQL (Testcontainers) | `test-reports` (coverage, JUnit) |
| `build` (needs both) | `npm run build`, packs `dist.tar.gz`, builds the Docker image with the GHA cache, pushes to GHCR on `main` only | `build-artifacts` (dist, image digest) |

## Design decisions & tradeoffs

The reasoning for each is in [ROADMAP.md](ROADMAP.md) §13 (D1–D43). The main ones:

| Decision | Why |
|---|---|
| PostgreSQL, normalized (makes, types, join table) | About 10 types are shared by 12,500 makes; NHTSA ids as natural keys make upserts idempotent |
| Ingest in the background, serve from the database | Reads never wait on 12,500 upstream calls, and an upstream outage doesn't take the API down |
| Whole snapshot in one transaction, diff writes | Readers see the old or the new data, never a mix; unchanged re-runs write nothing |
| Ports and adapters, enforced by lint | The domain is pure and testable; the source and the store can be swapped |
| In-house retry and concurrency pool | About 60 lines, fully tested with fake timers, with exactly the semantics needed (full jitter, `Retry-After` as a floor) |
| DB-based run lock (partial unique index) | Atomic across replicas without Redis |
| Keyset pagination + DataLoader + depth limit | Constant-cost pages, no N+1, bounded queries |
| Code-first GraphQL with a committed `schema.gql` | Typed, documented, and a test fails if it goes stale |
| Zod as the anti-corruption layer | A renamed upstream element fails loudly instead of reading as "no data" |

## Measured results

All numbers below come from the live NHTSA vPIC API.

**Smoke run (2026-12-17, no database).** The makes list (12,487 makes) took 1.8 s. The vehicle types of 50 makes took 4.5 s at concurrency 10, with no failures.

**Full run attempt (2026-12-20).** `INGESTION_MAKES_LIMIT=0 npm run ingest` at the default concurrency of 10, writing to PGlite (PostgreSQL compiled to WASM), because the machine had no Docker:

| Metric | Value |
|---|---|
| Makes listed | 12,491 (the list took about 2 s) |
| Throughput | about 1,000 makes every 70–80 s (about 13 requests/s) |
| Progress before the block | over 3,000 makes in about 4 minutes, with no failures |
| Outcome | `FAILED` after 242.6 s. vPIC's edge began answering `403 Access Denied` to every request, most likely a rate block. The circuit breaker stopped the run after 25 consecutive failures |
| Data written | None. The snapshot was left as it was, the run row recorded the reason, and the CLI exited with code 1 |

This exercised the failure path against the real upstream: breaker, `FAILED` run, no partial snapshot. It also showed that a sustained 13 requests/s is more than vPIC tolerates. At the measured throughput an unblocked run would take about 16 minutes. The default concurrency is therefore 3: about 4 requests/s, so about 50 minutes for a full run at the measured latency. Whether vPIC tolerates that for a whole run has not been verified yet; a rate limiter is listed under future work.

The makes count went 12,484 → 12,486 → 12,487 → 12,491 between 2026-12-16 and 2026-12-20, which is why re-ingestion exists.

## Future work

- A request-rate limiter for upstream calls: vPIC blocked a sustained 13 requests/s (see Measured results).
- Resumable ingestion and a staging-table swap for very large loads.
- Kubernetes manifests and a separate worker deployment.
- Archiving raw XML for replay.
- A byte cap on upstream response bodies.
- Query complexity scoring (the depth limit suffices for this schema).
- Metrics (Prometheus) and tracing; today there are structured logs only.

## AI usage

The brief requires documenting AI usage.

| Tool | Used for | How it was validated |
|---|---|---|
| Claude Code (Claude Opus 5.5) | Probing the NHTSA API, writing [ROADMAP.md](ROADMAP.md) (design and tradeoffs), and implementing phases 0–10 (scaffold, config, logging, health, transformation layer, NHTSA HTTP client, persistence, ingestion, GraphQL API, end-to-end tests, Docker, CI, docs) | `npm run verify` (typecheck, lint, format, unit + e2e tests, coverage gates); booted the built app and checked its logs; a live smoke run and a full-run attempt against NHTSA |

