# Configuration

All configuration comes from environment variables. One module (`src/config`) owns it.

## How it works

1. **Load.** `main.ts` calls `loadConfigFromEnvironment()` **before** the Nest container is built.
2. **Merge.** Sources are merged in this order, highest first:

   | Precedence | Source | Notes |
   |---|---|---|
   | 1 | Real environment variables | Always win. The only source in production. |
   | 2 | `.env.<NODE_ENV>.local` | Personal, git-ignored |
   | 3 | `.env.<NODE_ENV>` | `.env.test` is committed |
   | 4 | `.env.local` | Personal, git-ignored; **not** read when `NODE_ENV=test` |
   | 5 | `.env` | Personal, git-ignored (copy from `.env.example`) |
   | 6 | Per-environment defaults | `ENVIRONMENT_DEFAULTS` in `src/config/config.schema.ts` |
   | 7 | Base defaults | `BASE_DEFAULTS`: the safe production values |

   In production (`NODE_ENV=production`) no env file is read (12-factor). Blank values (`PORT=`) count as unset, so the next source applies.
3. **Validate.** A Zod schema coerces and validates every value. Cross-field rules, such as the production requirements below, run once each field is valid on its own.
4. **Fail fast.** If anything is invalid, the process writes **one structured log line** and exits with code **1**:
   ```json
   {"level":"fatal","event":"config.invalid","issues":[{"path":"PORT","message":"Too big: expected number to be <=65535"}],"msg":"Invalid configuration, refusing to start"}
   ```
   Issues contain variable names and reasons only, **never values**, which may be secrets.
5. **Use.** The validated config is deep-frozen and provided to the app as `AppConfigService`, which has typed, grouped getters such as `config.nhtsa.baseUrl` and `config.ingestion.concurrency`. The `node/no-process-env` lint rule stops any other code from reading `process.env`.

### Design notes

- **Why not `@nestjs/config`?** Its validation runs while Nest builds the module graph. A failure there goes through Nest's own exception handler, which prints a plain-text stack trace into a JSON log stream. Validating in `main.ts` keeps startup failures structured. It also means tests pass a config object straight to `AppModule.forRoot(config)` without touching `process.env`. Env files are parsed with Node's built-in `util.parseEnv`, so no `dotenv` dependency is needed. Precedence matches `@nestjs/config`: the first file wins, and real env vars win over files.
- **Defaults are strings**, written exactly as env vars would be. They go through the same parsing and validation as real input, so a bad default can't slip past the schema.
- **Production defaults are the safe ones:** developer conveniences (pretty logs, the GraphQL sandbox, introspection, the ingestion mutation) are off unless an environment opts in.

## Environment variables

Defaults are shown as `base` (also the production value), with per-environment overrides noted.

### Server and logging

| Variable | Default | Valid values | Description |
|---|---|---|---|
| `NODE_ENV` | `development` | `development` \| `test` \| `production` | Selects env files and per-environment defaults |
| `PORT` | `3000` | 1–65535 | HTTP port |
| `LOG_LEVEL` | `info` (dev: `debug`, test: `silent`) | `fatal` `error` `warn` `info` `debug` `trace` `silent` | pino log level |
| `LOG_PRETTY` | `false` (dev: `true`) | boolean | Human-readable single-line logs. **Must be `false` in production** |
| `SHUTDOWN_TIMEOUT_MS` | `10000` | 1000–120000 | Grace period after SIGTERM/SIGINT before a forced exit |

### Database

| Variable | Default | Valid values | Description |
|---|---|---|---|
| `DATABASE_URL` | **required** | `postgres://…` or `postgresql://…` | PostgreSQL connection URL. Also read by the Prisma CLI (`prisma.config.ts`) for migrations |
| `DATABASE_POOL_SIZE` | `10` | 1–100 | Maximum connections in the `pg` pool. New connections time out after 5 s, and idle ones close after 30 s |

### External API (NHTSA vPIC)

