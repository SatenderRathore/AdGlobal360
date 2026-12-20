# Vehicle Data Service: Implementation Roadmap & Design Rationale

> Backend Challenge (2026): ingest NHTSA vPIC XML, transform it to the unified JSON shape, persist it, and serve it through one GraphQL endpoint.
> This document covers what to build, in what order, and why. The "why" parts double as your interview talking points.

## Progress

| Phase | Status | Notes |
|---|---|---|
| 0 Bootstrap | ✅ done (2026-12-17) | Nest 12 scaffold, oxlint, Prettier, Vitest, CI (lint + tests), Postgres compose, fixture capture script |
| 1 Config + logging + health | ✅ done | Zod config validated before Nest boots, pino JSON logs, request ids, `/health`, `/ready`, shutdown timeout |
| 2 Domain transforms | ✅ done | XML → JSON → Zod → unified structure; 100% coverage gate on `src/vehicles/domain/**` |
| 3 NHTSA client | ✅ done | `VehicleSourcePort`, `NhtsaClient` (fetch + timeout + retry with full jitter and `Retry-After`), `mapWithConcurrency`; 100% coverage gates; real-socket tests; live smoke run |
| 4 Persistence | 🟡 code complete | Prisma 7 schema and migration, `PrismaService`, `PrismaVehicleRepository` (diff-based `unnest` writes, run lock, commit + finish in one transaction), `/ready` database check. Real-database suite written; **not yet run** (Docker Desktop paused) |
| 5 Ingestion | 🟡 code complete | `IngestionService` (lock, heartbeat, bounded fan-out, circuit breaker, failure-ratio threshold, 50% shrink guard, shutdown abort), startup trigger with staleness check, flagged cron, `npm run ingest` CLI (exit 0 committed / 1 failed / 2 skipped). 100% coverage gate on `application/`. **Not yet run against a real database** (no Docker here): `INGESTION_MAKES_LIMIT=200 npm run ingest` still to be done |
| 6 GraphQL API | 🟡 code complete | `makes` (keyset, filters, `totalCount`), `make`, `vehicleTypes`, `latestIngestionRun`, `triggerIngestion` (flag + constant-time API key, returns while RUNNING), per-request DataLoader, depth limit, `formatError` masking with `requestId`, generated and committed `schema.gql` (a test keeps it current). Verified over HTTP against an in-memory read port; the read SQL was run on a real Postgres engine (PGlite) with the real migration. **The Prisma-backed read repository has not run against a Docker PostgreSQL** (no Docker here) |
| 7 Integration tests | 🟡 code complete | `test/integration/ingestion-pipeline.e2e-spec.ts` (13 tests): NHTSA faked with MSW 3 from the captured fixtures, the real app → real PostgreSQL → GraphQL over HTTP. Covers a clean run (unified shape, request accounting, retries), idempotent re-run (all-zero stats), upstream changes (insert/rename/delete/link diffs), PARTIAL keeping a failed make's types, four failure modes that leave the previous snapshot served, the mutation (RUNNING answer, `INGESTION_ALREADY_RUNNING`, old data served until commit) and a wrong API key. **Run here against PGlite via `TEST_DATABASE_URL`** (no Docker): 13/13; the whole e2e suite is 87/89, the two failures being a PGlite socket desync after a failed statement inside a transaction (D43). This also ran the phase 4–6 database suites for the first time. The Testcontainers run in CI is still to be seen |
| 8 Docker | 🟡 code complete | Multi-stage `Dockerfile` (node:26-slim, non-root, `/health` HEALTHCHECK), `docker-entrypoint.sh` (`prisma migrate deploy` then `exec`), `.dockerignore`, compose `app` service waiting on the Postgres healthcheck. `prisma` moved to `dependencies` so pruning keeps the CLI. **Not built or run here: Docker is not installed on this machine** |
| 9 CI complete | 🟡 code complete | `lint` also runs `schema:check`; new `build` job (needs lint + test): `dist.tar.gz`, buildx image build with GHA cache, push to GHCR on `main` only, digest file, uploaded as `build-artifacts`. **Not yet run on GitHub** |
| 10 Docs | 🟡 code complete | README restructured to §16 (CI, design decisions, measured results, future work, AI usage); `docs/architecture.md`, `ingestion-pipeline.md`, `logging.md` added with Mermaid diagrams; `error-handling.md` gained the ingestion policy |
| 11 Hardening & proof | ⏳ blocked | Needs a PostgreSQL and ~20 min for the full live ingestion (`INGESTION_MAKES_LIMIT=0 npm run ingest`); README "Measured results" holds placeholders. The roadmap has no phase 12 |

**Deviations from the original plan, found while building** (explained in §13, D21–D43):
- **Toolchain follows the NestJS 12 defaults.** NestJS 12 ships as ESM and its CLI generates **Vitest** and **oxlint**, so those replace Jest and ESLint (D21, D22).
- **TypeScript is pinned to 6.0.x**, not 7: typescript-eslint and ts-jest don't support 7 yet (D23).
- **Config is validated in `main.ts` without `@nestjs/config`**, so a bad config fails as one JSON log line (D24).
- **Extra integrity checks in the parser:** the `Count` header must match the record count, `SearchCriteria` must name the requested make, and DOCTYPEs are refused.
- **The makes count went 12,484 → 12,486 → 12,487 within about 36 hours**, confirming that the source data changes and needs scheduled re-ingestion.
- **Phase 3: the in-house retry and pool stay, for new reasons.** The project is ESM, so the original argument (p-limit/p-retry are ESM-only) no longer applies. `@nestjs/resilience` 1.0 was evaluated as the alternative (D26).
- **The source port returns validated domain data, not XML** (D27). The client parses, so a different source can implement the same port.
- **Live smoke run (2026-12-17):** the makes list took 1.8 s; 50 makes' vehicle types took 4.5 s at concurrency 10 with 0 failures and 0 retries. That is about 0.9 s per call, so a full run is about **19 min**.
- **Phase 4: Prisma is pinned to 7.10.1.** npm's `latest` tag for the `prisma` CLI points to an 8.0 release candidate. Prisma 7 needs a driver adapter (`@prisma/adapter-pg`), a `prisma.config.ts`, and a generated client inside `src/` (D30).
- **The trigram and partial indexes are declared in `schema.prisma`** (two preview features), not in hand-written SQL, so `migrate dev` can't drop them as drift (D31).
- **Writes are diffs, and the run is finished in the same transaction as its data** (D32, D33).
- **The built-in terminus Prisma check leaked the database host and Prisma internals in the public `/ready` body.** It is replaced by a sanitized indicator (D35).
- **Phase 6: the mutation answers while the run is still RUNNING (D37), errors are masked in one function (D38), and `schema.gql` is generated, with a test that keeps it current (D39).**
- **Phase 7: MSW is at 3.x (`onUnhandledFrame` replaces `onUnhandledRequest`), and the e2e suites can run against an external disposable database through `TEST_DATABASE_URL` (D42, D43).**

---

## Table of contents

