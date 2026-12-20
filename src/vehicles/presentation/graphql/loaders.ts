import DataLoader from 'dataloader';
import type { VehicleType } from '../../domain/models.js';
import type { VehicleReadPort } from '../../domain/ports/vehicle-read.port.js';

/** Per-request batching loaders. A new set is created for every request (see the context factory). */
export interface GraphqlLoaders {
  readonly vehicleTypesByMakeId: DataLoader<number, readonly VehicleType[]>;
}

export function createLoaders(
  reader: Pick<VehicleReadPort, 'findVehicleTypesByMakeIds'>,
): GraphqlLoaders {
  return {
    vehicleTypesByMakeId: new DataLoader<number, readonly VehicleType[]>(
      async (makeIds) => {
        const byMake = await reader.findVehicleTypesByMakeIds(makeIds);
        return makeIds.map((makeId) => byMake.get(makeId) ?? []);
      },
      // A page holds at most GRAPHQL_MAX_PAGE_SIZE makes; the cache is per request anyway.
      { maxBatchSize: 1_000 },
    ),
  };
}
