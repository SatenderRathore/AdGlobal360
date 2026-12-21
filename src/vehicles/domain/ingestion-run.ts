export const INGESTION_STATUSES = ['RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED'] as const;
export type IngestionStatus = (typeof INGESTION_STATUSES)[number];

export const INGESTION_TRIGGERS = ['STARTUP', 'SCHEDULE', 'MANUAL', 'CLI'] as const;
export type IngestionTrigger = (typeof INGESTION_TRIGGERS)[number];

export interface RunSummary {
  readonly makesTotal: number;
  readonly makesSucceeded: number;
  readonly makesFailed: number;
  readonly failedMakeIds: readonly number[];
}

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
