import type { Make, UnifiedMake, VehicleType } from '../models.js';

const byTypeId = (a: VehicleType, b: VehicleType) => a.typeId - b.typeId;

/** De-duplicates vehicle types by `typeId` (first wins) and sorts them by `typeId`. */
export function normalizeVehicleTypes(types: readonly VehicleType[]): VehicleType[] {
  const unique = new Map<number, VehicleType>();
  for (const type of types) {
    if (!unique.has(type.typeId)) unique.set(type.typeId, type);
  }
  // Fresh objects with exactly these keys, in this order: the output must match the gist shape.
  return [...unique.values()].sort(byTypeId).map(({ typeId, typeName }) => ({ typeId, typeName }));
}

/**
 * Step 3 of the transformation: combines the makes list and the per-make vehicle types into the
 * single unified JSON structure `[{ makeId, makeName, vehicleTypes: [{ typeId, typeName }] }]`.
 *
 * Deterministic: makes are de-duplicated by `makeId` (first wins) and sorted by `makeId`;
 * vehicle types are normalized. A make with no entry in the map gets `vehicleTypes: []`.
 */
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

/**
 * Distinct vehicle types across the unified structure (input for the `vehicle_types` table),
 * sorted by `typeId`. If two makes disagree on a type's name, the first make (lowest `makeId`) wins.
 */
export function distinctVehicleTypes(makes: readonly UnifiedMake[]): VehicleType[] {
  return normalizeVehicleTypes(makes.flatMap((make) => make.vehicleTypes));
}
