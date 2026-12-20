import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { GraphQLSchemaHost } from '@nestjs/graphql';
import { Test } from '@nestjs/testing';
import type { Mock } from 'vitest';
import { printSchema } from 'graphql';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { loadConfig } from '../../src/config/index.js';
import { PersistenceError } from '../../src/common/errors/index.js';
import { IngestionService } from '../../src/vehicles/application/ingestion.service.js';
import {
  type IngestionRun,
  VEHICLE_READ,
  VEHICLE_REPOSITORY,
} from '../../src/vehicles/domain/index.js';
import { generateSchemaSdl } from '../../src/vehicles/presentation/graphql/generate-schema.js';
import { CAR, InMemoryVehicleRead, runRow, TRAILER, TRUCK } from '../helpers/in-memory-vehicles.js';

interface StartOptions {
  onStarted: (run: IngestionRun) => void;
}

const API_KEY = 'test-admin-key-0123456789';

async function closedPort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

// Make 1..120. Types: every 3rd make is a car, every 5th a truck; make 440 is the odd one out.
const MAKES = [
  ...Array.from({ length: 120 }, (_, i) => ({ makeId: i + 1, makeName: `Make ${i + 1}` })),
  { makeId: 440, makeName: 'ASTON MARTIN' },
  { makeId: 441, makeName: '100% Cotton_Cars' },
];
const TYPES = new Map(
  MAKES.map((m) => [
    m.makeId,
    [
      ...(m.makeId % 3 === 0 ? [CAR] : []),
      ...(m.makeId % 5 === 0 ? [TRUCK] : []),
      ...(m.makeId === 440 ? [CAR, TRAILER] : []),
    ],
  ]),
);

