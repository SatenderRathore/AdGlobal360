import { http, HttpResponse, type HttpResponseResolver } from 'msw';
import { setupServer } from 'msw/node';
import { readFixture, vehicleTypeRecord, vehicleTypesXml } from './nhtsa-fixtures.js';

export const NHTSA_TEST_BASE_URL = 'https://vpic.nhtsa.test/api/vehicles';

const MAKES_URL = `${NHTSA_TEST_BASE_URL}/getallmakes`;
const VEHICLE_TYPES_URL = `${NHTSA_TEST_BASE_URL}/GetVehicleTypesForMakeId/:makeId`;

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

export function generatedVehicleTypes(makeId: number): VehicleTypeRow[] {
  const ids = [...(makeId % 2 === 0 ? [2] : []), ...(makeId % 3 === 0 ? [3] : [])];
  return ids.map((typeId) => ({ typeId, typeName: VEHICLE_TYPE_NAMES[typeId] as string }));
}

export function vehicleTypesResponse(makeId: number, types: readonly VehicleTypeRow[]): string {
  return vehicleTypesXml(
    `Make ID: ${makeId}`,
    types.map((t) => vehicleTypeRecord(t.typeId, t.typeName)),
  );
}

export function defaultVehicleTypesXml(makeId: number): string {
  const captured = CAPTURED_VEHICLE_TYPES[makeId];
  return captured === undefined
    ? vehicleTypesResponse(makeId, generatedVehicleTypes(makeId))
    : readFixture(captured);
}

export const FULL_MAKES_XML = readFixture('makes.full.xml.gz');

const xml = (body: string, status = 200) =>
  new HttpResponse(body, { status, headers: { 'content-type': 'text/xml; charset=utf-8' } });

export const upstreamError = (status: number) => xml('<Error>Service unavailable</Error>', status);

function makeIdOf(params: Record<string, string | readonly string[] | undefined>): number {
  return Number(params['makeId']);
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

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

  const vehicleTypes = (
    makeId: number,
    resolver: HttpResponseResolver,
    options?: { once?: boolean },
  ) =>
    http.get(
      VEHICLE_TYPES_URL.replace(':makeId', String(makeId)),
      async (info) => {
        const response = await resolver(info);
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
