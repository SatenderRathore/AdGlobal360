import { once } from 'node:events';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { loadConfig } from '../../src/config/index.js';
import { VEHICLE_REPOSITORY, VEHICLE_SOURCE } from '../../src/vehicles/domain/index.js';
import { NhtsaClient } from '../../src/vehicles/infrastructure/nhtsa/nhtsa.client.js';
import { PrismaVehicleRepository } from '../../src/vehicles/infrastructure/persistence/prisma-vehicle.repository.js';

/** A local port with nothing listening, so the database is reliably unreachable. */
async function closedPort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

/** Boots the whole application without a database (see vehicle-repository.e2e-spec.ts for one). */
describe('Application (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: `postgresql://vehicles:vehicles@127.0.0.1:${await closedPort()}/vehicles`,
    });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.forRoot(config)],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health reports liveness, even with the database down', async () => {
    const response = await request(app.getHttpServer()).get('/health').expect(200);
    expect(response.body).toMatchObject({ status: 'ok' });
  });

  it('GET /ready reports 503 while the database is unreachable', async () => {
    const response = await request(app.getHttpServer()).get('/ready').expect(503);
    expect(response.body).toMatchObject({
      status: 'error',
      error: { database: { status: 'down', message: 'Database unavailable' } },
    });
    // The probe is public: no host, port or driver internals in the body.
    expect(JSON.stringify(response.body)).not.toMatch(/127\.0\.0\.1|prisma|P2010/i);
  });

  it('echoes a caller-supplied request id', async () => {
    const response = await request(app.getHttpServer())
      .get('/health')
      .set('x-request-id', 'trace-42')
      .expect(200);
    expect(response.headers['x-request-id']).toBe('trace-42');
  });

  it('assigns a request id when none (or an unsafe one) is supplied', async () => {
    const response = await request(app.getHttpServer())
      .get('/health')
      .set('x-request-id', 'bad id')
      .expect(200);
    expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('returns 404 for unknown routes', async () => {
    await request(app.getHttpServer()).get('/does-not-exist').expect(404);
  });

  it('wires the adapters behind their ports', () => {
    expect(app.get(VEHICLE_SOURCE)).toBeInstanceOf(NhtsaClient);
    expect(app.get(VEHICLE_REPOSITORY)).toBeInstanceOf(PrismaVehicleRepository);
  });
});
