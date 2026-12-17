import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const FIXTURES_DIR = new URL('../fixtures/nhtsa/', import.meta.url);

/** Reads a captured NHTSA response (see scripts/capture-fixtures.sh); `.gz` files are inflated. */
export function readFixture(name: string): string {
  const buffer = readFileSync(new URL(name, FIXTURES_DIR));
  return (name.endsWith('.gz') ? gunzipSync(buffer) : buffer).toString('utf8');
}

/** The `<Count>` header of a document, read independently of the parser under test. */
export function declaredCount(xml: string): number {
  const match = /<Count>(\d+)<\/Count>/.exec(xml);
  if (match?.[1] === undefined) throw new Error('fixture has no <Count> header');
  return Number(match[1]);
}

const OPEN =
  '<Response xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">';

function envelope(records: readonly string[], count: number, extra = ''): string {
  const results = records.length === 0 ? '<Results />' : `<Results>${records.join('')}</Results>`;
  return `${OPEN}<Count>${count}</Count><Message>Response returned successfully</Message>${extra}${results}</Response>`;
}

/** Builds a `getallmakes` response in vPIC's exact format. */
export function makesXml(records: readonly string[], count = records.length): string {
  return envelope(records, count);
}

export const makeRecord = (id: string | number, name: string): string =>
  `<AllVehicleMakes><Make_ID>${id}</Make_ID><Make_Name>${name}</Make_Name></AllVehicleMakes>`;

/** Builds a `GetVehicleTypesForMakeId` response; `searchCriteria: null` omits the element. */
export function vehicleTypesXml(
  searchCriteria: string | null,
  records: readonly string[],
  count = records.length,
): string {
  const criteria =
    searchCriteria === null ? '' : `<SearchCriteria>${searchCriteria}</SearchCriteria>`;
  return envelope(records, count, criteria);
}

export const vehicleTypeRecord = (id: string | number, name: string): string =>
  `<VehicleTypesForMakeIds><VehicleTypeId>${id}</VehicleTypeId><VehicleTypeName>${name}</VehicleTypeName></VehicleTypesForMakeIds>`;
