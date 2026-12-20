export {
  INGESTION_STATUSES,
  INGESTION_TRIGGERS,
  type IngestionRun,
  type IngestionStatus,
  type IngestionTrigger,
  type RunSummary,
} from './ingestion-run.js';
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
export {
  type CommitOutcome,
  type SnapshotWriteStats,
  type StartRunResult,
  type VehicleSnapshot,
  VEHICLE_REPOSITORY,
  type VehicleRepositoryPort,
} from './ports/vehicle-repository.port.js';
export {
  type MakePageQuery,
  type MakePageSlice,
  VEHICLE_READ,
  type VehicleReadPort,
} from './ports/vehicle-read.port.js';
