import type { Make, VehicleType } from '../models.js';

/** One page request against the makes table. Keyset pagination: `afterMakeId` is exclusive. */
export interface MakePageQuery {
  /** Page size, already validated. The adapter reads one extra row to compute `hasNextPage`. */
  readonly first: number;
  readonly afterMakeId?: number;
  /** Case-insensitive substring of the make name (raw text: the adapter escapes wildcards). */
  readonly nameContains?: string;
  /** Only makes linked to this vehicle type. */
  readonly vehicleTypeId?: number;
}

export interface MakePageSlice {
  /** At most `first` makes, ordered by `makeId`. */
  readonly makes: readonly Make[];
  readonly hasNextPage: boolean;
  /** Makes matching the filter, ignoring the cursor and the page size. */
  readonly totalCount: number;
}

/**
 * The read side of the vehicle snapshot, kept apart from `VehicleRepositoryPort` (the write side
 * and the ingestion lock): the API needs queries only, and ingestion needs none of these.
 * Every method rejects with `PersistenceError` on database failures.
 */
export interface VehicleReadPort {
  listMakes(query: MakePageQuery): Promise<MakePageSlice>;

  findMake(makeId: number): Promise<Make | null>;

  /** All vehicle types that exist, ordered by `typeId`. */
  listVehicleTypes(): Promise<readonly VehicleType[]>;

  /**
   * The vehicle types of many makes in **one** query (the DataLoader's batch function).
   * Makes without types are absent from the map. Types are ordered by `typeId`.
   */
  findVehicleTypesByMakeIds(
    makeIds: readonly number[],
  ): Promise<ReadonlyMap<number, readonly VehicleType[]>>;
}

/** Dependency-injection token for `VehicleReadPort`. */
export const VEHICLE_READ = Symbol('VehicleReadPort');
