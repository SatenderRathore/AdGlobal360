# Vehicle Data Service

A backend service that pulls XML from the public [NHTSA vPIC API](https://vpic.nhtsa.dot.gov/api/), transforms it into one unified JSON structure, stores it in PostgreSQL and serves it through a single GraphQL endpoint.

> **Status: phases 0–3 of [ROADMAP.md](ROADMAP.md) are complete.** These are in place, with tests:
> - scaffolding, configuration, logging and health probes;
> - the full XML → JSON transformation layer;
> - the NHTSA HTTP client (timeouts, retries with jitter, bounded concurrency).
>
> Next: persistence (phase 4), ingestion (phase 5) and the GraphQL API (phase 6).

## Tech stack

| Area | Choice |
|---|---|
| Runtime | Node.js 26 (LTS), ESM |
| Framework | NestJS 12 |
| Language | TypeScript 6.0, `strict` + `noUncheckedIndexedAccess` |
| Validation | Zod 4 (configuration and upstream payloads) |
| XML | fast-xml-parser 5 |
| Logging | pino via nestjs-pino (JSON) |
| Tests | Vitest 5 + supertest |
| Lint / format | oxlint (type-aware) + Prettier |

## Quick start (local)

Prerequisites: Node.js 26 (`nvm use`), and Docker for the database. The database isn't used yet; it arrives in phase 4.

```bash
nvm use
npm ci
cp .env.example .env
docker compose up -d postgres
npm run start:dev
```

```bash
curl -i localhost:3000/health   # {"status":"ok",...}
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

## Configuration

Environment variables, validated with Zod at startup. An invalid config exits with code 1 and one structured log line. See **[docs/configuration.md](docs/configuration.md)** for every variable, its default and the precedence rules. `.env.example` is a ready-to-copy development setup.

## Architecture (so far)

```
src/
├── main.ts                 # validates config first, then boots Nest; crash and shutdown handling
├── app.module.ts           # AppModule.forRoot(config)
├── config/                 # Zod schema, env-file loading, AppConfigService
├── common/                 # framework-free: error taxonomy, Result type
├── logging/                # pino options, request ids, lifecycle events
├── health/                 # GET /health (liveness), GET /ready (readiness)
└── vehicles/
    ├── vehicles.module.ts  # binds VEHICLE_SOURCE → NhtsaClient
    ├── domain/             # pure logic (no Nest, no IO)
    │   ├── xml/xml-parser.ts   # step 1: XML → JSON
    │   ├── transform/          # step 2: JSON → validated domain objects; step 3: combine
    │   └── ports/              # VehicleSourcePort: what ingestion needs from a data source
    ├── application/
    │   └── concurrency.ts      # mapWithConcurrency: bounded, ordered fan-out
    └── infrastructure/
        ├── http/               # fetchText (one GET + timeout), withRetry (full jitter, Retry-After)
        └── nhtsa/              # NhtsaClient: implements VehicleSourcePort over HTTP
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
- **Concurrency.** `mapWithConcurrency` keeps at most `INGESTION_CONCURRENCY` calls in flight (default 10) and returns results in input order.
- **Measured live (2026-12-17):** 12,487 makes in 1.8 s; 50 makes' vehicle types in 4.5 s at concurrency 10, with no failures. That projects to about 19 minutes for a full run.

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
  - boots the real application, checks the health probes and request-ID handling, and checks that the vehicle source is wired;
  - runs the real HTTP client against a local server, covering resets, bodies cut off mid-stream, timeouts, refused connections and `Retry-After`.

No test calls the real NHTSA API. External XML is served from captured fixtures.

## AI usage

The brief requires documenting AI usage. **Fill this in honestly before submitting.**

| Tool | Used for | How it was validated |
|---|---|---|
| Claude Code (Claude Opus 5.5) | Probing the NHTSA API, writing [ROADMAP.md](ROADMAP.md) (design and tradeoffs), and implementing phases 0–3 (scaffold, config, logging, health, transformation layer, NHTSA HTTP client and their tests) | `npm run verify` (typecheck, lint, format, unit + e2e tests, coverage gates); booted the built app and checked its logs; a live smoke run against NHTSA; *add your own review notes here* |

*Add: what you reviewed or changed yourself, and which decisions you made.*