| Variable | Default | Valid values | Description |
|---|---|---|---|
| `NHTSA_BASE_URL` | `https://vpic.nhtsa.dot.gov/api/vehicles` | http(s) URL | Base URI (a trailing `/` is removed) |
| `NHTSA_MAKES_PATH` | `/getallmakes?format=XML` | starts with `/` | "All makes" endpoint |
| `NHTSA_VEHICLE_TYPES_PATH` | `/GetVehicleTypesForMakeId/{makeId}?format=xml` | starts with `/`, contains `{makeId}` | Per-make vehicle types endpoint |

### Outbound HTTP

| Variable | Default | Valid values | Description |
|---|---|---|---|
| `HTTP_TIMEOUT_MS` | `10000` | 100–120000 | Deadline for one attempt, covering headers and body |
| `HTTP_MAX_RETRIES` | `3` | 0–10 | Retries after the first attempt, for transient failures only (network errors, timeouts, 408, 429, 5xx except 501/505). `3` means up to 4 attempts |
| `HTTP_RETRY_BASE_DELAY_MS` | `500` | 0–60000, ≤ max delay | Backoff ceiling of the first retry, doubling per retry; the actual wait is random in `[0, ceiling)` (full jitter) |
| `HTTP_RETRY_MAX_DELAY_MS` | `8000` | 0–300000 | Cap for any single wait, including one asked for by `Retry-After`. A `Retry-After` longer than this fails the call instead of waiting |

### Ingestion

| Variable | Default | Valid values | Description |
|---|---|---|---|
| `INGESTION_CONCURRENCY` | `3` | 1–50 | Maximum vehicle-type requests in flight. vPIC blocked a sustained 13 requests/s (concurrency 10) with `403`; 3 gives about 4 requests/s |
| `INGESTION_MAX_FAILURE_RATIO` | `0.02` | 0–1 | Above this share of failed makes, the run fails and nothing is written |
| `INGESTION_BREAKER_THRESHOLD` | `25` | ≥ 1 | Consecutive failures that abort a run (upstream is down) |
| `INGESTION_MAKES_LIMIT` | `0` | ≥ 0 | Ingest only the first N makes (`0` = all). Handy for local runs |
| `INGESTION_STALE_AFTER_HOURS` | `24` | ≥ 0 | Startup ingestion is skipped if a successful run is newer than this |
| `INGESTION_CRON` | `0 3 * * *` | 5- or 6-field cron | Schedule for `FEATURE_SCHEDULED_INGESTION` |

### Feature flags

| Variable | Default | Description |
|---|---|---|
| `FEATURE_INGEST_ON_STARTUP` | `true` (test: `false`) | Ingest in the background on boot if the data is stale |
| `FEATURE_SCHEDULED_INGESTION` | `false` | Run ingestion on `INGESTION_CRON` |
| `FEATURE_INGESTION_MUTATION` | `false` (dev: `true`) | Expose the `triggerIngestion` GraphQL mutation |
| `ADMIN_API_KEY` | unset | Key required by `triggerIngestion` (min 16 chars). **Required in production when the mutation flag is on** |

Booleans accept `true`/`false`, `1`/`0`, `yes`/`no`, `on`/`off`, `y`/`n`, `enabled`/`disabled` (case-insensitive).

### GraphQL

| Variable | Default | Valid values | Description |
|---|---|---|---|
| `GRAPHQL_PLAYGROUND` | `false` (dev: `true`) | boolean | Serve the GraphQL sandbox UI |
| `GRAPHQL_INTROSPECTION` | `false` (dev and test: `true`) | boolean | Allow schema introspection |
| `GRAPHQL_MAX_PAGE_SIZE` | `500` | 1–1000 | Upper bound for the `first` pagination argument |

## Production rules

These are enforced at startup:

- `LOG_PRETTY` must be `false`. Logs must be JSON, and `pino-pretty` isn't installed in the production image.
- `ADMIN_API_KEY` must be set when `FEATURE_INGESTION_MUTATION=true`.
- No env files are read.

## Adding a variable

1. Add it to `BASE_DEFAULTS` (if it has a default) and to `envSchema` in `src/config/config.schema.ts`.
2. Expose it in `toAppConfig` under the right group.
3. Add a test in `test/unit/config/load-config.spec.ts`.
4. Document it here and in `.env.example`.
