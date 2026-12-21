import type { Make, UnifiedMake, VehicleType } from '../models.js';

const byTypeId = (a: VehicleType, b: VehicleType) => a.typeId - b.typeId;

export function normalizeVehicleTypes(types: readonly VehicleType[]): VehicleType[] {
  const unique = new Map<number, VehicleType>();
  for (const type of types) {
    if (!unique.has(type.typeId)) unique.set(type.typeId, type);
  }
  return [...unique.values()].sort(byTypeId).map(({ typeId, typeName }) => ({ typeId, typeName }));
}

export function combineMakesWithVehicleTypes(
  makes: readonly Make[],
  vehicleTypesByMakeId: ReadonlyMap<number, readonly VehicleType[]>,
): UnifiedMake[] {
  const unique = new Map<number, Make>();
  for (const make of makes) {
    if (!unique.has(make.makeId)) unique.set(make.makeId, make);
  }
  return [...unique.values()]
    .sort((a, b) => a.makeId - b.makeId)
    .map(({ makeId, makeName }) => ({
      makeId,
      makeName,
      vehicleTypes: normalizeVehicleTypes(vehicleTypesByMakeId.get(makeId) ?? []),
    }));
}

export function distinctVehicleTypes(makes: readonly UnifiedMake[]): VehicleType[] {
  return normalizeVehicleTypes(makes.flatMap((make) => make.vehicleTypes));
}