0. [TL;DR](#0-tldr)
1. [Facts measured against the real API (these drive the design)](#1-facts-measured-against-the-real-api)
2. [Architecture](#2-architecture)
3. [Data model](#3-data-model)
4. [Ingestion pipeline](#4-ingestion-pipeline)
5. [GraphQL API](#5-graphql-api)
6. [Configuration](#6-configuration)
7. [Error handling strategy](#7-error-handling-strategy)
8. [Logging strategy](#8-logging-strategy)
9. [Testing strategy](#9-testing-strategy)
10. [Docker & local run](#10-docker--local-run)
11. [CI pipeline](#11-ci-pipeline)
12. [Phased roadmap (build order, estimates, exit criteria)](#12-phased-roadmap)
13. [Design decisions & tradeoffs (your explanation bank)](#13-design-decisions--tradeoffs)
14. [Likely interview questions & crisp answers](#14-likely-interview-questions)
15. [Deliberately out of scope / future work](#15-out-of-scope--future-work)
16. [README skeleton + AI-usage section](#16-readme-skeleton)
17. [Submission checklist (requirement → where it's satisfied)](#17-submission-checklist)
18. [Appendix: real XML samples for test fixtures](#appendix-real-xml-samples)

---

## 0. TL;DR

| Concern | Choice | One-line reason |
|---|---|---|
| Framework | **NestJS** (listed as a nice-to-have) | DI and modules enforce the domain / infra / presentation split the brief asks for |
| Language | TypeScript 6.0, `strict: true`, `noUncheckedIndexedAccess`, ESM (Node 26) | Required; strictness catches XML shape bugs at compile time |
| Datastore | **PostgreSQL**, normalized (makes, vehicle_types, join table) | Many-to-many data, filterable, atomic snapshot swaps via MVCC |
| DB access | **Prisma** for schema, migrations and reads; **raw parameterized SQL (`unnest`)** for bulk upserts | Typed reads plus fast bulk writes in one statement |
| XML parsing | **fast-xml-parser** with explicit `isArray`, `parseTagValue: false`, then **Zod** validation | Fixes the two real data traps (single-element collapse, numeric-looking names) |
| HTTP | Native `fetch` (undici, keep-alive) + in-house retry/backoff/jitter + bounded concurrency pool | No extra deps; 12.5k calls need connection reuse and a polite concurrency cap |
| GraphQL | `@nestjs/graphql` + Apollo, **code-first**, generated `schema.gql` committed | Single source of truth for types; schema file doubles as documentation |
| N+1 | **DataLoader** created per request in the GraphQL context | One query per page for vehicle types, not one per make |
| Pagination | Cursor (keyset on `make_id`), `first` capped by config | Stable during re-ingestion; O(log n) per page |
| Config | **Zod** schema + Node's `util.parseEnv`, validated in `main.ts` before Nest boots | Required; typed, frozen config; `process.env` banned elsewhere by lint |
| Logging | **pino** via `nestjs-pino`, JSON to stdout, request IDs, redaction | Fastest Node logger; 12-factor |
| Tests | **Vitest** unit tests (ports mocked) + integration (Testcontainers Postgres + MSW-mocked NHTSA + supertest) | Pure transforms reach 100% coverage; e2e proves ingest → DB → GraphQL |
| Lint | **oxlint** (type-aware) + Prettier; architecture rules enforced by lint | NestJS 12 default; fast; `no-floating-promises` matters for an async pipeline |
| Ops | Multi-stage Dockerfile, non-root, healthcheck; `docker compose up` runs everything; GitHub Actions CI | "Minimal setup" and the CI nice-to-have |

**The design decisions that matter most (lead with these when explaining):**
1. **There are 12,484 makes, so a full ingest is about 12.5k HTTP calls.** That rules out sequential fetching (about 100 min), forces bounded concurrency, retries and failure isolation, and means ingestion must run in the background, never on the request path.
2. **The data is all-or-nothing visible.** The whole snapshot is written in one Postgres transaction, so readers never see a half-ingested dataset, and a failed run leaves the last good data serving.
3. **Partial upstream failure is tolerated up to a threshold.** One flaky call out of 12.5k doesn't kill the run, but widespread failure aborts it, and a circuit breaker stops early if upstream is down.
4. **Strict separation of concerns.** Transformations are pure functions with no Nest, HTTP or DB imports, so they're trivially unit-testable (the brief requires covering all transformation logic).
5. **The read path is built for performance.** Cursor pagination, DataLoader, indexes (including trigram for name search), and page-size and depth limits.

---

## 1. Facts measured against the real API

Probed on 2026-12-16. Quote these numbers in the interview; they show you measured before designing.

| # | Observation | Design consequence |
|---|---|---|
| F1 | `getallmakes` returns **12,484 makes** (~1.2 MB XML) | Full ingest is about 12.5k follow-up calls. 1.2 MB fits in memory, so no streaming parser is needed |
| F2 | `GetVehicleTypesForMakeId` takes **~0.5 s** per call (~0.9 s under 10-way concurrency) | Sequential is about 100 min. Concurrency 10 is about 10–19 min (measured bursts: 30 calls in 3.2 s; on 2026-12-17, 50 calls in 4.5 s through `NhtsaClient`, all 200, no throttling) |
| F3 | A make with **one** type returns a single `<VehicleTypesForMakeIds>` element | Naive XML→JSON yields an **object, not an array**. Fix with `isArray` |
| F4 | A make with **zero** types (or an unknown ID) returns **HTTP 200** + `<Count>0</Count>` + `<Results />` | Empty results aren't errors. `<Results />` parses as `""`, so normalize to `[]` |
| F5 | A make is literally named **`818`** | With `parseTagValue: true` the name becomes the **number** 818. Use `parseTagValue: false` and coerce IDs explicitly |
| F6 | Names contain entities (`3&amp;1 ENTERPRISES…`) and **trailing spaces** (`"ALL CUSTOM "`) | Decode entities and trim (documented normalization) |
| F7 | No duplicate `Make_ID`s today | Dedupe defensively anyway (cheap, upstream isn't under our control) |
| F8 | The reverse endpoint `GetMakesForVehicleType/{type}` exists (Trailer: 9,651 makes, 1.6 MB, 1.8 s) | About 10 calls could replace 12.5k. **Not used**, because the brief names the endpoints. Propose it as an optimization (see §13 D19) |
| F9 | The target gist shape is `[{ makeId, makeName, vehicleTypes: [{ typeId, typeName }] }]` with placeholder `"[value]"` strings | IDs are modeled as **Int** (source IDs are integers). Field names match the gist exactly |

---

## 2. Architecture

### 2.1 Layers (ports & adapters, "lite")

```mermaid
flowchart LR
  subgraph Presentation
    R[GraphQL Resolvers<br/>DTO types, DataLoaders]
    H[Health controller]
    S[Scheduler / CLI / Startup hook]
  end
  subgraph Application
    IS[IngestionService<br/>orchestrates run]
    QS[VehicleQueryService]
  end
  subgraph Domain["Domain (pure, framework-free)"]
    T[XML→JSON parsers<br/>Zod schemas<br/>combine/normalize]
    M[Models: Make, VehicleType, IngestionResult]
    P1[[VehicleSourcePort]]
    P2[[VehicleRepositoryPort]]
  end
  subgraph Infrastructure
    N[NhtsaClient<br/>fetch + retry + timeout]
    DB[PrismaVehicleRepository<br/>bulk upsert tx]
  end
  R --> QS
  S --> IS
  IS --> T
  IS --> P1
  IS --> P2
  QS --> P2
  N -. implements .-> P1
  DB -. implements .-> P2
  DB --> PG[(PostgreSQL)]
  N --> API[(NHTSA vPIC)]
```

**Dependency rule:** `domain` imports nothing from Nest, Prisma or fetch. `application` depends on domain and ports only. `infrastructure` and `presentation` depend inward. Ports are TypeScript interfaces bound to adapters through Nest DI tokens.

### 2.2 Folder structure

```
.
├── src/
│   ├── main.ts                         # bootstrap, pino logger, shutdown hooks
│   ├── app.module.ts
│   ├── config/
│   │   ├── config.schema.ts            # Zod schema + defaults per NODE_ENV
│   │   ├── load-config.ts              # env files + precedence (only place that reads env)
│   │   └── app-config.service.ts       # typed getters
│   ├── common/
│   │   ├── errors/                     # domain error classes (see §7)
│   │   ├── result.ts                   # Result<T,E> helper
│   │   └── graphql/format-error.ts     # error masking + extensions.code
│   ├── vehicles/
│   │   ├── domain/
│   │   │   ├── models.ts               # Make, VehicleType, UnifiedMake
│   │   │   ├── xml/xml-parser.ts       # configured fast-xml-parser
│   │   │   ├── transform/
│   │   │   │   ├── nhtsa.schemas.ts    # Zod schemas for raw XML-JSON
│   │   │   │   ├── parse-nhtsa-list.ts # shared list parsing + integrity checks
│   │   │   │   ├── parse-makes.ts
│   │   │   │   ├── parse-vehicle-types.ts
│   │   │   │   └── combine.ts          # → unified JSON structure
│   │   │   └── ports/
│   │   │       ├── vehicle-source.port.ts
│   │   │       └── vehicle-repository.port.ts
│   │   ├── application/
│   │   │   ├── ingestion.service.ts    # run lifecycle, failure policy
│   │   │   ├── concurrency.ts          # mapWithConcurrency
│   │   │   └── vehicle-query.service.ts
│   │   ├── infrastructure/
│   │   │   ├── nhtsa/
│   │   │   │   ├── nhtsa.client.ts     # implements VehicleSourcePort (fetch → retry → parse)
│   │   │   │   └── nhtsa-client.factory.ts
│   │   │   ├── http/
│   │   │   │   ├── fetch-text.ts       # one GET + timeout, errors → NetworkError / HttpStatusError
│   │   │   │   ├── retry.ts            # backoff + full jitter, Retry-After budget
│   │   │   │   └── retry-after.ts      # header parsing (seconds or HTTP-date)
│   │   │   └── persistence/
│   │   │       └── prisma-vehicle.repository.ts   # VehicleRepositoryPort: unnest diffs, run lock
│   │   ├── presentation/graphql/
│   │   │   ├── types/                  # @ObjectType / @InputType DTOs
│   │   │   ├── makes.resolver.ts
│   │   │   ├── ingestion.resolver.ts   # status query + guarded mutation
│   │   │   └── loaders.ts              # DataLoader factory
│   │   ├── scheduling/ingestion.scheduler.ts
│   │   └── vehicles.module.ts
│   ├── database/
│   │   ├── prisma.service.ts           # PrismaClient over a pg pool (driver adapter)
│   │   └── persistence-errors.ts       # Prisma/pg errors → PersistenceError (retryable or not)
│   ├── generated/prisma/               # `prisma generate` output (gitignored)
│   ├── health/                         # /health (liveness), /ready (DB, sanitized)
│   └── cli/ingest.ts                   # standalone: node dist/cli/ingest.js
├── prisma/
│   ├── schema.prisma
│   └── migrations/                     # generated SQL, incl. pg_trgm and the partial lock index
├── prisma.config.ts                    # Prisma 7 CLI config (schema, migrations, DATABASE_URL)
├── test/
│   ├── fixtures/nhtsa/*.xml(.gz)       # real captured samples (scripts/capture-fixtures.sh)
│   ├── unit/…                          # mirrors src/
│   └── integration/ingest-to-graphql.e2e-spec.ts
├── docs/
│   ├── architecture.md                 # diagrams from this doc
│   ├── ingestion-pipeline.md
│   ├── error-handling.md
│   ├── logging.md
│   └── configuration.md
├── schema.gql                          # generated, committed
├── Dockerfile  ·  docker-compose.yml  ·  .dockerignore
├── .env.example  ·  .env.test
├── .github/workflows/ci.yml
└── README.md
```

---

## 3. Data model

```mermaid
erDiagram
  makes ||--o{ make_vehicle_types : has
  vehicle_types ||--o{ make_vehicle_types : classifies
  makes {
    int id PK "NHTSA Make_ID (natural key)"
    text name
    timestamptz vehicle_types_synced_at "null = never synced"
    timestamptz updated_at
  }
  vehicle_types {
    int id PK "NHTSA VehicleTypeId"
    text name
  }
  make_vehicle_types {
    int make_id PK, FK
    int vehicle_type_id PK, FK
  }
  ingestion_runs {
    uuid id PK
    text status "RUNNING|SUCCEEDED|PARTIAL|FAILED"
    text trigger "STARTUP|SCHEDULE|MANUAL|CLI"
    timestamptz started_at
    timestamptz heartbeat_at
    timestamptz finished_at
    int makes_total
    int makes_succeeded
    int makes_failed
    int_array failed_make_ids
    text error_message
  }
```

```prisma
model Make {
  id                   Int               @id            // NHTSA Make_ID
  name                 String
  vehicleTypesSyncedAt DateTime?         @map("vehicle_types_synced_at")
  updatedAt            DateTime          @updatedAt @map("updated_at")
  vehicleTypes         MakeVehicleType[]
  @@map("makes")
}

model VehicleType {
  id    Int               @id                            // NHTSA VehicleTypeId
  name  String
  makes MakeVehicleType[]
  @@map("vehicle_types")
}

model MakeVehicleType {
  makeId        Int         @map("make_id")
  vehicleTypeId Int         @map("vehicle_type_id")
  make          Make        @relation(fields: [makeId], references: [id], onDelete: Cascade)
  vehicleType   VehicleType @relation(fields: [vehicleTypeId], references: [id], onDelete: Cascade)
  @@id([makeId, vehicleTypeId])
  @@index([vehicleTypeId])                                 // "makes of type X"
  @@map("make_vehicle_types")
}

enum IngestionStatus { RUNNING SUCCEEDED PARTIAL FAILED }

model IngestionRun {
  id             String          @id @default(uuid())
  status         IngestionStatus
  trigger        String
  startedAt      DateTime        @default(now()) @map("started_at")
  heartbeatAt    DateTime        @default(now()) @map("heartbeat_at")
  finishedAt     DateTime?       @map("finished_at")
  makesTotal     Int?            @map("makes_total")
  makesSucceeded Int?            @map("makes_succeeded")
  makesFailed    Int?            @map("makes_failed")
  failedMakeIds  Int[]           @map("failed_make_ids")
  errorMessage   String?         @map("error_message")
  @@index([startedAt])
  @@map("ingestion_runs")
}
```

**Plus two indexes and an extension:**
```sql
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX makes_name_trgm_idx ON makes USING gin (name gin_trgm_ops);   -- fast ILIKE '%x%'
CREATE UNIQUE INDEX ingestion_runs_single_running
  ON ingestion_runs (status) WHERE status = 'RUNNING';                       -- at most one run at a time
```

**As implemented (phase 4), `prisma/schema.prisma` is the source of truth.** It differs from the sketch above in these ways:
- **All three indexes and the extension are declared in the schema** (D31). The migration SQL above is generated from it.
- **Timestamps are `timestamptz(3)`, and every default lives in the database** (`now()`, `gen_random_uuid()`). The bulk writes are raw SQL, which bypasses Prisma's client-side defaults, so there is no `@updatedAt`.
- **`trigger` is an enum**, like `status`.
- **The link to `vehicle_types` uses `ON DELETE RESTRICT`.** A type still linked to a make can't be deleted by accident; links to makes still cascade.

Volume: about 12.5k makes, about 10 vehicle types, and roughly 15–20k join rows. Small, but designed so the same patterns hold at 100× that size.

---

## 4. Ingestion pipeline

### 4.1 Flow

```mermaid
sequenceDiagram
  autonumber
  participant Trigger as Trigger (startup / cron / CLI / mutation)
  participant IS as IngestionService
  participant DB as PostgreSQL
  participant SRC as NhtsaClient
  participant TX as Transform (pure)

  Trigger->>IS: run(trigger)
  IS->>DB: INSERT ingestion_runs(status=RUNNING)  [unique partial index = lock]
  alt another run active
    DB-->>IS: unique violation → skip (log "already running")
  end
  IS->>SRC: fetchMakes()  (timeout + retry, then the pure parser)
  SRC-->>IS: Make[] (validated, deduped, trimmed) + rejected records
  loop 12,487 makes, max N in flight (default 10)
    IS->>SRC: fetchVehicleTypes(makeId)  (timeout + retry + jitter, then the pure parser)
    SRC-->>IS: VehicleType[] | AppError (Network, HttpStatus, XmlParse, Transformation)
    Note over IS: record a Result per make, circuit breaker on K consecutive failures,<br/>heartbeat every 30 s, progress log every 1,000 makes
  end
  IS->>TX: combine(makes, results) → UnifiedMake[]
  alt failure ratio > threshold OR breaker tripped
    IS->>DB: UPDATE run status=FAILED (previous snapshot untouched)
  else
    IS->>DB: BEGIN → bulk upsert types and makes → replace join rows of succeeded makes → delete vanished makes → COMMIT
    IS->>DB: UPDATE run status=SUCCEEDED | PARTIAL (failed_make_ids)
  end
```

### 4.2 Step details

| Step | Implementation notes |
|---|---|
| **Lock** | `INSERT … ON CONFLICT (status) WHERE status = 'RUNNING' DO NOTHING RETURNING …`. The partial unique index makes it atomic across replicas, with no Redis needed. Zero rows back means another run holds the lock, with no exception to parse. Stale-lock recovery: a run whose `heartbeat_at` is older than 2 min is marked `FAILED (abandoned)` before acquiring. Every lock timestamp uses the **database clock** (`now()`), so replicas with skewed clocks agree |
| **Fetch makes** | Failure here is **fatal** for the run, since there's nothing to enrich. The API keeps serving the old snapshot |
| **Parse (generic XML→JSON)** | `fast-xml-parser`: `ignoreAttributes: true`, `parseTagValue: false` (F5), `trimValues: true` (F6), entities on (F6), `isArray: (_, jpath) => ARRAY_PATHS.has(jpath)` with `Response.Results.AllVehicleMakes` and `Response.Results.VehicleTypesForMakeIds` (F3) |
| **Validate & map (JSON→domain)** | Zod schemas are the anti-corruption layer. `Results` is `z.union([z.literal(''), z.object({...})])` and `''` becomes `[]` (F4). IDs pass `^\d+$` and are converted to `number`. An invalid record inside a valid document is **skipped and logged** (counted as `invalidRecords`); an invalid document is a `TransformationError` |
| **Fan-out** | `mapWithConcurrency(makes, INGESTION_CONCURRENCY, fn)`, a roughly 30-line worker pool (D7, D26). Results keep input order. If `fn` rejects or the signal aborts, nothing new starts and in-flight calls are awaited before it rejects, so no work outlives the call. `fn` **never throws** in practice: it returns `Result<VehicleType[], IngestionError>` so one failure can't reject the batch |
| **Retry** | Retries network errors, timeouts (`AbortSignal.timeout`), and HTTP 408/429/5xx. Never other 4xx or parse errors. Exponential backoff with **full jitter** (`rand(0, min(max, base·2^attempt))`). `Retry-After` is honored: the wait is never shorter than asked (jitter added on top), never longer than `HTTP_RETRY_MAX_DELAY_MS`, and a request for more than that fails the call instead of stalling a worker (D28). Each attempt has its own deadline covering headers **and** body |
| **Circuit breaker** | If `INGESTION_BREAKER_THRESHOLD` (default 25) **consecutive** makes fail, abort: upstream is down, so don't fire 12k doomed requests |
| **Combine** | Pure: `UnifiedMake[]` sorted by `makeId`; `vehicleTypes` deduped by `typeId` and sorted. Deterministic output, which makes for easy test assertions |
| **Failure policy** | `failedRatio = failed / total`. Above `INGESTION_MAX_FAILURE_RATIO` (default 0.02): **FAILED**, nothing written. Otherwise commit and set **PARTIAL** if any failed. Failed makes keep their **previous** vehicle types (their join rows aren't touched) |
| **Persist** | One interactive transaction (Prisma's default 5 s timeout raised to 60 s).<br/>It first locks the run row (`FOR UPDATE`) and aborts if the run is no longer RUNNING. Bulk writes then use `unnest` arrays, **a fixed handful of bind parameters regardless of row count**, which avoids Postgres's 65,535-parameter limit:<br/>`INSERT INTO makes (id,name) SELECT * FROM unnest($1::int[], $2::text[]) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name WHERE makes.name IS DISTINCT FROM EXCLUDED.name`<br/>Every write is a **diff** (D33):<br/>• delete makes no longer upstream (their links cascade);<br/>• delete only the links that disappeared (`NOT EXISTS` against the new pairs);<br/>• insert new links (`ON CONFLICT DO NOTHING`);<br/>• set `vehicle_types_synced_at`;<br/>• **finish the run in the same transaction.**<br/>An empty makes list is refused outright. The 50% shrink guard (abort if the new list is under half the current count; protects against a truncated upstream response) belongs to the ingestion service (phase 5) |
| **Shutdown** | An `AbortController` is wired to `onApplicationShutdown`: stop scheduling fetches, don't commit, mark the run `FAILED (shutdown)` |

### 4.3 Triggers

| Trigger | When | Flag |
|---|---|---|
| Startup | On boot, **non-blocking** (API serves immediately), only if no successful run within `INGESTION_STALE_AFTER_HOURS` | `FEATURE_INGEST_ON_STARTUP` (default `true`) |
| Schedule | `@nestjs/schedule` cron `INGESTION_CRON` | `FEATURE_SCHEDULED_INGESTION` (default `false`) |
| CLI | `npm run ingest`: Nest standalone app context, exit code 0/1. Suits a k8s CronJob | always available |
| GraphQL mutation | `triggerIngestion` returns the run immediately (async), guarded by an `x-api-key` header | `FEATURE_INGESTION_MUTATION` (default on in dev, off in prod) |

**Dev speed:** `INGESTION_MAKES_LIMIT=200` ingests only the first N makes, so a full local cycle takes seconds instead of minutes.

---

## 5. GraphQL API

Single endpoint: `POST /graphql`. Code-first. Every type and field gets a `description`, and the generated `schema.gql` is committed and linked from the README.

### 5.1 Schema (what the generated SDL should look like)

```graphql
"""A vehicle type as classified by NHTSA vPIC."""
type VehicleType {
  typeId: Int!
  typeName: String!
}

"""A vehicle manufacturer (make) with the vehicle types it produces."""
type Make {
  makeId: Int!
  makeName: String!
  vehicleTypes: [VehicleType!]!   # batched via DataLoader
}

type PageInfo {
  hasNextPage: Boolean!
  endCursor: String
}

type MakePage {
  items: [Make!]!
  totalCount: Int!
  pageInfo: PageInfo!
}

input MakesFilter {
  """Case-insensitive substring match on make name."""
  nameContains: String
  """Only makes that produce this vehicle type."""
  vehicleTypeId: Int
}

enum IngestionStatus { RUNNING SUCCEEDED PARTIAL FAILED }

type IngestionRun {
  id: ID!
  status: IngestionStatus!
  trigger: String!
  startedAt: DateTime!
  finishedAt: DateTime
  makesTotal: Int
  makesSucceeded: Int
  makesFailed: Int
}

type Query {
  """Paginated makes, ordered by makeId. `first` defaults to 50, max GRAPHQL_MAX_PAGE_SIZE."""
  makes(first: Int = 50, after: String, filter: MakesFilter): MakePage!
  make(makeId: Int!): Make
  vehicleTypes: [VehicleType!]!
  latestIngestionRun: IngestionRun
}

type Mutation {
  """Starts an ingestion run asynchronously. Requires x-api-key. Feature-flagged."""
  triggerIngestion: IngestionRun!
}
```

### 5.2 Example queries (put these in the README)

```graphql
# 1. The unified JSON shape, exactly as in the gist
query { makes(first: 5) { items { makeId makeName vehicleTypes { typeId typeName } } pageInfo { hasNextPage endCursor } totalCount } }

# 2. Next page
query { makes(first: 5, after: "NDQw") { items { makeId makeName } pageInfo { endCursor hasNextPage } } }

# 3. Filter: name search + type
query { makes(first: 20, filter: { nameContains: "aston", vehicleTypeId: 2 }) { items { makeId makeName vehicleTypes { typeName } } } }

# 4. Single make
query { make(makeId: 440) { makeId makeName vehicleTypes { typeId typeName } } }

# 5. Operational
query { latestIngestionRun { status makesTotal makesSucceeded makesFailed startedAt finishedAt } }
```

### 5.3 Performance & safety on the read path

| Concern | Approach |
|---|---|
| N+1 on `Make.vehicleTypes` | DataLoader batching keyed by `makeId`: one `WHERE make_id = ANY($ids)` per page. Create loaders in the GraphQL **context factory**, not as `REQUEST`-scoped providers (request scope propagates up the DI tree and costs performance) |
| Pagination | Keyset: `WHERE id > $cursor ORDER BY id LIMIT first+1` (the extra row computes `hasNextPage`). The cursor is opaque base64 of `makeId`. `totalCount` is a separate `COUNT(*)` with the same filter |
| Name search | `ILIKE '%x%'` backed by the pg_trgm GIN index |
| Abuse limits | `first` validated 1..`GRAPHQL_MAX_PAGE_SIZE`; query depth limit (schema is 3 levels, cap at about 5); request body size limit |
| Prod hardening | Introspection and the sandbox controlled by config; `formatError` masks internals and adds `extensions.code` + `requestId`; Apollo CSRF prevention stays on |
| Not-found | `make(makeId)` returns `null` (idiomatic GraphQL), not an error |

---

## 6. Configuration

- *(Implemented; see [docs/configuration.md](docs/configuration.md).)* `main.ts` loads env files in priority order (`.env.${NODE_ENV}.local`, `.env.${NODE_ENV}`, `.env.local`, `.env`; no `.env.local` in tests), and **real environment variables always win**. In prod, no `.env` file is read: 12-factor, env vars only.
- One **Zod schema** validates and coerces everything at boot. Invalid config logs every issue and exits with code 1 (fail fast).
- Defaults vary by `NODE_ENV` (for example, pretty logs and the sandbox in dev).
- Only `AppConfigService` reads config. Everything else injects typed getters. A lint rule bans `process.env` outside `src/config`.

| Variable | Default | Description |
|---|---|---|
| `NODE_ENV` | `development` | `development` \| `test` \| `production` |
| `PORT` | `3000` | HTTP port |
| `LOG_LEVEL` | `debug` (dev) / `info` (prod) / `silent` (test) | pino level |
| `LOG_PRETTY` | `true` (dev) / `false` | Human-readable logs (dev only) |
| `DATABASE_URL` | — (**required**) | `postgresql://user:pass@host:5432/db?schema=public` |
| `DATABASE_POOL_SIZE` | `10` | Connection pool size |
| `NHTSA_BASE_URL` | `https://vpic.nhtsa.dot.gov/api/vehicles` | External API base URI |
| `NHTSA_MAKES_PATH` | `/getallmakes?format=XML` | Makes endpoint |
| `NHTSA_VEHICLE_TYPES_PATH` | `/GetVehicleTypesForMakeId/{makeId}?format=xml` | Template; `{makeId}` is substituted |
| `HTTP_TIMEOUT_MS` | `10000` | Per-request timeout |
| `HTTP_MAX_RETRIES` | `3` | Retries for retryable errors |
| `HTTP_RETRY_BASE_DELAY_MS` | `500` | Backoff base |
| `HTTP_RETRY_MAX_DELAY_MS` | `8000` | Backoff cap |
| `INGESTION_CONCURRENCY` | `10` | Max in-flight vehicle-type requests (be polite; keep it ≤ 20) |
| `INGESTION_MAX_FAILURE_RATIO` | `0.02` | Above this, the run fails and nothing is written |
| `INGESTION_BREAKER_THRESHOLD` | `25` | Consecutive failures that abort the run |
| `INGESTION_MAKES_LIMIT` | `0` (= all) | Ingest only the first N makes (dev and demo) |
| `INGESTION_STALE_AFTER_HOURS` | `24` | Startup ingestion skipped if a successful run is newer than this |
| `INGESTION_CRON` | `0 3 * * *` | Schedule (when enabled) |
| `FEATURE_INGEST_ON_STARTUP` | `true` | Feature flag |
| `FEATURE_SCHEDULED_INGESTION` | `false` | Feature flag |
| `FEATURE_INGESTION_MUTATION` | `true` (dev) / `false` (prod) | Feature flag |
| `ADMIN_API_KEY` | — | Required when the mutation flag is on in prod (enforced with a Zod `refine`) |
| `GRAPHQL_PLAYGROUND` | `true` (dev) / `false` (prod) | Apollo Sandbox |
| `GRAPHQL_INTROSPECTION` | `true` (dev) / `false` (prod) | Schema introspection |
| `GRAPHQL_MAX_PAGE_SIZE` | `500` | Upper bound for `first` |
| `SHUTDOWN_TIMEOUT_MS` | `10000` | Grace period on SIGTERM |

---

## 7. Error handling strategy

**Principles:** classify errors at the boundary where they happen, retry only what's transient, isolate per-make failures, never corrupt the stored snapshot, never crash the API because ingestion failed, and never leak internals to GraphQL clients.

| Error class (in `common/errors`) | Raised by | Retryable | Effect | Log level |
|---|---|---|---|---|
| `NetworkError` (`kind`: `timeout` or `connection`: DNS, refused, reset, dropped mid-body) | `fetchText` (NhtsaClient) | ✅ backoff | After retries: makes list → run FAILED; one make → recorded as failed make | `warn` per retry (client), `error` once when exhausted (caller) |
| `HttpStatusError` (status, url, `retryAfterMs`, body sample) | `fetchText` (NhtsaClient) | ✅ for 408, 429, 5xx except 501/505 | Same as above | same |
| `AbortedError` (caller's `AbortSignal`, e.g. shutdown) | retry, pool, `fetchText` | ❌ | Stops retries, backoff waits and the fan-out at once | `info` (expected during shutdown) |
| `XmlParseError` (malformed or truncated XML) | XML parser | ❌ | Makes list → FAILED; one make → failed make | `error` (with a truncated 200-char body sample) |
| `TransformationError` (Zod issues) | Domain mappers | ❌ | Document level → failed; record level → skipped and counted | `error` / `warn` |
| `PersistenceError` (constraint, connection) | Repository (`toPersistenceError`) | ✅ for connection, pool, write-conflict/deadlock and server-restart errors, judged by Prisma code, driver-adapter `kind` and SQLSTATE (D34) | Transaction rolls back, the previous snapshot stays live, run FAILED | `error` |
| `IngestionLockLostError` | Repository (`commitSnapshot`) | ❌ | Another process declared the run abandoned: nothing is written | `error` |
| `IngestionAbortedError` (breaker, threshold, shutdown) | IngestionService | ❌ | Run FAILED with reason | `error` |
| `ConfigValidationError` | Bootstrap | ❌ | Process exits with code 1 before listening | `fatal` |
| Unknown / unexpected | anywhere | ❌ | GraphQL: masked `INTERNAL_SERVER_ERROR` + `requestId`. Process-level `unhandledRejection`/`uncaughtException` → log `fatal` then exit (let the orchestrator restart) | `fatal` / `error` |

Only errors known to be transient are retried. Anything unrecognized (a bug, not the network) is rethrown untouched and never retried. The client logs each retry but **throws** the final error instead of logging it, so the caller logs it once, with run context (log or throw, never both).

GraphQL error codes: `BAD_USER_INPUT` (validation), `UNAUTHENTICATED` (mutation without key), `FEATURE_DISABLED`, `INGESTION_ALREADY_RUNNING`, `INTERNAL_SERVER_ERROR`.

---

## 8. Logging strategy

- **pino** through `nestjs-pino`, which replaces Nest's logger so framework logs are JSON too. Logs go to stdout; shipping and retention are the platform's job (12-factor).
- **Correlation:** `pino-http` assigns `requestId` (reuses the incoming `x-request-id` or generates a UUID) and echoes it in the response header and GraphQL errors. Ingestion uses a child logger bound to `{ runId }`.
- **Redaction:** `req.headers.authorization`, `req.headers["x-api-key"]`, the `DATABASE_URL` password.
- **Volume control:** per-make success is `debug` only (otherwise 12.5k lines per run). Progress goes to `info` every 1,000 makes. Failures always go to `warn`/`error` with context.

| Event (`event` field) | Level | Key fields |
|---|---|---|
| `app.startup` | info | port, env, version, enabled feature flags |
| `app.shutdown` | info | signal, durationMs |
| `config.invalid` | fatal | issues[] |
| `ingestion.started` / `.progress` / `.completed` | info | runId, trigger, done/total, succeeded, failed, durationMs |
| `ingestion.failed` | error | runId, reason, failedRatio |
| `ingestion.skipped` | info | reason (`already_running`, `fresh_snapshot`) |
| `http.request.retry` | warn | url, attempt, status/code, delayMs |
| `http.request.failed` | error | url, attempts, status/code |
| `transform.failed` / `transform.record_skipped` | error / warn | makeId, issues, bodySample |
| `db.write.failed` | error | runId, pgCode |
| `graphql.request` | info | operationName, durationMs, errorCount (Apollo plugin) |
| `unexpected.exception` | fatal / error | err (with stack) |

---

## 9. Testing strategy

| Layer | Tool | What's covered | Mocks |
|---|---|---|---|
| **Unit: transforms** (required: "all transformation logic") | Vitest + fixtures | many/one/zero results; `<Results />`; entities; trailing spaces; numeric-looking name `818`; non-numeric ID; missing fields; malformed XML; duplicate makes; duplicate types; deterministic ordering; combine output **matches the gist shape** | none (pure functions) |
| **Unit: http/retry & concurrency** | Vitest fake timers | retries only retryable errors; backoff bounds; `Retry-After`; timeout; never exceeds N in flight; abort signal | fake `fetch` |
| **Unit: IngestionService** | Vitest | success, PARTIAL under threshold, FAILED over threshold, breaker trips, makes-list failure is fatal, lock already held, shutdown abort | `VehicleSourcePort` + `VehicleRepositoryPort` mocks (**external XML calls mocked**) |
| **Unit: config** | Vitest | defaults per env, required vars, coercion, prod `refine`s | — |
| **Unit: resolvers** | Vitest | pagination math, cursor encode/decode, input validation, DataLoader batching | query service mock |
| **Integration (e2e)** | Testcontainers (Postgres) + **MSW** (intercepts `fetch` at network level) + supertest | real migrations → ingest fixtures → DB rows → `POST /graphql` returns the exact unified shape; re-ingest is idempotent; a failed run leaves the previous data intact; filters and pagination against the real DB | NHTSA only |
| **Live smoke** (opt-in) | Vitest, `RUN_LIVE_TESTS=1` | real NHTSA call parses (detects upstream contract drift) | none; skipped in CI |

- Coverage gate in `vitest.config.ts`: `coverage.thresholds` of **100% for `src/vehicles/domain/**`** (implemented) and 95% for `src/config/**`.
- Reports: Vitest's JUnit reporter (`reports/*.xml`) + lcov HTML, uploaded as CI artifacts (`npm run test:ci`).

---

## 10. Docker & local run

**Dockerfile (multi-stage):**
1. `deps`: `node:<LTS>-slim`, `npm ci`
2. `build`: copy src, `npx prisma generate`, `npm run build`, `npm prune --omit=dev`
3. `runtime`: `node:<LTS>-slim`, `NODE_ENV=production`, copy `dist`, `node_modules`, `prisma`; run as `USER node`; `HEALTHCHECK` hits `/health`; `ENTRYPOINT` runs `prisma migrate deploy` then `node dist/main.js`

Use the Debian `slim` image over Alpine to avoid Prisma's musl/OpenSSL quirks, at the cost of a slightly larger image. Keep `prisma` (the CLI) in `dependencies`, not `devDependencies`, or `npm prune --omit=dev` removes it and the entrypoint's `migrate deploy` fails. Pin one Node LTS major in `.nvmrc`, `package.json#engines`, the Dockerfile and CI.

**docker-compose.yml:** `postgres:17` with a `pg_isready` healthcheck and a named volume, plus `app` with `depends_on: condition: service_healthy` and env from `.env.example` defaults.

**Reviewer experience (put this at the top of the README):**
```bash
cp .env.example .env
docker compose up --build
# open http://localhost:3000/graphql — run `query { latestIngestionRun { status makesSucceeded } }`
# quick demo: INGESTION_MAKES_LIMIT=200 docker compose up --build
```

---

## 11. CI pipeline

`.github/workflows/ci.yml` runs on push and PR:

```
lint ──┐
       ├─► docker build (buildx, GHA cache) ─► upload artifacts
test ──┘     (unit + integration via Testcontainers; GitHub runners have Docker)
```

| Job | Steps | Artifacts |
|---|---|---|
| `lint` | `npm ci` · `tsc --noEmit` · `oxlint --type-aware` · `prettier --check .` · (phase 6) check `schema.gql` is up to date | — |
| `test` | `npm ci` · (phase 4) `prisma generate` · `npm run test:ci` (unit with coverage + e2e) | `coverage/` (lcov HTML), `reports/junit-*.xml` |
| `build` | `docker buildx build` (cache-from/to gha) · optionally push to GHCR on `main` | `dist/` tarball, image digest file |

Optional: `npm audit --omit=dev --audit-level=high`, a Trivy image scan, and a Dependabot config.

---

## 12. Phased roadmap

Vertical slices, each with an exit criterion, one or more commits per phase (reviewers read git history), and docs written as you go, not at the end.

| # | Phase | Tasks | Exit criterion | Est. |
|---|---|---|---|---|
| 0 | ✅ **Bootstrap** | `nest new` (npm, strict TS), oxlint + Prettier, `.nvmrc`, `engines`, git init, conventional commits; capture fixtures (Appendix); docker-compose with **Postgres only**; minimal CI (lint + test) | `npm run lint && npm test` green locally and in CI | 1.5 h |
| 1 | ✅ **Config + logging + health** | Zod config schema + `AppConfigService`; `.env.example`; nestjs-pino with redaction and requestId; `/health`, `/ready`; `enableShutdownHooks`; startup/shutdown logs | Boot fails clearly on bad env; JSON logs; health OK | 1.5 h |
| 2 | ✅ **Domain transforms (TDD)** | XML parser config; Zod raw schemas; `parseMakes`, `parseVehicleTypes`, `combine`; error classes; `Result` type | 100% coverage on `domain/`; all F3–F7 edge cases have tests | 2 h |
| 3 | ✅ **NHTSA client** | `VehicleSourcePort`; `NhtsaClient` with native fetch, timeout, `withRetry` (full jitter, Retry-After); `mapWithConcurrency` | Unit tests for retry/timeout/concurrency green | 2 h |
| 4 | **Persistence** | Prisma schema + migration + raw-SQL migration (trgm, single-running index); `PrismaService`; repository with bulk `unnest` upserts in a transaction; run-tracking methods | Repository integration test against Testcontainers green | 2 h |
| 5 | ✅ **Ingestion orchestration** | `IngestionService` (lock, heartbeat, fan-out, breaker, threshold, persist, status); triggers: startup (non-blocking, staleness check), CLI `npm run ingest`, cron (flagged) | `INGESTION_MAKES_LIMIT=200 npm run ingest` populates the DB; unit tests for every policy branch | 2.5 h |
| 6 | ✅ **GraphQL API** | Code-first types with descriptions; `makes` (keyset, filters, totalCount), `make`, `vehicleTypes`, `latestIngestionRun`; DataLoader; `triggerIngestion` (flag + API key guard); depth limit; `formatError`; emit `schema.gql` | All README example queries work; one SQL query per page for vehicleTypes (check with Prisma query logging) | 2.5 h |
| 7 🟡 | **Integration tests** | MSW handlers serving fixtures; e2e: ingest → DB → GraphQL; idempotent re-run; failed run preserves data | `npm run test:e2e` green in CI | 2 h |
| 8 🟡 | **Docker** | Multi-stage Dockerfile; `.dockerignore`; entrypoint with migrations; compose `app` service; healthcheck | Fresh clone, then `docker compose up --build` serves data | 1 h |
| 9 🟡 | **CI complete** | build job, artifacts (coverage, junit, dist, image digest), caching | All three jobs green on GitHub | 1 h |
| 10 | **Docs** | README (§16), `docs/*.md` from §2–§8 with Mermaid diagrams, **AI usage section**, schema docs link | A new dev can run it from the README alone | 2 h |
| 11 | **Hardening & proof** | Run a **full** live ingestion; record real duration, counts and failures in the README; review logs; check the submission checklist (§17) | Numbers in the README; checklist all ✅ | 1 h |
| | | | **Total** | **≈ 21 h (about 3 focused days)** |

### If time-boxed (cut line)

- **Must ship:** phases 0–8 and 10, plus the minimum of phase 5 (CLI + startup trigger, threshold policy).
- **Cut first, mentioning each in "Future work":** cron trigger, the mutation, the circuit breaker, the trgm index, stale-lock heartbeat (keep a simple lock), the CI build job's artifacts, the live smoke test.

---

## 13. Design decisions & tradeoffs

Format for each: **Decision**, then the alternatives considered, then why, then the cost you accepted, then what would change at scale.

**D1: NestJS over plain Express or Fastify**
- *Alternatives:* Express + hand-rolled DI; Fastify.
- *Why:* The brief lists it as a nice-to-have and asks for layer separation. Nest's modules and DI make the ports/adapters boundary explicit and make test doubles trivial (`overrideProvider`).
- *Cost:* more boilerplate, decorators, slower cold start.
- *At scale:* switch to the Fastify adapter if HTTP overhead shows up in profiles. It won't here: the DB dominates latency.

**D2: Ports & adapters "lite"**
- *Alternatives:* a flat service layer; full DDD/CQRS.
- *Why:* The domain (transforms) is pure and framework-free, so it's 100% unit-testable, and the source/DB are swappable (for example the D19 strategy).
- *Cost:* more files and indirection.
- *Scope control:* stops at two ports. No CQRS, event bus or repository-per-entity, because that would be over-engineering for two entities.

**D3: PostgreSQL, normalized**
- *Alternatives:* MongoDB (documents map 1:1 to the JSON); one JSONB blob per snapshot; SQLite.
- *Why:* The data is genuinely **many-to-many** (about 10 types shared by about 12.5k makes), so normalization dedupes about 15k type entries down to about 10 rows. It allows filtering by type and name with indexes, FK integrity, idempotent upserts on natural keys, and **MVCC**, which gives atomic snapshot visibility for free.
- *Cost:* the nested shape must be assembled at read time (DataLoader), and there are more tables than a single blob.
- *When Mongo wins:* if the shape were deeply nested, schemaless, and always read whole. Here we filter and paginate. A JSONB blob can't be paginated or indexed per make efficiently.

**D4: Prisma, plus raw SQL for bulk writes**
- *Alternatives:* TypeORM (native bulk upsert, weaker typing, known maintenance issues); Drizzle (SQL-first, native bulk `onConflictDoUpdate`, no codegen); plain `pg`.
- *Why:* typed client, readable `schema.prisma` (doubles as data-model docs), solid migrations, widely known.
- *Cost:* no multi-row upsert API, so the hot write path uses `$executeRaw` with `unnest`, a codegen step in the build, and a short default interactive-transaction timeout (raised explicitly).
- *Talking point:* "ORM where it helps, SQL where it matters." Drizzle is the honest alternative: if starting again for write-heavy work, it removes the raw SQL.

**D5: fast-xml-parser with strict options, then Zod**
- *Alternatives:* xml2js (slower; wraps everything in arrays, which is noisy); `sax`/streaming (more code).
- *Why:* fast, pure JS, no native deps. The real data traps (F3 single-element collapse, F5 `"818"` becoming a number, F4 `<Results />`) are fixed **by configuration plus validation**, not ad-hoc `Array.isArray` checks scattered around.
- *Two-stage transform:* generic XML→JSON, then a Zod-validated JSON→domain step. Zod is the anti-corruption layer: upstream drift fails loudly with precise issues.
- *Cost:* a streaming parser would use less memory. Unnecessary at 1.2 MB.

**D6: In-memory pipeline + one atomic transaction per run**
- *Alternatives:* commit per make or per chunk as results arrive; staging tables + rename swap.
- *Why:* readers always see a **complete, consistent** snapshot; a failed run changes nothing; the logic is simple. The data is small (a few MB in memory; the transaction takes seconds).
- *Cost:* a crash at 90% means re-fetching everything (about 10–15 min), and the whole result is held in memory.
- *At scale:* checkpointed, resumable runs (per-make state table) writing to a staging table, then an atomic swap, or a queue-based pipeline (D9).

**D7: Bounded concurrency + retry with full jitter + circuit breaker**
- *Alternatives:* `Promise.all` over 12.5k (stampedes upstream, sockets exhausted, likely throttled); sequential (about 100 min); a job queue.
- *Why:* concurrency 10 brings a full run from about 100 min to about 10–18 min while staying polite to a free public government API. Full jitter prevents synchronized retry storms. The breaker stops 12k doomed calls when upstream is down.
- *Cost:* still minutes per full run; concurrency is a static guess (tunable via env).
- *At scale:* adaptive concurrency (AIMD on 429/latency) or a token-bucket rate limiter.
- *Implementation choice:* an in-house pool (about 30 lines) and retry helper (about 60) instead of `p-limit`/`p-retry`. The original reason (they're ESM-only, awkward in a CJS build) no longer applies now that the project is ESM; the reasons that remain are in D26.

**D8: Partial-failure policy (threshold + keep previous data)**
- *Alternatives:* all-or-nothing (one flaky call out of 12.5k fails the run); best-effort (silently store incomplete data).
- *Why:* a threshold (2%) balances freshness and correctness. Failed makes **keep their last known vehicle types** instead of becoming `[]`, so "unknown" never masquerades as "none". `vehicle_types_synced_at` and `failed_make_ids` make it auditable.
- *Cost:* a PARTIAL snapshot can mix data of different ages for the failed makes (bounded and recorded).

**D9: In-process triggers + DB-based lock, no Redis or queue**
- *Alternatives:* BullMQ + Redis worker; a separate ingestion microservice; k8s CronJob only.
- *Why:* fewest moving parts for "minimal setup". A partial unique index on `status='RUNNING'` guarantees one run at a time **across replicas** using infrastructure we already have. The CLI entrypoint means a CronJob can replace the in-process cron without code changes.
- *Considered:* `pg_try_advisory_lock`. Session advisory locks are unreliable with a pooled ORM (the lock is tied to one connection, and the pool may hand out another). The row-based lock is also visible and queryable.
- *Cost:* the ingestion shares CPU and memory with the API process.
- *At scale:* split the worker deployment out (same codebase, different entrypoint) and move to a queue if the fan-out needs per-task retries or distribution.

**D10: Code-first GraphQL + committed `schema.gql`**
- *Alternatives:* schema-first SDL + codegen.
- *Why:* one source of truth for TypeScript types and schema; descriptions live next to the code. The generated SDL is committed for reviewers and CI-checked for drift.
- *Cost:* decorator coupling to Nest; the schema is less portable for language-agnostic, design-first teams.

**D11: Keyset (cursor) pagination with a capped page size**
- *Alternatives:* offset/limit; unbounded `allMakes`.
- *Why:* stable while re-ingestion changes data; O(log n) per page at any depth; an unbounded list of 12.5k nested objects per request is a self-inflicted DoS.
- *Cost:* no "jump to page 37", and ordering is by `makeId` only. Name ordering would need a composite cursor `(name, id)`.
- *Shape choice:* simplified `{ items, pageInfo, totalCount }` instead of full Relay `edges/node`. Less verbose; switch if a Relay client appears.

**D12: DataLoader in the GraphQL context, not request-scoped providers**
- *Why:* solves N+1 (one batched query per page). Nest `REQUEST` scope makes every dependent provider request-scoped and is measurably slower; a context-created loader gives per-request caching without that cost.

**D13: IDs as `Int`, not `ID`/`String`**
- *Why:* the gist uses placeholders; the source IDs are integers. `Int` keeps numeric semantics and sorting.
- *Cost:* if NHTSA ever issued IDs above 2³¹ (GraphQL `Int` is 32-bit) we'd need `ID`. Current max is about 13k.

**D14: Normalization choices (trim names, decode entities, sort output)**
- *Why:* trailing spaces (F6) are noise and would break exact-match filters; sorted output is deterministic and testable.
- *Cost:* not byte-for-byte fidelity to the source. Documented. Raw payload archiving would restore fidelity if a client needed it.

**D15: Zod-validated config, fail fast**
- *Alternatives:* Joi (Nest's docs example); class-validator.
- *Why:* the same library as the domain validation (one mental model), and inferred TS types mean no duplicate interfaces. Misconfiguration crashes at boot, not at 3 a.m. during ingestion.

**D16: pino**
- *Alternatives:* Winston (more transports, slower); Nest's default logger (not structured).
- *Why:* lowest-overhead JSON logger in Node, and first-class Nest integration. Redaction and child loggers are built in.

**D17: Native fetch over axios**
- *Why:* built into Node LTS (undici), keep-alive by default (important for 12.5k calls to one host), `AbortSignal.timeout`. One fewer dependency.
- *Cost:* no interceptors, so retry and logging live in our own wrapper (which we wanted to control anyway).

**D18: Testcontainers + MSW for integration**
- *Alternatives:* SQLite in tests (dialect drift: no `unnest`, no trgm); docker-compose services in CI; `nock` (historically patched `http` only; its native-fetch support is newer).
- *Why:* the real Postgres version and real migrations, self-contained per test run; MSW intercepts at the network layer, so the real client code (retries included) is exercised.
- *Cost:* slower tests (container startup of a few seconds); requires Docker locally.

**D19: Proposed, not implemented: the reverse-endpoint strategy**
- `GetMakesForVehicleType/{type}` × about 10 types could replace about 12.5k calls (F8): roughly 1,000× fewer requests and a run of seconds instead of minutes.
- *Why not now:* the brief explicitly specifies the two endpoints, and we'd need to verify it's equivalent (that every make appears, and that makes with zero types still come from `getallmakes`).
- *How it plugs in:* a second `VehicleSourcePort` strategy behind `INGESTION_STRATEGY=per-make|by-type`, which is exactly what the port abstraction buys. **Raise this proactively in the interview; it's a strong senior signal.**

**D20: Health endpoints outside GraphQL**
- *Why:* "single GraphQL endpoint" refers to the data API. Liveness and readiness are operational contracts for Docker and Kubernetes probes and shouldn't depend on GraphQL parsing.

### Decisions made during implementation (phases 0–2)

**D21: Vitest instead of Jest**
- *Context:* NestJS 12 packages are ESM-only, and the official CLI now generates Vitest. Jest's ESM support still needs `--experimental-vm-modules`.
- *Why:* native ESM and TypeScript, about 0.5 s for 131 tests, Jest-compatible API (`describe`, `expect`, `vi.fn`). Following the framework default means less surprise for reviewers.
- *Cost:* the roadmap and some team habits assumed Jest. Vitest's coverage thresholds take globs (`src/vehicles/domain/**`), so the 100% gate carried over.

**D22: oxlint instead of ESLint**
- *Context:* also the NestJS 12 default; type-aware via `oxlint-tsgolint`.
- *Why:* much faster, and it has the rules that matter here: `no-floating-promises` (an unawaited promise in a 12.5k-call pipeline is a silent bug), `no-misused-promises`, `switch-exhaustiveness-check`, `import/no-cycle`.
- *Architecture as lint:* `no-restricted-imports` keeps `domain/` and `common/` free of Nest, Prisma, pino and HTTP imports, and `node/no-process-env` limits `process.env` to `src/config`. Both are verified to fail on violations.
- *Cost:* a smaller plugin ecosystem than ESLint.

**D23: TypeScript pinned to 6.0.x (`~6.0.3`), not 7.0**
- *Why:* TypeScript 7 (the native Go compiler) is `latest`, but typescript-eslint supports `<6.1` and ts-jest `<7`. NestJS 12's template also pins `^6.0.2`.
- *Revisit when:* the tooling ecosystem supports 7.

**D24: Config validated in `main.ts`, without `@nestjs/config`**
- *Context:* `@nestjs/config` validates while Nest builds the module graph. A failure there goes through Nest's exception handler, which prints a plain-text stack trace into the JSON log stream. Its `validate` also copies top-level primitive values into `process.env`.
- *Decision:* `loadConfigFromEnvironment()` reads env files (Node's built-in `util.parseEnv`, with the same precedence as `@nestjs/config`), validates with Zod, deep-freezes the result, and passes it to `AppModule.forRoot(config)`.
- *Why:* an invalid config is **one `fatal` JSON line plus exit code 1**. Tests pass config objects directly, with no `process.env` mutation, and there's no `dotenv` dependency.
- *Cost:* about 60 lines we own instead of a framework module. Mitigated by tests covering precedence, blanks and production rules.

**D25: Parser integrity checks beyond the brief**
- The `Count` header must equal the number of records, which detects well-formed but truncated responses.
- `SearchCriteria` ("Make ID: 440") must match the requested make, so another make's types are never attached by a misbehaving cache.
- DOCTYPEs are refused (vPIC never sends one), which blocks entity-expansion attacks explicitly instead of relying on library limits.
- *Cost:* a few lines each. If vPIC ever changed `Count` semantics, every run would fail loudly. That's intended: fail closed, then investigate.


### Decisions made during implementation (phase 3)

**D26: Own retry and concurrency helpers, not `@nestjs/resilience` or `p-retry`/`p-map`**
- *Context:* NestJS shipped `@nestjs/resilience` 1.0 in September 2026 (retry with full jitter, timeouts, circuit breakers, bulkheads). In an ESM project `p-retry` and `p-map` are usable too.
- *Why own code:* the needs are narrow and specific:
  - a `Retry-After` floor with a budget cap (D28);
  - an exact split between caller aborts and timeouts;
  - an ordered fan-out with structured-concurrency semantics.
  
  The planned breaker also differs: it is a run-level "abort after K consecutive failed makes", not a time-window breaker shared across calls. About 90 lines, 100% branch coverage, injectable `sleep`/`random` for deterministic tests, and every line explainable in a review.
- *Cost:* code we maintain. `@nestjs/resilience` is three months old at 1.0.0, so adopting it now would also mean betting on a young API.
- *At scale / revisit when:* the service gains several outbound dependencies. Then one shared resilience library (with its events and metrics) beats per-client helpers.

**D27: The source port returns validated domain data, not XML**
- *Alternatives:* `fetchMakesXml()` / `fetchVehicleTypesXml(id)`, with the ingestion service calling the parsers (the original §4.1 sketch).
- *Why:* a port should speak the domain's language. The wire format is an adapter detail: the by-type strategy (D19), a cache or a file-based source would return different XML, or none. The parsers stay pure and in `domain/`; the adapter just calls them.
- *Cost:* parse errors now surface from the source call. That is harmless, because they are typed (`XmlParseError`, `TransformationError`) and marked non-retryable, so the retry loop never repeats them.

**D28: `Retry-After` is a floor with a budget**
- The wait is `min(retryAfter + jitter, maxDelay)`: never sooner than the server asked, spread with jitter so callers that got the same header don't return together, and never longer than our cap.
- If the server asks for more than `HTTP_RETRY_MAX_DELAY_MS` (default 8 s), the call fails now instead of holding one of the 10 workers hostage. The ingestion failure policy (threshold, breaker) then decides what that means for the run.
- *Cost:* during a long throttle we fail fast rather than wait politely. That's intended: the breaker stops the run, and the next run starts fresh.

**D29: Classify narrowly, retry only the known-transient**
- Node's fetch reports every transport failure as a `TypeError` with a `cause.code` (`ECONNREFUSED`, `ENOTFOUND`, `UND_ERR_SOCKET`). Timeouts come as `TimeoutError` and caller aborts as `AbortError`. These shapes were probed against real sockets and are covered by tests against a local HTTP server.
- Each failure is mapped to `NetworkError`, `HttpStatusError` or `AbortedError`. Anything else is rethrown untouched, so it is never retried and never disguised as a network blip.
- Statuses: 408, 429 and 5xx retry, except 501 and 505 ("will never work"). Other 4xx are the request's fault.
- *Found while testing:* with keep-alive, a pooled socket the server had already closed failed with `UND_ERR_SOCKET` before the request reached the server. That's one more reason connection errors must be retried.
- *Also:* the TypeScript target and lib moved from ES2023 to ES2024, which Node 26 fully supports. The tests use `Promise.withResolvers` to control interleavings deterministically.


### Decisions made during implementation (phase 4)

**D30: Prisma 7.10.1, pinned**
- npm's `latest` tag for the `prisma` CLI is `8.0.0-rc.43`, a release candidate, while `@prisma/client`'s `latest` is 7.10.1. A submission shouldn't depend on an RC, so all three Prisma packages are pinned exactly (`--save-exact`).
- **What Prisma 7 changes:**
  - Queries run through a **driver adapter** (`@prisma/adapter-pg` over a `pg` pool); there's no Rust query engine.
  - The database URL lives in `prisma.config.ts`, and Prisma no longer reads `.env` itself.
  - The client is generated into `src/generated/prisma` (gitignored, regenerated by `postinstall`).
- **Install scripts are an explicit, pinned policy** (`allowScripts` in `package.json`): Prisma's engine download is allowed; the optional native builds pulled in by Testcontainers are denied.

**D31: Indexes in the schema, not hand-written SQL**
- *Alternative:* the original plan's raw-SQL migration for `pg_trgm` and the partial unique index.
- *Why:* an index Prisma doesn't know about counts as drift, and the next `prisma migrate dev` would generate a migration that drops it: the lock index would silently disappear. Declaring them (`@@index(type: Gin, ops: raw("gin_trgm_ops"))`, `@@unique(where: raw(...))`, `extensions = [pg_trgm]`) keeps the schema the single source of truth.
- *Cost:* two preview features (`partialIndexes`, `postgresqlExtensions`). They affect migrations only, and the integration suite checks for drift (`prisma migrate diff --exit-code` against the migrated database).

**D32: The lock, the clock and the commit**
- **The lock:** `INSERT … ON CONFLICT (status) WHERE status = 'RUNNING' DO NOTHING`. "Lock held" is zero rows back, not an exception to parse.
- **The clock:** heartbeats and staleness are computed with the database's `now()`, never an app server's clock. Lock correctness shouldn't depend on replicas' clocks agreeing.
- **The commit:** `commitSnapshot` locks the run row (`FOR UPDATE`) before writing and finishes the run in the same transaction. A recorded SUCCEEDED always has its data, and a run declared abandoned by another replica can't commit late.

**D33: Diff writes, not delete-and-reinsert**
- *Alternative:* the original plan's "delete the succeeded makes' links, re-insert them all".
- *Why:* `IS DISTINCT FROM`, `ON CONFLICT DO NOTHING` and `NOT EXISTS` touch only rows that changed. A daily re-run with unchanged upstream data writes no makes, types or links, which means less WAL, no table bloat and fewer dead tuples. The returned stats (`makesInserted`, `makesRenamed`, `linksAdded`, …) say exactly what changed, which makes for meaningful run logs.
- *Also:* vehicle types are never deleted (reference data; makes that failed this run may still point to them), and an empty makes list is refused because it would delete every make.

**D34: Classify database errors on every signal there is**
- *Found by probing:* with the driver adapter, **raw queries report a database outage as the generic `P2010` ("Raw query failed")**. Only model queries get `P1001`/`P1017`. A pool connect timeout is a plain `Error` with no code at all.
- So `toPersistenceError` decides `retryable` from four signals:
  - the Prisma code;
  - the driver-adapter `kind` (`DatabaseNotReachable`, `ConnectionClosed`, …);
  - the SQLSTATE (class 08, 40001, 40P01, 57P0x);
  - node-postgres's code-less connection messages.
- Each shape observed is pinned by a unit test.

**D35: Readiness without leaking internals**
- *Found:* terminus' built-in `PrismaHealthIndicator` returns the driver's error text in the public `/ready` body: the database host and port, plus Prisma's invocation trace.
- `DatabaseHealthIndicator` returns only `status: "down"`, logs the classified error, and has a 1.5 s timeout.
- The pool connects lazily with a 5 s connect timeout. A database outage never stops the process from booting; `/health` stays 200 and `/ready` turns 503.

### Decisions made during implementation (phase 6)

**D36: A separate read port**
- `VehicleReadPort` (queries) sits beside `VehicleRepositoryPort` (writes and the lock). The API needs reads only, ingestion needs none of them, and the 100%-covered ingestion tests keep their mocks unchanged.
- The reads are raw SQL, so each is exactly the statement §5.3 describes and user text is always a bound parameter. The statements were run against a real Postgres engine (PGlite) with the real migration; the Prisma wiring around them still needs the Docker suite.

**D37: `triggerIngestion` returns while the run is RUNNING**
- A full run takes about 19 minutes, so the mutation can't wait for it. `IngestionService.run` gained an `onStarted` callback, called once the lock is taken. `ManualIngestionService.start()` resolves on it, and rejects with `INGESTION_ALREADY_RUNNING` if the run is skipped.
- Authentication runs before the flag check, and an unset `ADMIN_API_KEY` refuses everyone (fail closed), so enabling the flag without a key never opens the mutation.

**D38: The client-visible error contract lives in one function**
- `formatGraphqlError` allows two things through: our own coded errors, and GraphQL's own request errors. Everything else, every `PersistenceError` included, becomes `INTERNAL_SERVER_ERROR`. A safe-looking code on a wrapped non-GraphQL error is not trusted.
- The request id can't be added there (no context), so an Apollo plugin adds it in `willSendResponse` and writes the `graphql.request` log line.
- A re-throwing exception filter on the resolvers stops Nest from logging a stack trace for every bad argument.

**D39: `schema.gql` is generated, not written at boot**
- The server builds the schema in memory (`autoSchemaFile: true`), so a read-only container filesystem works. `npm run schema:generate` builds the same SDL from the resolvers alone (no database), and an e2e test fails if the committed file differs from both the generator and the served schema.

**D40: The depth cap is 5, with a separate budget of 20 for introspection**
- The schema's legitimate maximum is 4 (`makes → items → vehicleTypes → typeId`), so the cap is headroom for future fields. Introspection recurses by design (`ofType`), so it is limited separately instead of being exempt.

**D41: Vitest must load the same `graphql` copy as Nest**
- `graphql` ships CJS and ESM builds. Node loads CJS; Vite picks ESM for our sources. Two copies fail every `instanceof` check ("another realm") and made all errors look unexpected. Both Vitest configs alias `graphql` to the CJS entry, which is what the built app uses.

**D42: MSW 3 fakes NHTSA at the `fetch` level, on a `.test` host**
- The real `NhtsaClient` (timeouts, retries, XML parsing) runs unchanged; MSW intercepts its `fetch`. The base URL is `https://vpic.nhtsa.test/...` (a reserved TLD), so a leak would fail to resolve rather than hit the real API.
- MSW 3 replaced `onUnhandledRequest` with `onUnhandledFrame`. Unhandled requests fail the test, except to localhost, which supertest uses.
- A `once` handler is spent as soon as its URL pattern matches, even if the resolver falls through, so per-make overrides match the exact path rather than `:makeId`.

**D43: `TEST_DATABASE_URL` runs the e2e suites without Docker**
- When set, the suites migrate and truncate that database instead of starting a Testcontainers PostgreSQL, and Vitest runs the files one at a time (they share it). It must be disposable: every test truncates all tables.
- It was used to verify phases 4–7 here against PGlite (Postgres compiled to WASM, with `pg_trgm`) behind `pglite-socket`. Two repository tests fail there only: after a failed statement inside a transaction, the socket server returns each later query's predecessor's result. A bare `pg` probe reproduced it outside the app, so it's a PGlite artifact; those two need real PostgreSQL (CI).

---

## 14. Likely interview questions

| Question | Crisp answer |
|---|---|
| *Walk me through what happens when it starts.* | The entrypoint runs migrations, then config is validated (fail fast), then the API listens. Ingestion kicks off in the background if the snapshot is older than 24 h. The API serves the last good snapshot meanwhile. |
| *How long does a full ingest take, and why?* | About 12,500 makes at about 0.9 s per call with 10 in flight: measured 50 makes in 4.5 s, which projects to about 19 min (replace with the phase 11 full-run number). It's I/O-bound on upstream, and concurrency is capped deliberately for politeness. |
| *Why full jitter? What about `Retry-After`?* | Without jitter, every worker that failed in the same outage retries at the same instant and re-creates the spike. Full jitter spreads retries uniformly over the backoff window. `Retry-After` sets a floor (jitter added on top so callers don't return in lockstep), capped by our max delay; asking for more than that fails the call rather than stalling a worker. |
| *How do you tell a timeout from a shutdown?* | Two signals combined with `AbortSignal.any`: our per-attempt `AbortSignal.timeout` and the caller's signal. Whichever is aborted decides it: a timeout is a retryable `NetworkError`, a caller abort is a non-retryable `AbortedError`. |
| *What if NHTSA is down?* | Retries with jittered backoff, then the breaker trips after 25 consecutive failures, and the run is FAILED. Nothing is written, the API keeps serving the previous snapshot, and the logs and `latestIngestionRun` show why. |
| *Do readers ever see half-ingested data?* | No. One transaction per run; Postgres MVCC shows readers the old snapshot until commit. |
| *Two replicas start at once?* | The partial unique index allows only one `RUNNING` row; the second gets a unique violation and logs `ingestion.skipped`. Stale locks are reclaimed by heartbeat age. |
| *Why not store the JSON blob in Mongo?* | We need filtering and pagination per make, and types are shared, so it's relational. A blob can't be paginated or indexed per make; Mongo would work but duplicates type data and gives up FK integrity. |
| *N+1?* | DataLoader batches `vehicleTypes` per page into one `ANY($ids)` query. |
| *How did you test transformations without hitting the API?* | Real captured XML fixtures, pure functions, 100% coverage gate; ports mocked in service tests; MSW at the network layer in e2e. |
| *Scale this 100×?* | Streaming parse, checkpointed and resumable runs into a staging table with an atomic swap; a separate worker deployment and queue; adaptive rate limiting; read replicas or a cache in front of GraphQL; switch to the by-type strategy (D19). |
| *What would you do differently?* | Probably Drizzle for native bulk upserts; I'd propose the by-type strategy to the client up front. |
| *How did you use AI?* | Honest, specific, per the README section (§16). Explain what you verified yourself. |

---

## 15. Out of scope / future work

Saying no explicitly, with a reason, is a strength. Put this list in the README.

- AuthN/AuthZ beyond the API-key guard on the mutation (the data is public).
- A response cache (data changes only per run; easy to add later, invalidated on run commit).
- Metrics and tracing (OpenTelemetry: run duration, upstream latency histogram, GraphQL resolver spans). The next production step.
- Resumable or checkpointed ingestion and a staging-table swap (D6).
- Kubernetes manifests / Helm; a separate worker deployment (D9).
- Raw XML archival (for replay and fidelity, D14).
- A byte cap on upstream bodies (stream with a limit). Today the per-attempt timeout bounds a slow body, but not a fast, huge one; vPIC's largest response is about 1.2 MB.
- Query complexity scoring (a depth limit is enough for a 3-level schema).

---

## 16. README skeleton

```markdown
# Vehicle Data Service
One-paragraph summary + architecture diagram.

## Quick start (Docker)        ← reviewer reads this first
## Local development (without Docker)
## Build, test, lint commands
## Configuration               ← table from §6 (or link docs/configuration.md)
## Data model                  ← ER diagram + table descriptions
## GraphQL API                 ← link schema.gql, types, example queries (§5.2)
## Ingestion pipeline          ← sequence diagram, policies (link docs/ingestion-pipeline.md)
## Error handling              ← link docs/error-handling.md
## Logging                     ← link docs/logging.md
## Testing                     ← how to run unit / e2e, coverage
## CI
## Design decisions & tradeoffs ← condensed §13
## Measured results            ← full-run duration, counts, failures (from phase 11)
## Future work                 ← §15
## AI usage                    ← REQUIRED by the brief
```

**AI usage section template.** Fill it in honestly; reviewers check this.

```markdown
## AI Usage
| Tool | Used for | How I validated it |
|---|---|---|
| Claude Code | Planning: probing the NHTSA API, drafting this roadmap and the design tradeoffs | Re-ran the API probes myself; reviewed every decision |
| <tool> | <e.g. boilerplate for Nest modules, test case brainstorming, README drafting> | <e.g. all code reviewed line by line, tests written/run by me> |

What I did not delegate: <e.g. final architecture decisions, failure policy, verifying edge cases against the real API>.
```

---

## 17. Submission checklist

| Brief requirement | Where it's satisfied | ✅ |
|---|---|---|
| Parse XML from both endpoints | `domain/transform/*`, `infrastructure/nhtsa` | ☐ |
| Convert XML → JSON; combine into one unified structure | `parse-*.ts`, `combine.ts` | ☐ |
| JSON matches the gist shape | `combine.ts` + unit test asserting the shape; GraphQL `Make` fields | ☐ |
| Persist to a datastore | Postgres, `prisma-vehicle.repository.ts` | ☐ |
| Single GraphQL endpoint; typed, performant, documented | `/graphql`, `schema.gql`, DataLoader, keyset pagination, descriptions | ☐ |
| Unit tests cover all transformation logic | `test/unit/vehicles/domain/**`, 100% coverage gate | ☐ |
| External XML calls mocked | port mocks (unit), MSW (e2e) | ☐ |
| Integration tests ingest → persist → GraphQL (optional) | `test/integration/*.e2e-spec.ts` | ☐ |
| TypeScript | strict TS | ☐ |
| Dockerfile + run instructions, minimal setup | `Dockerfile`, `docker-compose.yml`, README quick start | ☐ |
| Node/TS best practices; env config; domain/infra/presentation separation | §2 structure, lint rules | ☐ |
| README: setup, env vars, build, data model, schema docs, example queries | README §16 | ☐ |
| API docs: ingestion pipeline, error handling, logging, configuration | `docs/*.md` | ☐ |
| Mermaid / sequence diagrams (optional) | `docs/architecture.md`, `docs/ingestion-pipeline.md` | ☐ |
| Graceful failures: network, XML parse, transformation, datastore | §7 error classes + tests | ☐ |
| Structured JSON logs: API failures, transform errors, unexpected exceptions, startup/shutdown | §8 events | ☐ |
| Env vars, defaults via config module, dev/test/prod, validated on startup, documented | §6 | ☐ |
| Config includes API URIs, DB, log level, port, feature flags | §6 table | ☐ |
| NestJS (nice to have) | ✔ | ☐ |
| CI: Docker build, lint, tests, artifacts/reports (nice to have) | `.github/workflows/ci.yml` | ☐ |
| AI usage documented in the README | README "AI Usage" | ☐ |
| GitHub repo with source, docs, Dockerfile, tests, CI | repo | ☐ |

---

## Appendix: real XML samples

Captured 2026-12-16. Save them as `test/fixtures/*.xml`.

**`makes.sample.xml`** (trimmed; keeps the edge cases: entity, trailing space, numeric-looking name)
```xml
<Response xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema"><Count>5</Count><Message>Response returned successfully</Message><Results><AllVehicleMakes><Make_ID>12858</Make_ID><Make_Name>#1 ALPINE CUSTOMS</Make_Name></AllVehicleMakes><AllVehicleMakes><Make_ID>440</Make_ID><Make_Name>ASTON MARTIN</Make_Name></AllVehicleMakes><AllVehicleMakes><Make_ID>90001</Make_ID><Make_Name>3&amp;1 ENTERPRISES, LLC DBA IMPACT TRAILERS</Make_Name></AllVehicleMakes><AllVehicleMakes><Make_ID>90002</Make_ID><Make_Name>ALL CUSTOM </Make_Name></AllVehicleMakes><AllVehicleMakes><Make_ID>90003</Make_ID><Make_Name>818</Make_Name></AllVehicleMakes></Results></Response>
```
(The names are real; IDs 9000x are made up so the edge cases are easy to spot in tests. Expect `"3&1 ENTERPRISES, LLC DBA IMPACT TRAILERS"`, `"ALL CUSTOM"` (trimmed) and the **string** `"818"`.)

**`vehicle-types.many.xml`** (make 440, two types)
```xml
<Response xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema"><Count>2</Count><Message>Response returned successfully</Message><SearchCriteria>Make ID: 440</SearchCriteria><Results><VehicleTypesForMakeIds><VehicleTypeId>2</VehicleTypeId><VehicleTypeName>Passenger Car</VehicleTypeName></VehicleTypesForMakeIds><VehicleTypesForMakeIds><VehicleTypeId>7</VehicleTypeId><VehicleTypeName>Multipurpose Passenger Vehicle (MPV)</VehicleTypeName></VehicleTypesForMakeIds></Results></Response>
```

**`vehicle-types.single.xml`** (make 12858: single element, the array-collapse trap)
```xml
<Response xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema"><Count>1</Count><Message>Response returned successfully</Message><SearchCriteria>Make ID: 12858</SearchCriteria><Results><VehicleTypesForMakeIds><VehicleTypeId>6</VehicleTypeId><VehicleTypeName>Trailer</VehicleTypeName></VehicleTypesForMakeIds></Results></Response>
```

**`vehicle-types.empty.xml`** (unknown or no types: HTTP 200, `<Results />`)
```xml
<Response xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema"><Count>0</Count><Message>Response returned successfully</Message><SearchCriteria>Make ID: 99999999</SearchCriteria><Results /></Response>
```

**`malformed.xml`** (truncated body, for `XmlParseError`)
```xml
<Response><Count>2</Count><Results><VehicleTypesForMakeIds><VehicleTypeId>2</Vehic
```

**Expected unified output** for makes 12858 + 440 (assert this in the `combine` test):
```json
[
  { "makeId": 440,   "makeName": "ASTON MARTIN",      "vehicleTypes": [ { "typeId": 2, "typeName": "Passenger Car" }, { "typeId": 7, "typeName": "Multipurpose Passenger Vehicle (MPV)" } ] },
  { "makeId": 12858, "makeName": "#1 ALPINE CUSTOMS", "vehicleTypes": [ { "typeId": 6, "typeName": "Trailer" } ] }
]
```
