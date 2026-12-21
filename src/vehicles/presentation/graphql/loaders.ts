import DataLoader from 'dataloader';
import type { VehicleType } from '../../domain/models.js';
import type { VehicleReadPort } from '../../domain/ports/vehicle-read.port.js';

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
      { maxBatchSize: 1_000 },
    ),
  };
}