describe('GraphQL API (e2e, in-memory data)', () => {
  let app: INestApplication<App>;
  let reader: InMemoryVehicleRead;
  let latestRun: IngestionRun | null;
  let findLatestRun: () => Promise<IngestionRun | null>;
  let ingestionRun: Mock<(trigger: string, options: StartOptions) => Promise<unknown>>;

  const gql = (
    query: string,
    variables?: Record<string, unknown>,
    headers: Record<string, string> = {},
  ) =>
    request(app.getHttpServer())
      .post('/graphql')
      .set('content-type', 'application/json')
      .set(headers)
      .send({ query, variables });

  beforeAll(async () => {
    reader = new InMemoryVehicleRead(MAKES, TYPES);
    latestRun = runRow();
    findLatestRun = () => Promise.resolve(latestRun);
    ingestionRun = vi.fn<(trigger: string, options: StartOptions) => Promise<unknown>>();
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: `postgresql://vehicles:vehicles@127.0.0.1:${await closedPort()}/vehicles`,
      FEATURE_INGESTION_MUTATION: 'true',
      ADMIN_API_KEY: API_KEY,
      GRAPHQL_MAX_PAGE_SIZE: '100',
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(config)] })
      .overrideProvider(VEHICLE_READ)
      .useValue(reader)
      .overrideProvider(VEHICLE_REPOSITORY)
      .useValue({ findLatestRun: () => findLatestRun() })
      .overrideProvider(IngestionService)
      .useValue({ run: (trigger: string, options: StartOptions) => ingestionRun(trigger, options) })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    reader.batches.length = 0;
    for (const key of Object.keys(reader.calls) as Array<keyof typeof reader.calls>) {
      reader.calls[key] = 0;
    }
    latestRun = runRow();
    ingestionRun.mockReset();
  });

  describe('queries', () => {
    it('serves the unified shape (README example 1)', async () => {
      const response = await gql(
        `query { makes(first: 3) { items { makeId makeName vehicleTypes { typeId typeName } } pageInfo { hasNextPage endCursor } totalCount } }`,
      ).expect(200);
      expect(response.body.errors).toBeUndefined();
      expect(response.body.data.makes).toEqual({
        items: [
          { makeId: 1, makeName: 'Make 1', vehicleTypes: [] },
          { makeId: 2, makeName: 'Make 2', vehicleTypes: [] },
          {
            makeId: 3,
            makeName: 'Make 3',
            vehicleTypes: [{ typeId: 2, typeName: 'Passenger Car' }],
          },
        ],
        pageInfo: { hasNextPage: true, endCursor: Buffer.from('3').toString('base64url') },
        totalCount: 122,
      });
    });

    it('walks every page with the cursor, without gaps or repeats (example 2)', async () => {
      const seen: number[] = [];
      let after: string | null = null;
      for (let page = 0; page < 10; page++) {
        const response: request.Response = await gql(
          `query ($after: String) { makes(first: 50, after: $after) { items { makeId } pageInfo { hasNextPage endCursor } } }`,
          { after },
        ).expect(200);
        const result = response.body.data.makes;
        seen.push(...result.items.map((m: { makeId: number }) => m.makeId));
        if (!result.pageInfo.hasNextPage) break;
        after = result.pageInfo.endCursor;
      }
      expect(seen).toHaveLength(122);
      expect(new Set(seen).size).toBe(122);
      expect(seen).toEqual([...seen].sort((a, b) => a - b));
    });

    it('filters by name and vehicle type together (example 3)', async () => {
      const response = await gql(
        `query { makes(first: 20, filter: { nameContains: "aston", vehicleTypeId: 2 }) { items { makeId makeName vehicleTypes { typeName } } totalCount } }`,
      ).expect(200);
      expect(response.body.data.makes).toEqual({
        items: [
          {
            makeId: 440,
            makeName: 'ASTON MARTIN',
            vehicleTypes: [
              { typeName: 'Passenger Car' },
              { typeName: 'Truck' },
              { typeName: 'Trailer' },
            ],
          },
        ],
        totalCount: 1,
      });
    });

    it('returns one make, or null for an unknown one (example 4)', async () => {
      const found = await gql(
        `query { make(makeId: 440) { makeId makeName vehicleTypes { typeId } } }`,
      );
      expect(found.body.data.make).toEqual({
        makeId: 440,
        makeName: 'ASTON MARTIN',
        vehicleTypes: [{ typeId: 2 }, { typeId: 3 }, { typeId: 5 }],
      });
      const missing = await gql(`query { make(makeId: 999999) { makeId } }`);
      expect(missing.body).toEqual({ data: { make: null } });
    });

    it('lists the vehicle types', async () => {
      const response = await gql(`query { vehicleTypes { typeId typeName } }`);
      expect(response.body.data.vehicleTypes.map((t: { typeId: number }) => t.typeId)).toEqual([
        2, 3, 5,
      ]);
    });

    it('reports the latest ingestion run (example 5), and null when there is none', async () => {
      const first = await gql(
        `query { latestIngestionRun { id status trigger makesTotal makesSucceeded makesFailed startedAt finishedAt } }`,
      );
      expect(first.body.data.latestIngestionRun).toEqual({
        id: '11111111-1111-4111-8111-111111111111',
        status: 'SUCCEEDED',
        trigger: 'CLI',
        makesTotal: 3,
        makesSucceeded: 3,
        makesFailed: 0,
        startedAt: '2026-12-18T03:00:00.000Z',
        finishedAt: '2026-12-18T03:19:30.000Z',
      });
      latestRun = null;
      const none = await gql(`query { latestIngestionRun { id } }`);
      expect(none.body).toEqual({ data: { latestIngestionRun: null } });
    });

    it('batches vehicleTypes: one query per page, not one per make', async () => {
      await gql(`query { makes(first: 100) { items { makeId vehicleTypes { typeId } } } }`).expect(
        200,
      );
      expect(reader.calls.listMakes).toBe(1);
      expect(reader.calls.findVehicleTypesByMakeIds).toBe(1);
      expect(reader.batches[0]).toHaveLength(100);
    });

    it('batches across aliases and the make query within one request', async () => {
      await gql(
        `query { a: make(makeId: 3) { vehicleTypes { typeId } } b: make(makeId: 5) { vehicleTypes { typeId } } c: make(makeId: 3) { vehicleTypes { typeId } } }`,
      ).expect(200);
      expect(reader.calls.findVehicleTypesByMakeIds).toBe(1);
      // The loader de-duplicates keys.
      expect(reader.batches[0]).toEqual([3, 5]);
    });

    it('does not touch the types table when vehicleTypes is not selected', async () => {
      await gql(`query { makes(first: 5) { items { makeId } } }`).expect(200);
      expect(reader.calls.findVehicleTypesByMakeIds).toBe(0);
    });
  });

  describe('input validation (BAD_USER_INPUT)', () => {
    it.each([
      ['first: 0', 'first must be an integer between 1 and 100'],
      ['first: -5', 'first must be an integer between 1 and 100'],
      ['first: 101', 'first must be an integer between 1 and 100'],
      ['after: "not-a-cursor!"', 'Invalid cursor'],
      ['after: "YWJj"', 'Invalid cursor'],
      ['filter: { vehicleTypeId: 0 }', 'filter.vehicleTypeId must be a positive integer'],
      [
        `filter: { nameContains: "${'x'.repeat(101)}" }`,
        'filter.nameContains must be at most 100 characters',
      ],
    ])('rejects makes(%s)', async (args, message) => {
      const response = await gql(`query { makes(${args}) { totalCount } }`).expect(200);
      expect(response.body.errors).toHaveLength(1);
      expect(response.body.errors[0]).toMatchObject({
        message,
        extensions: { code: 'BAD_USER_INPUT' },
      });
      expect(reader.calls.listMakes).toBe(0);
    });

    it('accepts the maximum page size', async () => {
      const response = await gql(`query { makes(first: 100) { items { makeId } } }`).expect(200);
      expect(response.body.data.makes.items).toHaveLength(100);
    });

    it('treats first: null and a blank name filter as "not given"', async () => {
      const response = await gql(
        `query { makes(first: null, filter: { nameContains: "   " }) { items { makeId } totalCount } }`,
      ).expect(200);
      expect(response.body.data.makes.items).toHaveLength(50);
      expect(response.body.data.makes.totalCount).toBe(122);
    });

    it('passes wildcards through as literal text (escaping is the SQL adapter job)', async () => {
      const response = await gql(
        `query { makes(filter: { nameContains: "100%" }) { items { makeId } } }`,
      );
      expect(response.body.errors).toBeUndefined();
    });

    it('turns a variable of the wrong type into BAD_USER_INPUT', async () => {
      const response = await gql(`query ($n: Int) { makes(first: $n) { totalCount } }`, {
        n: 'ten',
      });
      expect(response.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    });
  });

  describe('safety limits', () => {
    it('accepts the deepest legitimate query (depth 4 of 5)', async () => {
      const response = await gql(`query { makes { items { vehicleTypes { typeId } } } }`).expect(
        200,
      );
      expect(response.body.errors).toBeUndefined();
    });

    it('rejects absurdly nested introspection before executing it', async () => {
      const nested = Array.from({ length: 25 }, () => 'ofType {').join(' ');
      const response = await gql(
        `query { __type(name: "Query") { name ${nested} name ${'}'.repeat(25)} } }`,
      ).expect(400);
      expect(response.body.errors[0]).toMatchObject({
        message: expect.stringContaining('Query is too deep'),
        extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
      });
    });

    it('allows the standard introspection query (its own depth budget)', async () => {
      const response = await gql(
        `query { __schema { queryType { name } types { name fields { name type { kind name ofType { kind name ofType { kind name ofType { kind name } } } } } } } }`,
      );
      expect(response.body.errors).toBeUndefined();
      expect(response.body.data.__schema.queryType.name).toBe('Query');
    });

    it('does not batch HTTP requests (arrays are refused)', async () => {
      const response = await request(app.getHttpServer())
        .post('/graphql')
        .set('content-type', 'application/json')
        .send([{ query: '{ __typename }' }, { query: '{ __typename }' }]);
      expect(response.status).toBe(400);
    });

    it('refuses simple cross-site requests (CSRF prevention)', async () => {
      const response = await request(app.getHttpServer())
        .post('/graphql')
        .set('content-type', 'text/plain')
        .send('{"query":"{ __typename }"}');
      expect(response.status).toBe(400);
    });

    it('rejects an oversized body', async () => {
      const response = await request(app.getHttpServer())
        .post('/graphql')
        .set('content-type', 'application/json')
        .send({ query: `{ __typename } # ${'x'.repeat(200_000)}` });
      expect(response.status).toBe(413);
    });
  });

  describe('error masking', () => {
    it('hides internals of unexpected errors and adds the request id', async () => {
      const original = reader.listMakes.bind(reader);
      reader.listMakes = () => {
        throw new PersistenceError('connect ECONNREFUSED 10.0.0.5:5432 password=hunter2', true, {
          host: '10.0.0.5',
        });
      };
      try {
        const response = await gql(`query { makes { totalCount } }`, undefined, {
          'x-request-id': 'trace-123',
        }).expect(200);
        expect(response.body).toEqual({
          errors: [
            {
              message: 'Internal server error',
              locations: [{ line: 1, column: 9 }],
              path: ['makes'],
              extensions: { code: 'INTERNAL_SERVER_ERROR', requestId: 'trace-123' },
            },
          ],
          data: null,
        });
        expect(JSON.stringify(response.body)).not.toMatch(
          /ECONNREFUSED|hunter2|10\.0\.0\.5|stack/i,
        );
      } finally {
        reader.listMakes = original;
      }
    });

    it('keeps validation messages and strips stack traces', async () => {
      const response = await gql(`query { nope }`).expect(400);
      expect(response.body.errors[0].extensions.code).toBe('GRAPHQL_VALIDATION_FAILED');
      expect(response.body.errors[0].message).toContain('Cannot query field "nope"');
      expect(JSON.stringify(response.body)).not.toContain('stacktrace');
    });

    it('reports syntax errors as GRAPHQL_PARSE_FAILED', async () => {
      const response = await gql(`query {`).expect(400);
      expect(response.body.errors[0].extensions.code).toBe('GRAPHQL_PARSE_FAILED');
    });
  });

  describe('triggerIngestion', () => {
    const mutation = `mutation { triggerIngestion { id status trigger finishedAt } }`;

    it('requires the API key', async () => {
      const attempts: Array<Record<string, string>> = [
        {},
        { 'x-api-key': 'wrong-key-wrong-key-1' },
        { 'x-api-key': '' },
      ];
      for (const headers of attempts) {
        const response = await gql(mutation, undefined, headers).expect(200);
        expect(response.body.errors[0]).toMatchObject({
          message: 'A valid x-api-key header is required',
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }
      expect(ingestionRun).not.toHaveBeenCalled();
    });

    it('starts a run and returns it while it is still RUNNING', async () => {
      const running = runRow({
        id: '22222222-2222-4222-8222-222222222222',
        status: 'RUNNING',
        trigger: 'MANUAL',
        finishedAt: null,
      });
      let finish!: () => void;
      ingestionRun.mockImplementation((_trigger, options) => {
        options.onStarted(running);
        // The pipeline keeps going long after the mutation has answered.
        return new Promise((resolve) => {
          finish = () => resolve({ kind: 'finished' });
        });
      });
      const response = await gql(mutation, undefined, { 'x-api-key': API_KEY }).expect(200);
      expect(response.body).toEqual({
        data: {
          triggerIngestion: {
            id: '22222222-2222-4222-8222-222222222222',
            status: 'RUNNING',
            trigger: 'MANUAL',
            finishedAt: null,
          },
        },
      });
      expect(ingestionRun).toHaveBeenCalledWith('MANUAL', expect.any(Object));
      finish();
    });

    it('answers INGESTION_ALREADY_RUNNING when another run holds the lock', async () => {
      ingestionRun.mockResolvedValue({ kind: 'skipped', activeRun: runRow({ status: 'RUNNING' }) });
      const response = await gql(mutation, undefined, { 'x-api-key': API_KEY }).expect(200);
      expect(response.body.errors[0]).toMatchObject({
        message: 'An ingestion run is already in progress',
        extensions: { code: 'INGESTION_ALREADY_RUNNING' },
      });
    });

    it('masks a database failure while taking the lock', async () => {
      ingestionRun.mockRejectedValue(new PersistenceError('db down', true));
      const response = await gql(mutation, undefined, { 'x-api-key': API_KEY }).expect(200);
      expect(response.body.errors[0].extensions.code).toBe('INTERNAL_SERVER_ERROR');
      expect(response.body.errors[0].message).toBe('Internal server error');
    });
  });

  describe('schema', () => {
    it('is exactly the committed schema.gql', async () => {
      const served = app.get(GraphQLSchemaHost).schema;
      const committed = readFileSync(new URL('../../schema.gql', import.meta.url), 'utf8');
      expect(`${printSchema(served)}\n`).toBe(committed);
      expect(await generateSchemaSdl()).toBe(committed);
    });
  });
});

describe('GraphQL API configuration (e2e)', () => {
  async function boot(env: Record<string, string>) {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: `postgresql://vehicles:vehicles@127.0.0.1:${await closedPort()}/vehicles`,
      ...env,
    });
    const app = (
      await Test.createTestingModule({ imports: [AppModule.forRoot(config)] })
        .overrideProvider(VEHICLE_READ)
        .useValue(new InMemoryVehicleRead(MAKES, TYPES))
        .compile()
    ).createNestApplication();
    await app.init();
    return app;
  }

  it('turns introspection off when configured (production default)', async () => {
    const app = await boot({ GRAPHQL_INTROSPECTION: 'false' });
    try {
      const response = await request(app.getHttpServer())
        .post('/graphql')
        .set('content-type', 'application/json')
        .send({ query: '{ __schema { queryType { name } } }' });
      expect(response.body.errors[0].extensions.code).toBe('GRAPHQL_VALIDATION_FAILED');
    } finally {
      await app.close();
    }
  });

  it('refuses the mutation when the flag is off, even with a valid key', async () => {
    const app = await boot({ FEATURE_INGESTION_MUTATION: 'false', ADMIN_API_KEY: API_KEY });
    try {
      const response = await request(app.getHttpServer())
        .post('/graphql')
        .set('content-type', 'application/json')
        .set('x-api-key', API_KEY)
        .send({ query: 'mutation { triggerIngestion { id } }' });
      expect(response.body.errors[0]).toMatchObject({
        message: 'The ingestion mutation feature is disabled',
        extensions: { code: 'FEATURE_DISABLED' },
      });
    } finally {
      await app.close();
    }
  });

  it('fails closed when the flag is on but no key is configured', async () => {
    const app = await boot({ FEATURE_INGESTION_MUTATION: 'true' });
    try {
      const response = await request(app.getHttpServer())
        .post('/graphql')
        .set('content-type', 'application/json')
        .set('x-api-key', 'anything-anything-1')
        .send({ query: 'mutation { triggerIngestion { id } }' });
      expect(response.body.errors[0].extensions.code).toBe('UNAUTHENTICATED');
    } finally {
      await app.close();
    }
  });
});
