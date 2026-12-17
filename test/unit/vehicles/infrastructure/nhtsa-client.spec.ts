import {
  AbortedError,
  HttpStatusError,
  NetworkError,
  TransformationError,
  XmlParseError,
} from '../../../../src/common/errors/index.js';
import { loadConfig } from '../../../../src/config/index.js';
import type { FetchFn } from '../../../../src/vehicles/infrastructure/http/fetch-text.js';
import type { Sleep } from '../../../../src/vehicles/infrastructure/http/retry.js';
import { createNhtsaClient } from '../../../../src/vehicles/infrastructure/nhtsa/nhtsa-client.factory.js';
import {
  type ClientLogger,
  NhtsaClient,
  type NhtsaClientOptions,
} from '../../../../src/vehicles/infrastructure/nhtsa/nhtsa.client.js';
import { catchRejection } from '../../../helpers/catch-error.js';
import {
  makeRecord,
  makesXml,
  readFixture,
  vehicleTypesXml,
} from '../../../helpers/nhtsa-fixtures.js';

const OPTIONS: NhtsaClientOptions = {
  baseUrl: 'https://vpic.example.test/api/vehicles',
  makesPath: '/getallmakes?format=XML',
  vehicleTypesPath: '/GetVehicleTypesForMakeId/{makeId}?format=xml',
  timeoutMs: 1_000,
  retry: { maxRetries: 3, baseDelayMs: 500, maxDelayMs: 8_000 },
  userAgent: 'vehicle-data-service/test',
};

const xmlResponse = (body: string): Response =>
  new Response(body, { headers: { 'content-type': 'text/xml' } });

/** A fetch that answers each call with the next response (or failure) in the list. */
function scriptedFetch(...steps: Array<Response | Error>) {
  return vi.fn<FetchFn>(() => {
    const step = steps.shift();
    if (step === undefined) throw new Error('unexpected extra request');
    return step instanceof Error ? Promise.reject(step) : Promise.resolve(step);
  });
}

function setup(...steps: Array<Response | Error>) {
  const fetch = scriptedFetch(...steps);
  const sleep = vi.fn<Sleep>(() => Promise.resolve());
  const logger = {
    debug: vi.fn<ClientLogger['debug']>(),
    warn: vi.fn<ClientLogger['warn']>(),
  };
  const client = new NhtsaClient(OPTIONS, { fetch, sleep, logger, random: () => 0.5 });
  return { client, fetch, sleep, logger };
}

const TWO_MAKES = makesXml([makeRecord(440, 'ASTON MARTIN'), makeRecord(474, 'HONDA')]);

