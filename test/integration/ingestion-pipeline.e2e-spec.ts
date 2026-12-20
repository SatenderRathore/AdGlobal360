import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { delay, HttpResponse } from 'msw';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { loadConfig } from '../../src/config/index.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import {
  type FinishedRun,
  type IngestionResult,
  IngestionService,
} from '../../src/vehicles/application/ingestion.service.js';
import { makeRecord, makesXml } from '../helpers/nhtsa-fixtures.js';
import {
  createNhtsaMock,
  FULL_MAKES_XML,
  generatedVehicleTypes,
  NHTSA_TEST_BASE_URL,
  upstreamError,
  type VehicleTypeRow,
  vehicleTypesResponse,
  xmlResponse,
} from '../helpers/nhtsa-mock.js';
import { ALL_TABLES, startMigratedPostgres, type TestDatabase } from '../helpers/postgres.js';

/**
 * The whole pipeline with only the remote end faked: NHTSA (MSW, serving the captured XML)
 * → NhtsaClient → IngestionService → PostgreSQL (real migrations) → GraphQL over HTTP.
 */

const API_KEY = 'e2e-admin-key-0123456789';
/** A full run is 12.5k makes; the first 50 by id cover the captured responses for 440 and 474. */
const MAKES_LIMIT = 50;

interface MakeRow {
  makeId: number;
  makeName: string;
  vehicleTypes: VehicleTypeRow[];
}

const ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
};

/** The makes of the capture, read with a regex, independently of the parser under test. */
function capturedMakes(): Array<{ makeId: number; makeName: string }> {
  const pattern = /<Make_ID>(\d+)<\/Make_ID><Make_Name>([^<]*)<\/Make_Name>/g;
  return [...FULL_MAKES_XML.matchAll(pattern)].map((match) => ({
    makeId: Number(match[1]),
    makeName: (match[2] as string).replace(/&\w+;/g, (e) => ENTITIES[e] ?? e).trim(),
  }));
}

/** Types in the captured responses (test/fixtures/nhtsa), written out by hand. */
const CAPTURED_TYPES: Readonly<Record<number, VehicleTypeRow[]>> = {
  440: [
    { typeId: 2, typeName: 'Passenger Car' },
    { typeId: 7, typeName: 'Multipurpose Passenger Vehicle (MPV)' },
  ],
  474: [
    { typeId: 1, typeName: 'Motorcycle' },
    { typeId: 2, typeName: 'Passenger Car' },
    { typeId: 3, typeName: 'Truck' },
    { typeId: 7, typeName: 'Multipurpose Passenger Vehicle (MPV)' },
  ],
};

/** What the API must serve after one clean run: the unified shape, ordered by makeId. */
const EXPECTED: MakeRow[] = capturedMakes()
  .sort((a, b) => a.makeId - b.makeId)
  .slice(0, MAKES_LIMIT)
  .map((make) => ({
    ...make,
    vehicleTypes: CAPTURED_TYPES[make.makeId] ?? generatedVehicleTypes(make.makeId),
  }));

const ALL_MAKES_QUERY = `query {
  makes(first: 100) {
    items { makeId makeName vehicleTypes { typeId typeName } }
    pageInfo { hasNextPage }
    totalCount
  }
}`;
const LATEST_RUN_QUERY = `query { latestIngestionRun { status trigger makesTotal makesSucceeded makesFailed finishedAt } }`;

function finished(result: IngestionResult): FinishedRun {
  if (result.kind !== 'finished') throw new Error('expected the run to take the lock');
  return result;
}

