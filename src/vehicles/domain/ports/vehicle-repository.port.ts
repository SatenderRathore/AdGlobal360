import type {
  IngestionRun,
  IngestionStatus,
  IngestionTrigger,
  RunSummary,
} from '../ingestion-run.js';
import type { Make, VehicleType } from '../models.js';

export interface VehicleSnapshot {
  readonly makes: readonly Make[];
  readonly vehicleTypesByMake: ReadonlyMap<number, readonly VehicleType[]>;
}

export interface SnapshotWriteStats {
  readonly makesInserted: number;
  readonly makesRenamed: number;
  readonly makesDeleted: number;
  readonly vehicleTypesWritten: number;
  readonly linksAdded: number;
  readonly linksRemoved: number;
}

export type StartRunResult =
  | { readonly acquired: true; readonly run: IngestionRun }
  | { readonly acquired: false; readonly activeRun: IngestionRun | null };

export interface CommitOutcome {
  readonly status: Extract<IngestionStatus, 'SUCCEEDED' | 'PARTIAL'>;
  readonly summary: RunSummary;
}

export interface VehicleRepositoryPort {
  abandonStaleRuns(staleAfterMs: number): Promise<readonly IngestionRun[]>;

  startRun(trigger: IngestionTrigger): Promise<StartRunResult>;

  heartbeat(runId: string): Promise<boolean>;

  commitSnapshot(
    runId: string,
    snapshot: VehicleSnapshot,
    outcome: CommitOutcome,
  ): Promise<SnapshotWriteStats>;

  failRun(runId: string, errorMessage: string, summary?: RunSummary): Promise<boolean>;

  countMakes(): Promise<number>;

  findLatestRun(statuses?: readonly IngestionStatus[]): Promise<IngestionRun | null>;
}

export const VEHICLE_REPOSITORY = Symbol('VehicleRepositoryPort');
