import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { loadConfig } from '../../src/config/index.js';
import { VEHICLE_SOURCE } from '../../src/vehicles/domain/index.js';
import { NhtsaClient } from '../../src/vehicles/infrastructure/nhtsa/nhtsa.client.js';

describe('Application (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://vehicles:vehicles@localhost:5432/vehicles_test',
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

  it('GET /health reports liveness', async () => {
    const response = await request(app.getHttpServer()).get('/health').expect(200);
    expect(response.body).toMatchObject({ status: 'ok' });
  });

  it('GET /ready reports readiness', async () => {
    await request(app.getHttpServer()).get('/ready').expect(200);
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

  it('wires the NHTSA client behind the vehicle source port', () => {
    expect(app.get(VEHICLE_SOURCE)).toBeInstanceOf(NhtsaClient);
  });
});
