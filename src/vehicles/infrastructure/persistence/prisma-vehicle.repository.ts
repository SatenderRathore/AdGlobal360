import { toPersistenceError } from '../../../database/persistence-errors.js';
import type { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { IngestionLockLostError } from '../../../common/errors/index.js';
import type {
  IngestionRun,
  IngestionStatus,
  IngestionTrigger,
  RunSummary,
} from '../../domain/ingestion-run.js';
import type { VehicleType } from '../../domain/models.js';
import type {
  CommitOutcome,
  SnapshotWriteStats,
  StartRunResult,
  VehicleRepositoryPort,
  VehicleSnapshot,
} from '../../domain/ports/vehicle-repository.port.js';

export const SNAPSHOT_TRANSACTION_TIMEOUT_MS = 60_000;
export const SNAPSHOT_TRANSACTION_MAX_WAIT_MS = 10_000;

const RUN_COLUMNS = Prisma.sql`
  id::text AS "id", status::text AS "status", trigger::text AS "trigger",
  started_at AS "startedAt", heartbeat_at AS "heartbeatAt", finished_at AS "finishedAt",
  makes_total AS "makesTotal", makes_succeeded AS "makesSucceeded", makes_failed AS "makesFailed",
  failed_make_ids AS "failedMakeIds", error_message AS "errorMessage"`;

interface RunRow {
  id: string;
  status: string;
  trigger: string;
  startedAt: Date;
  heartbeatAt: Date;
  finishedAt: Date | null;
  makesTotal: number | null;
  makesSucceeded: number | null;
  makesFailed: number | null;
  failedMakeIds: number[] | null;
  errorMessage: string | null;
}

export class PrismaVehicleRepository implements VehicleRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  abandonStaleRuns(staleAfterMs: number): Promise<readonly IngestionRun[]> {
    return this.execute('abandonStaleRuns', async () => {
      const message = `Abandoned: no heartbeat for ${staleAfterMs} ms`;
      const rows = await this.prisma.$queryRaw<RunRow[]>`
        UPDATE ingestion_runs
        SET status = 'FAILED', finished_at = now(), error_message = ${message}
        WHERE status = 'RUNNING'
          AND heartbeat_at < now() - ${staleAfterMs}::int * interval '1 millisecond'
        RETURNING ${RUN_COLUMNS}`;
      return rows.map(toIngestionRun);
    });
  }

  startRun(trigger: IngestionTrigger): Promise<StartRunResult> {
    return this.execute('startRun', async () => {
      const [run] = await this.prisma.$queryRaw<RunRow[]>`
        INSERT INTO ingestion_runs (status, trigger)
        VALUES ('RUNNING', ${trigger}::"IngestionTrigger")
        ON CONFLICT (status) WHERE status = 'RUNNING' DO NOTHING
        RETURNING ${RUN_COLUMNS}`;
      if (run !== undefined) return { acquired: true, run: toIngestionRun(run) };
      const [active] = await this.prisma.$queryRaw<RunRow[]>`
        SELECT ${RUN_COLUMNS} FROM ingestion_runs WHERE status = 'RUNNING'`;
      return { acquired: false, activeRun: active === undefined ? null : toIngestionRun(active) };
    });
  }

  heartbeat(runId: string): Promise<boolean> {
    return this.execute('heartbeat', async () => {
      const updated = await this.prisma.$executeRaw`
        UPDATE ingestion_runs SET heartbeat_at = now()
        WHERE id = ${runId}::uuid AND status = 'RUNNING'`;
      return updated > 0;
    });
  }

  failRun(runId: string, errorMessage: string, summary?: RunSummary): Promise<boolean> {
    return this.execute('failRun', async () => {
      const assignments = [
        Prisma.sql`status = 'FAILED'`,
        Prisma.sql`finished_at = now()`,
        Prisma.sql`heartbeat_at = now()`,
        Prisma.sql`error_message = ${errorMessage}`,
        ...(summary === undefined ? [] : summaryAssignments(summary)),
      ];
      const updated = await this.prisma.$executeRaw`
        UPDATE ingestion_runs SET ${Prisma.join(assignments)}
        WHERE id = ${runId}::uuid AND status = 'RUNNING'`;
      return updated > 0;
    });
  }

  async commitSnapshot(
    runId: string,
    snapshot: VehicleSnapshot,
    outcome: CommitOutcome,
  ): Promise<SnapshotWriteStats> {
    const rows = toSnapshotRows(snapshot);
    return await this.execute('commitSnapshot', () =>
      this.prisma.$transaction(
        async (tx) => {
          const [run] = await tx.$queryRaw<Array<{ status: string }>>`
            SELECT status::text AS status FROM ingestion_runs
            WHERE id = ${runId}::uuid FOR UPDATE`;
          if (run?.status !== 'RUNNING') {
            throw new IngestionLockLostError(runId, run?.status ?? null);
          }

          const vehicleTypesWritten = await tx.$executeRaw`
            INSERT INTO vehicle_types AS t (id, name)
            SELECT * FROM unnest(${rows.typeIds}::int[], ${rows.typeNames}::text[])
            ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
            WHERE t.name IS DISTINCT FROM EXCLUDED.name`;

          const [makes] = await tx.$queryRaw<Array<{ inserted: number; renamed: number }>>`
            WITH written AS (
              INSERT INTO makes AS m (id, name)
              SELECT * FROM unnest(${rows.makeIds}::int[], ${rows.makeNames}::text[])
              ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
              WHERE m.name IS DISTINCT FROM EXCLUDED.name
              RETURNING (xmax = 0) AS inserted
            )
            SELECT count(*) FILTER (WHERE inserted)::int AS inserted,
                   count(*) FILTER (WHERE NOT inserted)::int AS renamed
            FROM written`;

          const makesDeleted = await tx.$executeRaw`
            DELETE FROM makes WHERE NOT (id = ANY(${rows.makeIds}::int[]))`;

          const linksRemoved = await tx.$executeRaw`
            DELETE FROM make_vehicle_types AS link
            WHERE link.make_id = ANY(${rows.syncedMakeIds}::int[])
              AND NOT EXISTS (
                SELECT 1
                FROM unnest(${rows.linkMakeIds}::int[], ${rows.linkTypeIds}::int[])
                  AS fresh(make_id, vehicle_type_id)
                WHERE fresh.make_id = link.make_id
                  AND fresh.vehicle_type_id = link.vehicle_type_id
              )`;

          const linksAdded = await tx.$executeRaw`
            INSERT INTO make_vehicle_types (make_id, vehicle_type_id)
            SELECT * FROM unnest(${rows.linkMakeIds}::int[], ${rows.linkTypeIds}::int[])
            ON CONFLICT DO NOTHING`;

          await tx.$executeRaw`
            UPDATE makes SET vehicle_types_synced_at = now()
            WHERE id = ANY(${rows.syncedMakeIds}::int[])`;

          const assignments = [
            Prisma.sql`status = ${outcome.status}::"IngestionStatus"`,
            Prisma.sql`finished_at = now()`,
            Prisma.sql`heartbeat_at = now()`,
            ...summaryAssignments(outcome.summary),
          ];
          await tx.$executeRaw`
            UPDATE ingestion_runs SET ${Prisma.join(assignments)} WHERE id = ${runId}::uuid`;

          return {
            makesInserted: makes?.inserted ?? 0,
            makesRenamed: makes?.renamed ?? 0,
            makesDeleted,
            vehicleTypesWritten,
            linksAdded,
            linksRemoved,
          };
        },
        {
          timeout: SNAPSHOT_TRANSACTION_TIMEOUT_MS,
          maxWait: SNAPSHOT_TRANSACTION_MAX_WAIT_MS,
        },
      ),
    );
  }

  countMakes(): Promise<number> {
    return this.execute('countMakes', () => this.prisma.make.count());
  }

  findLatestRun(statuses?: readonly IngestionStatus[]): Promise<IngestionRun | null> {
    return this.execute('findLatestRun', async () => {
      const filter =
        statuses === undefined
          ? Prisma.empty
          : Prisma.sql`WHERE status::text = ANY(${[...statuses]}::text[])`;
      const [run] = await this.prisma.$queryRaw<RunRow[]>`
        SELECT ${RUN_COLUMNS} FROM ingestion_runs ${filter}
        ORDER BY started_at DESC LIMIT 1`;
      return run === undefined ? null : toIngestionRun(run);
    });
  }

  private async execute<T>(operation: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      throw toPersistenceError(error, operation);
    }
  }
}

