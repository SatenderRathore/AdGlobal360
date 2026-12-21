import type { Make, VehicleType } from '../models.js';

export interface MakePageQuery {
  readonly first: number;
  readonly afterMakeId?: number;
  readonly nameContains?: string;
  readonly vehicleTypeId?: number;
}

export interface MakePageSlice {
  readonly makes: readonly Make[];
  readonly hasNextPage: boolean;
  readonly totalCount: number;
}

export interface VehicleReadPort {
  listMakes(query: MakePageQuery): Promise<MakePageSlice>;

  findMake(makeId: number): Promise<Make | null>;

  listVehicleTypes(): Promise<readonly VehicleType[]>;

  findVehicleTypesByMakeIds(
    makeIds: readonly number[],
  ): Promise<ReadonlyMap<number, readonly VehicleType[]>>;
}

export const VEHICLE_READ = Symbol('VehicleReadPort');
