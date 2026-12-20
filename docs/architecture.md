# Architecture

Ports and adapters ("lite"): the domain is pure, the application layer orchestrates through ports, and adapters (HTTP, PostgreSQL, GraphQL) sit at the edge. oxlint enforces the dependency rules in CI.

## Components

```mermaid
flowchart LR
  subgraph Triggers
    S[Startup check]
    C[Cron flag]
    CLI[npm run ingest]
    M[triggerIngestion mutation]
  end
  subgraph Application
    IS[IngestionService]
    QS[VehicleQueryService]
  end
  subgraph Domain["Domain (pure)"]
    X[XML to JSON]
    T[Zod transform]
    CB[combine]
    P1([VehicleSourcePort])
    P2([VehicleRepositoryPort])
  end
  subgraph Infrastructure
    NC[NhtsaClient: fetch, timeout, retry]
    PR[PrismaVehicleRepository]
    RR[PrismaVehicleReadRepository]
  end
  GQL["GraphQL /graphql"]
  NHTSA[(NHTSA vPIC)]
  PG[(PostgreSQL)]

  S & C & CLI & M --> IS
  IS --> P1 --> NC --> NHTSA
  NC --> X --> T
  IS --> CB
  IS --> P2 --> PR --> PG
  GQL --> QS --> RR --> PG
```

## Layers and rules

| Layer | Path | May depend on | Must not |
|---|---|---|---|
| Domain | `src/vehicles/domain`, `src/common` | itself | import Nest, Prisma, pino, Express, HTTP |
| Application | `src/vehicles/application` | domain (ports) | import adapters directly |
| Infrastructure | `src/vehicles/infrastructure`, `src/database` | domain, application | be imported by domain |
| Presentation | `src/vehicles/presentation` | application | touch the database |
| Config | `src/config` | nothing | be bypassed: only it reads `process.env` |

## Request path (read)

`POST /graphql` -> resolver -> `VehicleQueryService` (validates input, decodes cursors) -> `PrismaVehicleReadRepository`. `Make.vehicleTypes` goes through a per-request DataLoader, so a page of makes costs two queries plus an optional `COUNT(*)`.

## Write path

See [ingestion-pipeline.md](ingestion-pipeline.md). Reads never see a half-written snapshot: a run commits all its data and its final status in one transaction.

## Process model

One Nest process serves the API and can also ingest (startup, cron, mutation). For a bigger deployment, run the API with all ingestion flags off and run `npm run ingest:prod` as a separate scheduled job: the database lock keeps replicas from ingesting twice.
