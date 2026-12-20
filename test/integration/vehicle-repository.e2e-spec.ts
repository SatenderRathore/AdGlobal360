import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { IngestionLockLostError, PersistenceError } from '../../src/common/errors/index.js';
import { loadConfig } from '../../src/config/index.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import type { IngestionRun, RunSummary } from '../../src/vehicles/domain/ingestion-run.js';
import { parseMakesXml } from '../../src/vehicles/domain/transform/parse-makes.js';
import type { VehicleSnapshot } from '../../src/vehicles/domain/ports/vehicle-repository.port.js';
import { PrismaVehicleRepository } from '../../src/vehicles/infrastructure/persistence/prisma-vehicle.repository.js';
import { catchRejection } from '../helpers/catch-error.js';
import { readFixture } from '../helpers/nhtsa-fixtures.js';
import { prismaCli, startMigratedPostgres, type TestDatabase } from '../helpers/postgres.js';

const SUMMARY: RunSummary = { makesTotal: 3, makesSucceeded: 3, makesFailed: 0, failedMakeIds: [] };

/** `[makeId, makeName, typeIds | null]`; null = the make's types fetch failed this run. */
type MakeSpec = readonly [number, string, readonly number[] | null];

const TYPE_NAMES: Readonly<Record<number, string>> = {
  1: 'Motorcycle',
  2: 'Passenger Car',
  3: 'Truck',
  6: 'Trailer',
  7: 'Multipurpose Passenger Vehicle (MPV)',
};

function snapshot(...specs: MakeSpec[]): VehicleSnapshot {
  return {
    makes: specs.map(([makeId, makeName]) => ({ makeId, makeName })),
    vehicleTypesByMake: new Map(
      specs
        .filter((spec): spec is readonly [number, string, readonly number[]] => spec[2] !== null)
        .map(([makeId, , typeIds]) => [
          makeId,
          typeIds.map((typeId) => ({ typeId, typeName: TYPE_NAMES[typeId] ?? `Type ${typeId}` })),
        ]),
    ),
  };
}

