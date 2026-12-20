export const INGESTION_STATUSES = ['RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED'] as const;
/** RUNNING while in progress; PARTIAL = committed, but some makes kept their previous types. */
export type IngestionStatus = (typeof INGESTION_STATUSES)[number];

export const INGESTION_TRIGGERS = ['STARTUP', 'SCHEDULE', 'MANUAL', 'CLI'] as const;
export type IngestionTrigger = (typeof INGESTION_TRIGGERS)[number];

/** Per-make counts of a run, recorded when it finishes. */
export interface RunSummary {
  readonly makesTotal: number;
  readonly makesSucceeded: number;
  readonly makesFailed: number;
  /** Makes whose vehicle types couldn't be fetched (they keep their previous types). */
  readonly failedMakeIds: readonly number[];
}

/** One ingestion attempt, as recorded in `ingestion_runs`. */
export interface IngestionRun {
  readonly id: string;
  readonly status: IngestionStatus;
  readonly trigger: IngestionTrigger;
  readonly startedAt: Date;
  readonly heartbeatAt: Date;
  readonly finishedAt: Date | null;
  readonly makesTotal: number | null;
  readonly makesSucceeded: number | null;
  readonly makesFailed: number | null;
  readonly failedMakeIds: readonly number[];
  readonly errorMessage: string | null;
}
