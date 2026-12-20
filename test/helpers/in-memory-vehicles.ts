import type {
  IngestionRun,
  MakePageQuery,
  MakePageSlice,
  VehicleReadPort,
  VehicleType,
} from '../../src/vehicles/domain/index.js';

export const CAR: VehicleType = { typeId: 2, typeName: 'Passenger Car' };
export const TRUCK: VehicleType = { typeId: 3, typeName: 'Truck' };
export const TRAILER: VehicleType = { typeId: 5, typeName: 'Trailer' };

/** An in-memory `VehicleReadPort` with the semantics the SQL implements, plus call counters. */
export class InMemoryVehicleRead implements VehicleReadPort {
  readonly calls = { listMakes: 0, findMake: 0, listVehicleTypes: 0, findVehicleTypesByMakeIds: 0 };
  readonly batches: Array<readonly number[]> = [];

  constructor(
    private readonly makes: ReadonlyArray<{ makeId: number; makeName: string }>,
    private readonly types: ReadonlyMap<number, readonly VehicleType[]>,
  ) {}

  listMakes(query: MakePageQuery): Promise<MakePageSlice> {
    this.calls.listMakes++;
    const needle = query.nameContains?.toLowerCase();
    const matching = this.makes
      .filter((m) => needle === undefined || m.makeName.toLowerCase().includes(needle))
      .filter(
        (m) =>
          query.vehicleTypeId === undefined ||
          (this.types.get(m.makeId) ?? []).some((t) => t.typeId === query.vehicleTypeId),
      )
      .sort((a, b) => a.makeId - b.makeId);
    const afterCursor = matching.filter((m) => m.makeId > (query.afterMakeId ?? 0));
    return Promise.resolve({
      makes: afterCursor.slice(0, query.first),
      hasNextPage: afterCursor.length > query.first,
      totalCount: matching.length,
    });
  }

  findMake(makeId: number) {
    this.calls.findMake++;
    return Promise.resolve(this.makes.find((m) => m.makeId === makeId) ?? null);
  }

  listVehicleTypes() {
    this.calls.listVehicleTypes++;
    return Promise.resolve([CAR, TRUCK, TRAILER]);
  }

  findVehicleTypesByMakeIds(makeIds: readonly number[]) {
    this.calls.findVehicleTypesByMakeIds++;
    this.batches.push(makeIds);
    const result = new Map<number, readonly VehicleType[]>();
    for (const id of makeIds) {
      const found = this.types.get(id);
      if (found !== undefined && found.length > 0) {
        result.set(
          id,
          [...found].sort((a, b) => a.typeId - b.typeId),
        );
      }
    }
    return Promise.resolve(result);
  }
}

export const runRow = (overrides: Partial<IngestionRun> = {}): IngestionRun => ({
  id: '11111111-1111-4111-8111-111111111111',
  status: 'SUCCEEDED',
  trigger: 'CLI',
  startedAt: new Date('2026-12-18T03:00:00.000Z'),
  heartbeatAt: new Date('2026-12-18T03:19:00.000Z'),
  finishedAt: new Date('2026-12-18T03:19:30.000Z'),
  makesTotal: 3,
  makesSucceeded: 3,
  makesFailed: 0,
  failedMakeIds: [],
  errorMessage: null,
  ...overrides,
});
