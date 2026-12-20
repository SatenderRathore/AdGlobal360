# Ingestion pipeline

Source: NHTSA vPIC. One call lists all makes (about 12,500); then one call per make returns its vehicle types (about 12,500 more).

```mermaid
sequenceDiagram
  autonumber
  participant T as Trigger
  participant IS as IngestionService
  participant DB as PostgreSQL
  participant SRC as NhtsaClient

  T->>IS: run(trigger)
  IS->>DB: insert run RUNNING (partial unique index = lock)
  alt another run active
    DB-->>IS: no row: skip
  end
  IS->>SRC: fetchMakes()
  SRC-->>IS: makes (validated, de-duplicated)
  IS->>IS: 50% shrink guard, optional INGESTION_MAKES_LIMIT
  loop each make, INGESTION_CONCURRENCY in flight
    IS->>SRC: fetchVehicleTypes(makeId)
    SRC-->>IS: types or classified error
    Note over IS: heartbeat, progress log, circuit breaker
  end
  alt breaker tripped or failure ratio too high
    IS->>DB: run FAILED, snapshot untouched
  else
    IS->>DB: one transaction: diff-write data + finish run
  end
```

## Stages

1. **Lock.** `INSERT ... ON CONFLICT DO NOTHING` against a partial unique index on `status = 'RUNNING'`. A run whose heartbeat is older than two minutes is released as abandoned first. Timestamps come from the database clock.
2. **Fetch makes.** Failure, an empty list, or a list under half the stored count fails the run. The API keeps serving the old snapshot.
3. **Fetch types.** `mapWithConcurrency` keeps at most `INGESTION_CONCURRENCY` calls in flight. Each call retries transient errors with full jitter. A failed make is recorded, not thrown.
4. **Combine.** Pure and deterministic: makes sorted by `makeId`, types de-duplicated and sorted by `typeId`.
5. **Persist.** One transaction. Set-based `unnest` statements write only the differences; a failed make keeps its previously stored types; the run's final status commits with the data.

## Policies

| Condition | Result |
|---|---|
| Makes list fails, is empty, or shrinks below 50% | `FAILED` |
| `INGESTION_BREAKER_THRESHOLD` consecutive make failures | `FAILED` (upstream is down; stop early) |
| Failed makes / total above `INGESTION_MAX_FAILURE_RATIO` | `FAILED`, nothing written |
| Some makes failed, under the ratio | `PARTIAL`, committed |
| No failures | `SUCCEEDED` |
| Shutdown signal | run marked `FAILED`, nothing committed |
| Lock held elsewhere | skipped (CLI exit code 2) |

## Triggers

| Trigger | When | Flag |
|---|---|---|
| Startup | On boot, non-blocking, only if the last good run is older than `INGESTION_STALE_AFTER_HOURS` | `FEATURE_INGEST_ON_STARTUP` |
| Schedule | `INGESTION_CRON` | `FEATURE_SCHEDULED_INGESTION` |
| CLI | `npm run ingest` (exit 0 committed, 1 failed, 2 skipped) | always |
| Mutation | `triggerIngestion`, returns while the run is `RUNNING` | `FEATURE_INGESTION_MUTATION` + `x-api-key` |

Dev shortcut: `INGESTION_MAKES_LIMIT=200`. It makes the stored snapshot contain only those makes. `0` means all.

## Idempotence

NHTSA ids are the primary keys and every write is a diff, so re-running against unchanged data writes zero rows (covered by an e2e test).