describe('PrismaVehicleRepository (real PostgreSQL)', () => {
  let db: TestDatabase;
  let prisma: PrismaService;
  let repo: PrismaVehicleRepository;

  beforeAll(async () => {
    db = await startMigratedPostgres();
    prisma = new PrismaService({ url: db.url, poolSize: 10 });
    repo = new PrismaVehicleRepository(prisma);
  }, 180_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await db?.stop();
  });

  beforeEach(async () => {
    await prisma.$executeRaw`TRUNCATE make_vehicle_types, makes, vehicle_types, ingestion_runs`;
  });

  async function startedRun(): Promise<IngestionRun> {
    const result = await repo.startRun('CLI');
    if (!result.acquired) throw new Error('expected to acquire the ingestion lock');
    return result.run;
  }

  /** Commits through a fresh run, as every ingestion does. */
  async function commit(data: VehicleSnapshot, status: 'SUCCEEDED' | 'PARTIAL' = 'SUCCEEDED') {
    const run = await startedRun();
    return repo.commitSnapshot(run.id, data, { status, summary: SUMMARY });
  }

  /** The stored snapshot as `[makeId, makeName, typeIds]`, sorted. */
  async function stored() {
    const makes = await prisma.make.findMany({
      orderBy: { id: 'asc' },
      include: { vehicleTypes: { orderBy: { vehicleTypeId: 'asc' } } },
    });
    return makes.map((make) => [
      make.id,
      make.name,
      make.vehicleTypes.map((link) => link.vehicleTypeId),
    ]);
  }

  describe('schema', () => {
    it('matches schema.prisma exactly after the migrations (no drift)', async () => {
      const { stdout } = await prismaCli(
        db.url,
        'migrate',
        'diff',
        '--from-config-datasource',
        '--to-schema',
        'prisma/schema.prisma',
        '--exit-code',
      );
      expect(stdout).toContain('No difference detected');
    });

    it('has the trigram name index and the single-running lock index', async () => {
      const indexes = await prisma.$queryRaw<Array<{ indexname: string; indexdef: string }>>`
        SELECT indexname, indexdef FROM pg_indexes
        WHERE indexname IN ('makes_name_trgm_idx', 'ingestion_runs_single_running')
        ORDER BY indexname`;
      expect(indexes).toEqual([
        {
          indexname: 'ingestion_runs_single_running',
          indexdef: expect.stringMatching(/UNIQUE INDEX .* WHERE \(status = 'RUNNING'/) as string,
        },
        {
          indexname: 'makes_name_trgm_idx',
          indexdef: expect.stringContaining('USING gin (name gin_trgm_ops)') as string,
        },
      ]);
    });
  });

  describe('ingestion lock', () => {
    it('lets one run hold the lock and reports who holds it', async () => {
      const first = await repo.startRun('STARTUP');
      const second = await repo.startRun('MANUAL');
      expect(first).toMatchObject({
        acquired: true,
        run: { status: 'RUNNING', trigger: 'STARTUP' },
      });
      expect(second).toEqual({ acquired: false, activeRun: first.acquired ? first.run : null });
    });

    it('grants the lock to exactly one of many concurrent starts', async () => {
      const results = await Promise.all(
        Array.from({ length: 10 }, () => repo.startRun('SCHEDULE')),
      );
      expect(results.filter((result) => result.acquired)).toHaveLength(1);
    });

    it('releases the lock when the run finishes', async () => {
      const run = await startedRun();
      await expect(repo.failRun(run.id, 'upstream down')).resolves.toBe(true);
      await expect(repo.startRun('CLI')).resolves.toMatchObject({ acquired: true });
    });

    it('refreshes the heartbeat of a RUNNING run only', async () => {
      const run = await startedRun();
      await prisma.$executeRaw`
        UPDATE ingestion_runs SET heartbeat_at = now() - interval '1 hour'`;
      await expect(repo.heartbeat(run.id)).resolves.toBe(true);
      const latest = await repo.findLatestRun();
      expect(Date.now() - (latest?.heartbeatAt.getTime() ?? 0)).toBeLessThan(60_000);

      await repo.failRun(run.id, 'stopped');
      await expect(repo.heartbeat(run.id)).resolves.toBe(false);
    });

    it('abandons runs without a recent heartbeat, freeing the lock', async () => {
      const run = await startedRun();
      await prisma.$executeRaw`
        UPDATE ingestion_runs SET heartbeat_at = now() - interval '10 minutes'`;
      const abandoned = await repo.abandonStaleRuns(120_000);
      expect(abandoned).toEqual([
        expect.objectContaining({
          id: run.id,
          status: 'FAILED',
          errorMessage: 'Abandoned: no heartbeat for 120000 ms',
          finishedAt: expect.any(Date) as Date,
        }),
      ]);
      await expect(repo.startRun('CLI')).resolves.toMatchObject({ acquired: true });
    });

    it('leaves runs with a fresh heartbeat alone', async () => {
      await startedRun();
      await expect(repo.abandonStaleRuns(120_000)).resolves.toEqual([]);
    });

    it('records why a run failed, with its counts', async () => {
      const run = await startedRun();
      const summary = { makesTotal: 10, makesSucceeded: 2, makesFailed: 8, failedMakeIds: [3, 4] };
      await expect(repo.failRun(run.id, 'too many failures', summary)).resolves.toBe(true);
      await expect(repo.findLatestRun()).resolves.toMatchObject({
        status: 'FAILED',
        errorMessage: 'too many failures',
        ...summary,
      });
      await expect(repo.failRun(run.id, 'again')).resolves.toBe(false);
    });

    it('finds the latest run, optionally by status', async () => {
      await expect(repo.findLatestRun()).resolves.toBeNull();
      await commit(snapshot([1, 'ACME', [2]]));
      const failed = await startedRun();
      await repo.failRun(failed.id, 'boom');
      await expect(repo.findLatestRun()).resolves.toMatchObject({ id: failed.id });
      await expect(repo.findLatestRun(['SUCCEEDED', 'PARTIAL'])).resolves.toMatchObject({
        status: 'SUCCEEDED',
        makesTotal: 3,
        failedMakeIds: [],
      });
    });
  });

  describe('commitSnapshot', () => {
    it('writes makes, types and links, and finishes the run in the same transaction', async () => {
      const run = await startedRun();
      const stats = await repo.commitSnapshot(
        run.id,
        snapshot(
          [440, 'ASTON MARTIN', [2]],
          [474, 'HONDA', [1, 2, 3, 7]],
          [12_858, 'TRAILERS INC', []],
        ),
        { status: 'PARTIAL', summary: { ...SUMMARY, makesFailed: 1, failedMakeIds: [9] } },
      );
      expect(stats).toEqual({
        makesInserted: 3,
        makesRenamed: 0,
        makesDeleted: 0,
        vehicleTypesWritten: 4,
        linksAdded: 5,
        linksRemoved: 0,
      });
      await expect(stored()).resolves.toEqual([
        [440, 'ASTON MARTIN', [2]],
        [474, 'HONDA', [1, 2, 3, 7]],
        [12_858, 'TRAILERS INC', []],
      ]);
      await expect(repo.findLatestRun()).resolves.toMatchObject({
        id: run.id,
        status: 'PARTIAL',
        finishedAt: expect.any(Date) as Date,
        failedMakeIds: [9],
      });
      await expect(repo.countMakes()).resolves.toBe(3);
    });

    it('changes nothing when the same data is committed again', async () => {
      const data = snapshot([1, 'ACME', [2, 3]], [2, 'BOLT', [1]]);
      await commit(data);
      await expect(commit(data)).resolves.toEqual({
        makesInserted: 0,
        makesRenamed: 0,
        makesDeleted: 0,
        vehicleTypesWritten: 0,
        linksAdded: 0,
        linksRemoved: 0,
      });
    });

    it('applies renames, deletions and link changes as a diff', async () => {
      await commit(snapshot([1, 'ACME', [2, 3]], [2, 'BOLT', [1]], [3, 'GONE', [6]]));
      const stats = await commit(
        snapshot([1, 'ACME MOTORS', [3, 7]], [2, 'BOLT', [1]], [4, 'NEW', [2]]),
      );
      expect(stats).toEqual({
        makesInserted: 1,
        makesRenamed: 1,
        makesDeleted: 1,
        vehicleTypesWritten: 1, // type 7 is new
        linksAdded: 2, // 1→7, 4→2
        linksRemoved: 1, // 1→2 (3→6 went with make 3)
      });
      await expect(stored()).resolves.toEqual([
        [1, 'ACME MOTORS', [3, 7]],
        [2, 'BOLT', [1]],
        [4, 'NEW', [2]],
      ]);
    });

    it('keeps the stored types of a make whose fetch failed (ROADMAP D8)', async () => {
      await commit(snapshot([1, 'ACME', [2, 3]], [2, 'BOLT', [1]]));
      const syncedBefore = await prisma.make.findUniqueOrThrow({ where: { id: 1 } });
      await commit(snapshot([1, 'ACME', null], [2, 'BOLT', [6]]), 'PARTIAL');
      await expect(stored()).resolves.toEqual([
        [1, 'ACME', [2, 3]],
        [2, 'BOLT', [6]],
      ]);
      const syncedAfter = await prisma.make.findUniqueOrThrow({ where: { id: 1 } });
      expect(syncedAfter.vehicleTypesSyncedAt).toEqual(syncedBefore.vehicleTypesSyncedAt);
    });

    it('clears the types of a make that now reports none', async () => {
      await commit(snapshot([1, 'ACME', [2, 3]]));
      await commit(snapshot([1, 'ACME', []]));
      await expect(stored()).resolves.toEqual([[1, 'ACME', []]]);
    });

    it('stores names with quotes, commas, braces, backslashes and entities intact', async () => {
      const names = [
        'O\'BRIEN "CUSTOM", INC',
        '{BRACES}',
        'BACK\\SLASH',
        '3&1 ENTERPRISES, LLC',
        'NULL',
        '818',
      ];
      await commit(snapshot(...names.map((name, index): MakeSpec => [index + 1, name, []])));
      const rows = await prisma.make.findMany({ orderBy: { id: 'asc' } });
      expect(rows.map((row) => row.name)).toEqual(names);
    });

    it('rolls back and reports a lost lock when the run is no longer RUNNING', async () => {
      const run = await startedRun();
      await repo.failRun(run.id, 'declared abandoned by another replica');
      const error = await catchRejection(
        repo.commitSnapshot(run.id, snapshot([1, 'ACME', [2]]), {
          status: 'SUCCEEDED',
          summary: SUMMARY,
        }),
        IngestionLockLostError,
      );
      expect(error.context).toEqual({ runId: run.id, status: 'FAILED' });
      await expect(repo.countMakes()).resolves.toBe(0);
    });

    it('rolls everything back when a statement fails halfway', async () => {
      await commit(snapshot([1, 'ACME', [2]]));
      // Vehicle types are written first; the out-of-range make id then fails the makes insert.
      const error = await catchRejection(
        commit(snapshot([1, 'ACME', [2, 7]], [2_147_483_648, 'TOO BIG', []])),
        PersistenceError,
      );
      expect(error.retryable).toBe(false);
      await expect(stored()).resolves.toEqual([[1, 'ACME', [2]]]);
      await expect(prisma.vehicleType.count()).resolves.toBe(1);
      await expect(repo.findLatestRun(['SUCCEEDED'])).resolves.toMatchObject({
        status: 'SUCCEEDED',
      });
    });

    it('commits the full real makes list in one set-based transaction, then re-commits as a no-op', async () => {
      const { items: makes } = parseMakesXml(readFixture('makes.full.xml.gz'));
      const typesOf = (makeId: number): number[] =>
        [[2], [2, 3], [6], [1, 2, 3, 7]][makeId % 4] ?? [];
      const data = snapshot(
        ...makes.map(({ makeId, makeName }): MakeSpec => [makeId, makeName, typesOf(makeId)]),
      );
      const expectedLinks = makes.reduce((sum, make) => sum + typesOf(make.makeId).length, 0);

      const startedAt = performance.now();
      const first = await commit(data);
      const firstMs = performance.now() - startedAt;
      expect(first).toMatchObject({ makesInserted: makes.length, linksAdded: expectedLinks });
      expect(firstMs).toBeLessThan(20_000);

      const second = await commit(data);
      expect(second).toEqual({
        makesInserted: 0,
        makesRenamed: 0,
        makesDeleted: 0,
        vehicleTypesWritten: 0,
        linksAdded: 0,
        linksRemoved: 0,
      });
      await expect(repo.countMakes()).resolves.toBe(makes.length);
    }, 60_000);
  });

  describe('readiness probe with a real database', () => {
    let app: INestApplication<App>;

    beforeAll(async () => {
      const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: db.url });
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule.forRoot(config)],
      }).compile();
      app = moduleRef.createNestApplication();
      await app.init();
    });

    afterAll(async () => {
      await app?.close();
    });

    it('GET /ready reports the database as up', async () => {
      const response = await request(app.getHttpServer()).get('/ready').expect(200);
      expect(response.body).toMatchObject({ status: 'ok', info: { database: { status: 'up' } } });
    });
  });
});
