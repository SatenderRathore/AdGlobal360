import type {
  IngestionRun,
  IngestionStatus,
  IngestionTrigger,
  RunSummary,
} from '../ingestion-run.js';
import type { Make, VehicleType } from '../models.js';

/** What one successful ingestion run writes. */
export interface VehicleSnapshot {
  /** The complete current makes list. Stored makes missing from it are deleted. */
  readonly makes: readonly Make[];
  /**
   * Vehicle types of every make whose types were fetched successfully. A make that is absent
   * keeps the types already stored (an unknown answer never erases data, ROADMAP D8); an empty
   * array means the make has no types now.
   */
  readonly vehicleTypesByMake: ReadonlyMap<number, readonly VehicleType[]>;
}

/** What a snapshot commit changed. A re-run with unchanged upstream data reports all zeros. */
export interface SnapshotWriteStats {
  readonly makesInserted: number;
  readonly makesRenamed: number;
  readonly makesDeleted: number;
  /** Vehicle types inserted or renamed. */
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

/**
 * Persistence for the vehicle snapshot and the ingestion runs that produce it. Implemented by
 * `PrismaVehicleRepository`. Every method rejects with `PersistenceError` on database failures.
 */
export interface VehicleRepositoryPort {
  /**
   * Marks RUNNING runs without a heartbeat for `staleAfterMs` as FAILED (their process died),
   * which releases the lock. Returns the runs it released. Ages are measured with the
   * database clock, so replicas with skewed clocks still agree on what is stale.
   */
  abandonStaleRuns(staleAfterMs: number): Promise<readonly IngestionRun[]>;

  /** Takes the ingestion lock by inserting a RUNNING run, unless another run holds it. */
  startRun(trigger: IngestionTrigger): Promise<StartRunResult>;

  /** Refreshes the run's heartbeat. `false`: the run is no longer RUNNING (the lock was lost). */
  heartbeat(runId: string): Promise<boolean>;

  /**
   * Writes the snapshot and finishes the run in **one** transaction, so readers see either the
   * old snapshot or the new one, and a recorded success always has its data. Rolls back and
   * rejects with `IngestionLockLostError` if the run is no longer RUNNING.
   */
  commitSnapshot(
    runId: string,
    snapshot: VehicleSnapshot,
    outcome: CommitOutcome,
  ): Promise<SnapshotWriteStats>;

  /** Finishes the run as FAILED without touching vehicle data. `false`: it wasn't RUNNING. */
  failRun(runId: string, errorMessage: string, summary?: RunSummary): Promise<boolean>;

  countMakes(): Promise<number>;

  /** The most recently started run, optionally only among the given statuses. */
  findLatestRun(statuses?: readonly IngestionStatus[]): Promise<IngestionRun | null>;
}

/** Dependency-injection token for `VehicleRepositoryPort`. */
export const VEHICLE_REPOSITORY = Symbol('VehicleRepositoryPort');