export function toSnapshotRows(snapshot: VehicleSnapshot) {
  if (snapshot.makes.length === 0) {
    throw new RangeError('Refusing to commit a snapshot without makes');
  }
  const makeIds: number[] = [];
  const makeNames: string[] = [];
  const known = new Set<number>();
  for (const make of snapshot.makes) {
    if (known.has(make.makeId)) throw new RangeError(`Duplicate make ${make.makeId} in snapshot`);
    known.add(make.makeId);
    makeIds.push(make.makeId);
    makeNames.push(make.makeName);
  }

  const types = new Map<number, VehicleType>();
  const syncedMakeIds: number[] = [];
  const linkMakeIds: number[] = [];
  const linkTypeIds: number[] = [];
  for (const [makeId, vehicleTypes] of snapshot.vehicleTypesByMake) {
    if (!known.has(makeId)) {
      throw new RangeError(`Vehicle types given for make ${makeId}, which is not in the snapshot`);
    }
    syncedMakeIds.push(makeId);
    const linked = new Set<number>();
    for (const type of vehicleTypes) {
      if (!types.has(type.typeId)) types.set(type.typeId, type);
      if (linked.has(type.typeId)) continue;
      linked.add(type.typeId);
      linkMakeIds.push(makeId);
      linkTypeIds.push(type.typeId);
    }
  }

  return {
    makeIds,
    makeNames,
    typeIds: [...types.keys()],
    typeNames: [...types.values()].map((type) => type.typeName),
    syncedMakeIds,
    linkMakeIds,
    linkTypeIds,
  };
}

function summaryAssignments(summary: RunSummary): Prisma.Sql[] {
  return [
    Prisma.sql`makes_total = ${summary.makesTotal}::int`,
    Prisma.sql`makes_succeeded = ${summary.makesSucceeded}::int`,
    Prisma.sql`makes_failed = ${summary.makesFailed}::int`,
    Prisma.sql`failed_make_ids = ${[...summary.failedMakeIds]}::int[]`,
  ];
}

function toIngestionRun(row: RunRow): IngestionRun {
  return {
    id: row.id,
    status: row.status as IngestionStatus,
    trigger: row.trigger as IngestionTrigger,
    startedAt: row.startedAt,
    heartbeatAt: row.heartbeatAt,
    finishedAt: row.finishedAt,
    makesTotal: row.makesTotal,
    makesSucceeded: row.makesSucceeded,
    makesFailed: row.makesFailed,
    failedMakeIds: row.failedMakeIds ?? [],
    errorMessage: row.errorMessage,
  };
}
