import { http, HttpResponse, type HttpResponseResolver } from 'msw';
import { setupServer } from 'msw/node';
import { readFixture, vehicleTypeRecord, vehicleTypesXml } from './nhtsa-fixtures.js';

/**
 * Where the app under test looks for NHTSA. `.test` is reserved (RFC 2606) and never resolves,
 * so a request that slipped past MSW could not reach the real API either.
 */
export const NHTSA_TEST_BASE_URL = 'https://vpic.nhtsa.test/api/vehicles';

const MAKES_URL = `${NHTSA_TEST_BASE_URL}/getallmakes`;
const VEHICLE_TYPES_URL = `${NHTSA_TEST_BASE_URL}/GetVehicleTypesForMakeId/:makeId`;

/** Makes with a captured vehicle-types response (scripts/capture-fixtures.sh). */
const CAPTURED_VEHICLE_TYPES: Readonly<Record<number, string>> = {
  440: 'vehicle-types.440.many.xml',
  474: 'vehicle-types.474.many.xml',
  12858: 'vehicle-types.12858.single.xml',
};

export const VEHICLE_TYPE_NAMES: Readonly<Record<number, string>> = {
  1: 'Motorcycle',
  2: 'Passenger Car',
  3: 'Truck',
  5: 'Bus',
  6: 'Trailer',
  7: 'Multipurpose Passenger Vehicle (MPV)',
};

export interface VehicleTypeRow {
  readonly typeId: number;
  readonly typeName: string;
}

/**
 * The vehicle types the fake reports for a make without a captured response: a deterministic
 * mix (none, one or two types), so the snapshot has makes of every shape.
 */
export function generatedVehicleTypes(makeId: number): VehicleTypeRow[] {
  const ids = [...(makeId % 2 === 0 ? [2] : []), ...(makeId % 3 === 0 ? [3] : [])];
  return ids.map((typeId) => ({ typeId, typeName: VEHICLE_TYPE_NAMES[typeId] as string }));
}

/** A `GetVehicleTypesForMakeId` response for `makeId`, echoing it in SearchCriteria as vPIC does. */
export function vehicleTypesResponse(makeId: number, types: readonly VehicleTypeRow[]): string {
  return vehicleTypesXml(
    `Make ID: ${makeId}`,
    types.map((t) => vehicleTypeRecord(t.typeId, t.typeName)),
  );
}

/** What the fake answers by default: the capture when there is one, else a generated response. */
export function defaultVehicleTypesXml(makeId: number): string {
  const captured = CAPTURED_VEHICLE_TYPES[makeId];
  return captured === undefined
    ? vehicleTypesResponse(makeId, generatedVehicleTypes(makeId))
    : readFixture(captured);
}

/** The real `getallmakes` capture: 12,486 makes. */
export const FULL_MAKES_XML = readFixture('makes.full.xml.gz');

const xml = (body: string, status = 200) =>
  new HttpResponse(body, { status, headers: { 'content-type': 'text/xml; charset=utf-8' } });

/** A vPIC-like error response. */
export const upstreamError = (status: number) => xml('<Error>Service unavailable</Error>', status);

function makeIdOf(params: Record<string, string | readonly string[] | undefined>): number {
  return Number(params['makeId']);
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * NHTSA vPIC, faked at the network level with MSW: the app's real `NhtsaClient` (fetch, timeout,
 * retries, parsing) runs unchanged and only the remote end is replaced. Override behaviour per
 * test with `server.use(...)`; `afterEach` should call `resetHandlers()`.
 *
 * Local traffic (supertest → the app, Testcontainers → Docker) passes through. Any other
 * unhandled request is an error, so a test can never reach the real API by accident.
 */
export function createNhtsaMock() {
  const requests: string[] = [];
  const server = setupServer(
    http.get(MAKES_URL, ({ request }) => {
      requests.push(new URL(request.url).pathname);
      return xml(FULL_MAKES_XML);
    }),
    http.get(VEHICLE_TYPES_URL, ({ request, params }) => {
      requests.push(new URL(request.url).pathname);
      return xml(defaultVehicleTypesXml(makeIdOf(params)));
    }),
  );

  /** A handler for the makes list; it records the request like the defaults do. */
  const makes = (resolver: HttpResponseResolver, options?: { once?: boolean }) =>
    http.get(
      MAKES_URL,
      async (info) => {
        const response = await resolver(info);
        if (response !== undefined) requests.push(new URL(info.request.url).pathname);
        return response;
      },
      options,
    );

  /**
   * A handler for one make's vehicle types. It matches that make's path only, so a `once`
   * handler is spent on that make. Returning `undefined` falls through to the default response.
   */
  const vehicleTypes = (
    makeId: number,
    resolver: HttpResponseResolver,
    options?: { once?: boolean },
  ) =>
    http.get(
      VEHICLE_TYPES_URL.replace(':makeId', String(makeId)),
      async (info) => {
        const response = await resolver(info);
        // The default handler records the request when this one falls through.
        if (response !== undefined) requests.push(new URL(info.request.url).pathname);
        return response;
      },
      options,
    );

  return {
    server,
    requests,
    makes,
    vehicleTypes,
    listen() {
      server.listen({
        onUnhandledFrame({ frame, defaults }) {
          const data = frame.data as { request?: Request } | undefined;
          if (data?.request !== undefined && LOCAL_HOSTS.has(new URL(data.request.url).hostname)) {
            return;
          }
          defaults.error();
        },
      });
    },
    reset() {
      server.resetHandlers();
      requests.length = 0;
    },
    close() {
      server.close();
    },
  };
}

export type NhtsaMock = ReturnType<typeof createNhtsaMock>;

export { xml as xmlResponse };