describe('Ingestion pipeline (e2e: MSW-faked NHTSA → PostgreSQL → GraphQL)', () => {
  const nhtsa = createNhtsaMock();
  let db: TestDatabase;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ingestion: IngestionService;

  const gql = (query: string, headers: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .post('/graphql')
      .set('content-type', 'application/json')
      .set(headers)
      .send({ query })
      .expect(200);

  /** Everything a client can read, so tests can assert "nothing changed" in one comparison. */
  async function servedSnapshot() {
    const [makes, types] = await Promise.all([
      gql(ALL_MAKES_QUERY),
      gql(`query { vehicleTypes { typeId typeName } }`),
    ]);
    expect(makes.body.errors).toBeUndefined();
    return { makes: makes.body.data.makes, vehicleTypes: types.body.data.vehicleTypes };
  }

  async function latestRun() {
    const response = await gql(LATEST_RUN_QUERY);
    return response.body.data.latestIngestionRun;
  }

  const ingest = async () => finished(await ingestion.run('CLI'));

  beforeAll(async () => {
    db = await startMigratedPostgres();
    nhtsa.listen();
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: db.url,
      DATABASE_POOL_SIZE: '5',
      NHTSA_BASE_URL: NHTSA_TEST_BASE_URL,
      HTTP_TIMEOUT_MS: '5000',
      HTTP_MAX_RETRIES: '2',
      HTTP_RETRY_BASE_DELAY_MS: '0',
      HTTP_RETRY_MAX_DELAY_MS: '0',
      INGESTION_CONCURRENCY: '8',
      INGESTION_MAKES_LIMIT: String(MAKES_LIMIT),
      FEATURE_INGESTION_MUTATION: 'true',
      ADMIN_API_KEY: API_KEY,
    });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.forRoot(config)],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    ingestion = app.get(IngestionService);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    nhtsa.close();
    await db?.stop();
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(`TRUNCATE ${ALL_TABLES}`);
  });

  afterEach(() => {
    nhtsa.reset();
  });

  describe('a clean run', () => {
    it('ingests the captured XML and serves it in the unified shape', async () => {
      const result = await ingest();

      expect(result).toMatchObject({
        status: 'SUCCEEDED',
        summary: { makesTotal: 50, makesSucceeded: 50, makesFailed: 0, failedMakeIds: [] },
      });
      // One makes call, then exactly one vehicle-types call per selected make.
      expect(nhtsa.requests.filter((path) => path.endsWith('/getallmakes'))).toHaveLength(1);
      const typeCalls = nhtsa.requests.filter((path) =>
        path.includes('/GetVehicleTypesForMakeId/'),
      );
      expect(typeCalls.map((path) => Number(path.split('/').pop())).sort((a, b) => a - b)).toEqual(
        EXPECTED.map((make) => make.makeId),
      );

      const served = await servedSnapshot();
      expect(served.makes).toEqual({
        items: EXPECTED,
        pageInfo: { hasNextPage: false },
        totalCount: 50,
      });
      expect(served.vehicleTypes).toEqual([
        { typeId: 1, typeName: 'Motorcycle' },
        { typeId: 2, typeName: 'Passenger Car' },
        { typeId: 3, typeName: 'Truck' },
        { typeId: 7, typeName: 'Multipurpose Passenger Vehicle (MPV)' },
      ]);
    });

    it('serves the single-make, filter and run queries from the stored data', async () => {
      await ingest();

      const aston = await gql(
        `query { make(makeId: 440) { makeId makeName vehicleTypes { typeId typeName } } }`,
      );
      expect(aston.body.data.make).toEqual(EXPECTED.find((make) => make.makeId === 440));

      const mpvMakers = await gql(
        `query { makes(first: 10, filter: { nameContains: "a", vehicleTypeId: 7 }) { items { makeName } totalCount } }`,
      );
      expect(mpvMakers.body.data.makes).toEqual({
        items: [{ makeName: 'ASTON MARTIN' }, { makeName: 'HONDA' }],
        totalCount: 2,
      });

      expect(await latestRun()).toEqual({
        status: 'SUCCEEDED',
        trigger: 'CLI',
        makesTotal: 50,
        makesSucceeded: 50,
        makesFailed: 0,
        finishedAt: expect.any(String) as string,
      });
    });

    it('retries transient upstream errors and still succeeds', async () => {
      nhtsa.server.use(
        nhtsa.makes(() => upstreamError(503), { once: true }),
        nhtsa.vehicleTypes(474, () => upstreamError(502), { once: true }),
        nhtsa.vehicleTypes(441, () => new HttpResponse(null, { status: 429 }), { once: true }),
      );

      expect(await ingest()).toMatchObject({ status: 'SUCCEEDED' });
      expect((await servedSnapshot()).makes.items).toEqual(EXPECTED);
      // The failed attempts were made too: 2 makes calls, and 2 calls each for makes 474 and 441.
      expect(nhtsa.requests).toHaveLength(2 + MAKES_LIMIT + 2);
    });
  });

  describe('re-running', () => {
    it('is idempotent: unchanged upstream data writes nothing and serves the same result', async () => {
      await ingest();
      const before = await servedSnapshot();
      const rowsBefore = await prisma.makeVehicleType.count();

      const second = await ingest();

      expect(second.status).toBe('SUCCEEDED');
      expect(second.stats).toEqual({
        makesInserted: 0,
        makesRenamed: 0,
        makesDeleted: 0,
        vehicleTypesWritten: 0,
        linksAdded: 0,
        linksRemoved: 0,
      });
      expect(await servedSnapshot()).toEqual(before);
      expect(await prisma.makeVehicleType.count()).toBe(rowsBefore);
      expect(await prisma.ingestionRun.count({ where: { status: 'SUCCEEDED' } })).toBe(2);
    });

    it('applies upstream changes: a rename, a removed make and changed vehicle types', async () => {
      await ingest();
      const renamed = FULL_MAKES_XML.replace(
        '<Make_ID>441</Make_ID><Make_Name>TESLA</Make_Name>',
        '<Make_ID>441</Make_ID><Make_Name>TESLA, INC.</Make_Name>',
      ).replace(/<AllVehicleMakes><Make_ID>442<\/Make_ID>.*?<\/AllVehicleMakes>/, '');
      nhtsa.server.use(
        nhtsa.makes(() => xmlResponse(renamed.replace(/<Count>\d+</, '<Count>12485<'))),
        nhtsa.vehicleTypes(440, () =>
          xmlResponse(vehicleTypesResponse(440, [{ typeId: 3, typeName: 'Truck' }])),
        ),
      );

      const result = await ingest();

      expect(result.status).toBe('SUCCEEDED');
      // 442 left; the 51st make by id (491) moved into the first 50.
      expect(result.stats).toMatchObject({
        makesInserted: 1,
        makesRenamed: 1,
        makesDeleted: 1,
        linksAdded: 1,
        linksRemoved: 2,
      });
      const items: MakeRow[] = (await servedSnapshot()).makes.items;
      expect(items.find((make) => make.makeId === 441)?.makeName).toBe('TESLA, INC.');
      expect(items.some((make) => make.makeId === 442)).toBe(false);
      expect(items.at(-1)?.makeId).toBe(491);
      expect(items.find((make) => make.makeId === 440)?.vehicleTypes).toEqual([
        { typeId: 3, typeName: 'Truck' },
      ]);
    });

    it('commits PARTIAL when few makes fail, and those makes keep their previous types', async () => {
      await ingest();
      nhtsa.server.use(
        nhtsa.vehicleTypes(474, () => upstreamError(500)),
        nhtsa.vehicleTypes(440, () =>
          xmlResponse(vehicleTypesResponse(440, [{ typeId: 3, typeName: 'Truck' }])),
        ),
      );

      // 1 of 50 makes failed: 2%, exactly the default limit.
      const result = await ingest();

      expect(result).toMatchObject({
        status: 'PARTIAL',
        summary: { makesTotal: 50, makesSucceeded: 49, makesFailed: 1, failedMakeIds: [474] },
      });
      const items: MakeRow[] = (await servedSnapshot()).makes.items;
      expect(items.find((make) => make.makeId === 474)?.vehicleTypes).toEqual(CAPTURED_TYPES[474]);
      expect(items.find((make) => make.makeId === 440)?.vehicleTypes).toEqual([
        { typeId: 3, typeName: 'Truck' },
      ]);
      expect(await latestRun()).toMatchObject({ status: 'PARTIAL', makesFailed: 1 });
    });
  });

  describe('a failed run leaves the previous snapshot untouched', () => {
    const renamedTesla = FULL_MAKES_XML.replace('<Make_Name>TESLA<', '<Make_Name>RENAMED<');

    it.each([
      {
        case: 'the makes list is down',
        arrange: () => [nhtsa.makes(() => upstreamError(503))],
        reason: /HTTP 503/,
      },
      {
        case: 'the makes list is not valid XML',
        arrange: () => [nhtsa.makes(() => xmlResponse('<Response><Count>1</Count><Results>'))],
        reason: /./,
      },
      {
        case: 'the makes list shrank by more than half (a truncated response)',
        arrange: () => [
          nhtsa.makes(() => xmlResponse(makesXml([makeRecord(440, 'ASTON MARTIN')]))),
        ],
        reason: /shrank from 50 to 1/,
      },
      {
        case: 'more makes failed than the failure limit allows',
        arrange: () => [
          // Would rename a make if anything were committed.
          nhtsa.makes(() => xmlResponse(renamedTesla)),
          ...[441, 443, 445].map((makeId) => nhtsa.vehicleTypes(makeId, () => upstreamError(500))),
        ],
        reason: /3 of 50 makes failed \(6\.0%\), above the 2\.0% limit/,
      },
    ])('when $case', async ({ arrange, reason }) => {
      await ingest();
      const before = await servedSnapshot();
      nhtsa.server.use(...arrange());

      const result = await ingest();

      expect(result.status).toBe('FAILED');
      expect(result.errorMessage).toMatch(reason);
      expect(await servedSnapshot()).toEqual(before);
      expect(await latestRun()).toMatchObject({
        status: 'FAILED',
        finishedAt: expect.any(String) as string,
      });
      const stored = await prisma.ingestionRun.findFirst({ orderBy: { startedAt: 'desc' } });
      expect(stored?.errorMessage).toBe(result.errorMessage);
    });

    it('when the first run ever fails, the API serves an empty result', async () => {
      nhtsa.server.use(nhtsa.makes(() => upstreamError(503)));

      expect((await ingest()).status).toBe('FAILED');
      expect(await servedSnapshot()).toEqual({
        makes: { items: [], pageInfo: { hasNextPage: false }, totalCount: 0 },
        vehicleTypes: [],
      });
    });
  });

  describe('the triggerIngestion mutation', () => {
    const TRIGGER = `mutation { triggerIngestion { status trigger } }`;

    it('answers while RUNNING, refuses a second run, and serves the old data until the commit', async () => {
      await ingest();
      const before = await servedSnapshot();
      // Hold one vehicle-types response until the assertions on the running state are done.
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      nhtsa.server.use(
        nhtsa.makes(() => xmlResponse(FULL_MAKES_XML.replace('>TESLA<', '>TESLA MOTORS<'))),
        nhtsa.vehicleTypes(474, async () => {
          await held;
          return undefined;
        }),
      );

      const started = await gql(TRIGGER, { 'x-api-key': API_KEY });
      expect(started.body).toEqual({
        data: { triggerIngestion: { status: 'RUNNING', trigger: 'MANUAL' } },
      });

      const second = await gql(TRIGGER, { 'x-api-key': API_KEY });
      expect(second.body.errors[0].extensions.code).toBe('INGESTION_ALREADY_RUNNING');
      expect(await latestRun()).toMatchObject({ status: 'RUNNING', finishedAt: null });
      // Readers see the previous snapshot until the new one is committed in one transaction.
      expect(await servedSnapshot()).toEqual(before);

      release();
      await vi.waitFor(
        async () => {
          expect(await latestRun()).toMatchObject({ status: 'SUCCEEDED', trigger: 'MANUAL' });
        },
        { timeout: 15_000, interval: 50 },
      );
      const make = await gql(`query { make(makeId: 441) { makeName } }`);
      expect(make.body.data.make).toEqual({ makeName: 'TESLA MOTORS' });
    });

    it('is refused without the API key, and starts nothing', async () => {
      const response = await gql(TRIGGER, { 'x-api-key': 'wrong-key-0123456789' });
      expect(response.body.errors[0].extensions.code).toBe('UNAUTHENTICATED');
      await delay(50);
      expect(nhtsa.requests).toEqual([]);
      expect(await latestRun()).toBeNull();
    });
  });
});