describe('NhtsaClient', () => {
  describe('fetchMakes', () => {
    it('requests the makes list and returns the parsed makes', async () => {
      const { client, fetch } = setup(xmlResponse(TWO_MAKES));
      await expect(client.fetchMakes()).resolves.toEqual({
        items: [
          { makeId: 440, makeName: 'ASTON MARTIN' },
          { makeId: 474, makeName: 'HONDA' },
        ],
        rejected: [],
      });
      const [input, init] = fetch.mock.calls[0] ?? [];
      expect(input?.href).toBe('https://vpic.example.test/api/vehicles/getallmakes?format=XML');
      expect(init?.headers).toEqual({
        accept: 'application/xml, text/xml',
        'user-agent': 'vehicle-data-service/test',
      });
    });

    it('logs one debug line per completed request', async () => {
      const { client, logger } = setup(xmlResponse(TWO_MAKES));
      await client.fetchMakes();
      expect(logger.debug).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          event: 'nhtsa.request',
          operation: 'makes',
          status: 200,
          attempts: 1,
          bodyLength: TWO_MAKES.length,
          durationMs: expect.any(Number) as number,
        }),
        'NHTSA request completed',
      );
      expect(logger.warn).not.toHaveBeenCalled();
    });
  });

  describe('fetchVehicleTypes', () => {
    it('requests one make and returns its parsed vehicle types', async () => {
      const { client, fetch } = setup(xmlResponse(readFixture('vehicle-types.474.many.xml')));
      await expect(client.fetchVehicleTypes(474)).resolves.toEqual({
        items: [
          { typeId: 1, typeName: 'Motorcycle' },
          { typeId: 2, typeName: 'Passenger Car' },
          { typeId: 3, typeName: 'Truck' },
          { typeId: 7, typeName: 'Multipurpose Passenger Vehicle (MPV)' },
        ],
        rejected: [],
      });
      expect(fetch.mock.calls[0]?.[0].href).toBe(
        'https://vpic.example.test/api/vehicles/GetVehicleTypesForMakeId/474?format=xml',
      );
    });

    it('returns [] for a make without vehicle types', async () => {
      const { client } = setup(xmlResponse(readFixture('vehicle-types.99999999.empty.xml')));
      await expect(client.fetchVehicleTypes(99_999_999)).resolves.toEqual({
        items: [],
        rejected: [],
      });
    });

    it.each([0, -1, 1.5, Number.NaN])('rejects the make id %s before any request', (makeId) => {
      const { client, fetch } = setup();
      expect(() => client.vehicleTypesUrl(makeId)).toThrow(RangeError);
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  describe('retries', () => {
    it('retries a 503 with a jittered wait, logging a warning, then succeeds', async () => {
      const { client, fetch, sleep, logger } = setup(
        new Response('busy', { status: 503 }),
        xmlResponse(TWO_MAKES),
      );
      await expect(client.fetchMakes()).resolves.toMatchObject({ rejected: [] });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(sleep).toHaveBeenCalledExactlyOnceWith(250, undefined);
      expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          event: 'nhtsa.request.retry',
          operation: 'makes',
          attempt: 1,
          maxRetries: 3,
          delayMs: 250,
          err: expect.objectContaining({ code: 'HTTP_STATUS_ERROR', status: 503 }) as object,
        }),
        'NHTSA request failed, retrying',
      );
      expect(logger.debug).toHaveBeenCalledWith(
        expect.objectContaining({ attempts: 2 }),
        'NHTSA request completed',
      );
    });

    it('retries network failures', async () => {
      const { client, fetch } = setup(
        new TypeError('fetch failed'),
        xmlResponse(readFixture('vehicle-types.12858.single.xml')),
      );
      await expect(client.fetchVehicleTypes(12_858)).resolves.toEqual({
        items: [{ typeId: 6, typeName: 'Trailer' }],
        rejected: [],
      });
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('logs the classified network error on retry', async () => {
      const { client, logger } = setup(new TypeError('fetch failed'), xmlResponse(TWO_MAKES));
      await client.fetchMakes();
      expect(logger.warn.mock.calls[0]?.[0]).toMatchObject({
        err: { code: 'NETWORK_ERROR', kind: 'connection', retryable: true },
      });
    });

    it('waits as long as Retry-After asks on a 429', async () => {
      const { client, sleep } = setup(
        new Response('slow down', { status: 429, headers: { 'retry-after': '2' } }),
        xmlResponse(TWO_MAKES),
      );
      await client.fetchMakes();
      expect(sleep).toHaveBeenCalledExactlyOnceWith(2_250, undefined);
    });

    it('gives up after maxRetries and throws the last error', async () => {
      const { client, fetch } = setup(
        ...Array.from({ length: 4 }, () => new Response('down', { status: 502 })),
      );
      const error = await catchRejection(client.fetchVehicleTypes(440), HttpStatusError);
      expect(error.status).toBe(502);
      expect(fetch).toHaveBeenCalledTimes(4);
    });

    it('does not retry a 404', async () => {
      const { client, fetch } = setup(new Response('no such endpoint', { status: 404 }));
      await expect(client.fetchMakes()).rejects.toBeInstanceOf(HttpStatusError);
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('does not retry a body that is not XML', async () => {
      const { client, fetch } = setup(xmlResponse(''));
      await expect(client.fetchMakes()).rejects.toBeInstanceOf(XmlParseError);
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it("does not retry another make's vehicle types", async () => {
      const { client, fetch } = setup(xmlResponse(vehicleTypesXml('Make ID: 1', [])));
      await expect(client.fetchVehicleTypes(440)).rejects.toBeInstanceOf(TransformationError);
      expect(fetch).toHaveBeenCalledTimes(1);
    });
  });

  it('rejects with AbortedError, without a request, when the signal is aborted', async () => {
    const { client, fetch } = setup();
    await expect(client.fetchMakes({ signal: AbortSignal.abort() })).rejects.toBeInstanceOf(
      AbortedError,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('passes the caller signal to the backoff wait', async () => {
    const { client, sleep } = setup(new Response('', { status: 500 }), xmlResponse(TWO_MAKES));
    const { signal } = new AbortController();
    await client.fetchMakes({ signal });
    expect(sleep).toHaveBeenCalledWith(250, signal);
  });

  it('works without a logger, retries included', async () => {
    const client = new NhtsaClient(OPTIONS, {
      fetch: scriptedFetch(new Response('', { status: 500 }), xmlResponse(TWO_MAKES)),
      sleep: () => Promise.resolve(),
    });
    await expect(client.fetchMakes()).resolves.toMatchObject({ rejected: [] });
  });

  it('rejects a vehicle types path without the {makeId} placeholder', () => {
    expect(() => new NhtsaClient({ ...OPTIONS, vehicleTypesPath: '/types' })).toThrow(
      'vehicleTypesPath must contain the {makeId} placeholder',
    );
  });

  it('rejects an unparseable base URL at construction', () => {
    expect(() => new NhtsaClient({ ...OPTIONS, baseUrl: 'not a url' })).toThrow(TypeError);
  });

  it('is a NetworkError, not a crash, when every attempt fails to connect', async () => {
    const { client } = setup(...Array.from({ length: 4 }, () => new TypeError('fetch failed')));
    await expect(client.fetchMakes()).rejects.toBeInstanceOf(NetworkError);
  });
});

describe('createNhtsaClient', () => {
  it('builds the client from validated configuration', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
      NHTSA_BASE_URL: 'https://vpic.example.test/api/vehicles/',
    });
    const fetch = scriptedFetch(xmlResponse(TWO_MAKES));
    const client = createNhtsaClient(config, { service: 'svc', version: '1.2.3' }, { fetch });
    expect(client.vehicleTypesUrl(440).href).toBe(
      'https://vpic.example.test/api/vehicles/GetVehicleTypesForMakeId/440?format=xml',
    );
    await client.fetchMakes();
    expect(fetch.mock.calls[0]?.[1].headers).toMatchObject({ 'user-agent': 'svc/1.2.3' });
  });
});
