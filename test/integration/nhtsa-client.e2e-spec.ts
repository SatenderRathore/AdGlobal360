import { once } from 'node:events';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { HttpStatusError, NetworkError } from '../../src/common/errors/index.js';
import {
  NhtsaClient,
  type NhtsaClientOptions,
} from '../../src/vehicles/infrastructure/nhtsa/nhtsa.client.js';
import { catchRejection } from '../helpers/catch-error.js';
import { readFixture } from '../helpers/nhtsa-fixtures.js';

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

/**
 * The real client (global fetch, real sockets, real timers) against a local HTTP server, so the
 * error classification is checked against what undici actually throws, not against fakes.
 */
describe('NhtsaClient over real HTTP', () => {
  let server: Server;
  let baseUrl: string;
  let handler: Handler;
  let hits: string[];

  beforeAll(async () => {
    server = createServer((req, res) => {
      hits.push(req.url ?? '');
      // No keep-alive, so every attempt reaches the server and `hits` counts attempts exactly.
      // (With keep-alive, a pooled socket the server already closed fails with UND_ERR_SOCKET
      // before the request arrives: one more real-world reason to retry connection errors.)
      res.setHeader('connection', 'close');
      handler(req, res);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/vehicles`;
  });

  beforeEach(() => {
    hits = [];
  });

  afterEach(() => {
    server.closeAllConnections();
  });

  afterAll(async () => {
    server.close();
    await once(server, 'close');
  });

  const client = (overrides: Partial<NhtsaClientOptions> = {}): NhtsaClient =>
    new NhtsaClient({
      baseUrl,
      makesPath: '/getallmakes?format=XML',
      vehicleTypesPath: '/GetVehicleTypesForMakeId/{makeId}?format=xml',
      timeoutMs: 2_000,
      retry: { maxRetries: 2, baseDelayMs: 5, maxDelayMs: 50 },
      userAgent: 'vehicle-data-service/e2e',
      ...overrides,
    });

  const xml =
    (body: string): Handler =>
    (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/xml; charset=utf-8' });
      res.end(body);
    };

  it('downloads and parses the full makes list', async () => {
    let userAgent: string | undefined;
    const body = readFixture('makes.full.xml.gz');
    handler = (req, res) => {
      userAgent = req.headers['user-agent'];
      xml(body)(req, res);
    };
    const { items, rejected } = await client().fetchMakes();
    expect(items.length).toBeGreaterThan(12_000);
    expect(rejected).toEqual([]);
    expect(hits).toEqual(['/api/vehicles/getallmakes?format=XML']);
    expect(userAgent).toBe('vehicle-data-service/e2e');
  });

  it('retries a 503 that carries Retry-After, then succeeds', async () => {
    let calls = 0;
    handler = (req, res) => {
      calls += 1;
      if (calls === 1) {
        res.writeHead(503, { 'retry-after': '0' });
        res.end('maintenance');
        return;
      }
      xml(readFixture('vehicle-types.474.many.xml'))(req, res);
    };
    const { items } = await client().fetchVehicleTypes(474);
    expect(items).toHaveLength(4);
    expect(hits).toEqual([
      '/api/vehicles/GetVehicleTypesForMakeId/474?format=xml',
      '/api/vehicles/GetVehicleTypesForMakeId/474?format=xml',
    ]);
  });

  it('classifies a connection reset and retries it until the budget runs out', async () => {
    handler = (req) => {
      req.socket.destroy();
    };
    const error = await catchRejection(client().fetchVehicleTypes(440), NetworkError);
    expect(error.kind).toBe('connection');
    expect(error.context).toMatchObject({ causeCode: 'UND_ERR_SOCKET' });
    expect(hits).toHaveLength(3);
  });

  it('classifies a connection dropped halfway through the body', async () => {
    handler = (req, res) => {
      res.writeHead(200, { 'content-length': '10000' });
      res.write('<Response><Count>');
      setTimeout(() => req.socket.destroy(), 10);
    };
    const error = await catchRejection(
      client({ retry: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0 } }).fetchMakes(),
      NetworkError,
    );
    expect(error.kind).toBe('connection');
  });

  it('times out a server that never answers', async () => {
    handler = () => undefined;
    const error = await catchRejection(
      client({
        timeoutMs: 100,
        retry: { maxRetries: 1, baseDelayMs: 1, maxDelayMs: 1 },
      }).fetchMakes(),
      NetworkError,
    );
    expect(error.kind).toBe('timeout');
    expect(hits).toHaveLength(2);
  });

  it('does not retry a 404', async () => {
    handler = (_req, res) => {
      res.writeHead(404);
      res.end('not found');
    };
    const error = await catchRejection(client().fetchMakes(), HttpStatusError);
    expect(error).toMatchObject({ status: 404, retryable: false });
    expect(hits).toHaveLength(1);
  });

  it('classifies a refused connection', async () => {
    const closed = createServer();
    closed.listen(0, '127.0.0.1');
    await once(closed, 'listening');
    const { port } = closed.address() as AddressInfo;
    closed.close();
    await once(closed, 'close');

    const error = await catchRejection(
      client({ baseUrl: `http://127.0.0.1:${port}/api/vehicles` }).fetchMakes(),
      NetworkError,
    );
    expect(error.context).toMatchObject({ kind: 'connection', causeCode: 'ECONNREFUSED' });
  });
});
