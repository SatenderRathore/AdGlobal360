export type { Make, ParseOutcome, RejectedRecord, UnifiedMake, VehicleType } from './models.js';
export {
  combineMakesWithVehicleTypes,
  distinctVehicleTypes,
  normalizeVehicleTypes,
} from './transform/combine.js';
export { parseMakesXml } from './transform/parse-makes.js';
export { parseVehicleTypesXml } from './transform/parse-vehicle-types.js';
export { parseXml } from './xml/xml-parser.js';
export {
  type SourceCallOptions,
  VEHICLE_SOURCE,
  type VehicleSourcePort,
} from './ports/vehicle-source.port.js';
