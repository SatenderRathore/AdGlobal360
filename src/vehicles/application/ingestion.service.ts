import type { OnApplicationShutdown } from '@nestjs/common';
import { AbortedError, AppError } from '../../common/errors/index.js';
import { err, ok, type Result } from '../../common/result.js';
import type { AppConfigService } from '../../config/index.js';
import type { IngestionRun, IngestionTrigger, RunSummary } from '../domain/ingestion-run.js';
import type { Make, VehicleType } from '../domain/models.js';
import type {
  SnapshotWriteStats,
  VehicleRepositoryPort,
} from '../domain/ports/vehicle-repository.port.js';
import type { VehicleSourcePort } from '../domain/ports/vehicle-source.port.js';
import { normalizeVehicleTypes } from '../domain/transform/combine.js';
import { mapWithConcurrency } from './concurrency.js';

/** A run whose heartbeat is older than this is presumed dead and its lock is released. */
export const STALE_RUN_AFTER_MS = 2 * 60_000;
export const HEARTBEAT_INTERVAL_MS = 30_000;
export const PROGRESS_LOG_EVERY = 1_000;
/** A makes list shorter than this fraction of the stored one is treated as a truncated response. */
export const MIN_MAKES_RATIO = 0.5;

/** The pino methods the service uses; nestjs-pino's `PinoLogger` fits. */
export interface IngestionLogger {
  info(details: Record<string, unknown>, message: string): void;
  warn(details: Record<string, unknown>, message: string): void;
  error(details: Record<string, unknown>, message: string): void;
}

export interface IngestionTimings {
  readonly staleRunAfterMs: number;
  readonly heartbeatIntervalMs: number;
}

const DEFAULT_TIMINGS: IngestionTimings = {
  staleRunAfterMs: STALE_RUN_AFTER_MS,
  heartbeatIntervalMs: HEARTBEAT_INTERVAL_MS,
};

/** How a run that acquired the lock ended. */
export interface FinishedRun {
  readonly kind: 'finished';
  readonly runId: string;
  readonly status: 'SUCCEEDED' | 'PARTIAL' | 'FAILED';
  readonly summary?: RunSummary;
  /** Present when data was committed. */
  readonly stats?: SnapshotWriteStats;
  /** Present when `status` is FAILED. Safe to store and show: never a raw internal error. */
  readonly errorMessage?: string;
}

/** Another run holds the lock, so nothing was done. */
export interface SkippedRun {
  readonly kind: 'skipped';
  readonly activeRun: IngestionRun | null;
}

export type IngestionResult = FinishedRun | SkippedRun;

export interface RunOptions {
  /** Cancels the run (shutdown, Ctrl-C). The run finishes as FAILED and commits nothing. */
  readonly signal?: AbortSignal;
  /** Called once the lock is taken and the run is RUNNING, before any work starts. */
  readonly onStarted?: (run: IngestionRun) => void;
}

/** Why a run is being stopped from the inside. */
type StopReason = 'breaker' | 'lock_lost';

class RunFailure extends Error {
  constructor(
    message: string,
    readonly summary?: RunSummary,
  ) {
    super(message);
  }
}

/**
 * Orchestrates one ingestion run (ROADMAP §4): take the lock, fetch the makes, fan out one
 * vehicle-types call per make, apply the failure policy, and commit the snapshot atomically.
 *
 * The previous snapshot is only ever replaced by a commit, so any failure along the way
 * (upstream down, too many failed makes, shutdown, a lost lock) leaves the served data untouched.
 */
export class IngestionService implements OnApplicationShutdown {
  private active: Promise<IngestionResult> | undefined;
  private readonly shutdown = new AbortController();

  constructor(
    private readonly source: VehicleSourcePort,
    private readonly repository: VehicleRepositoryPort,
    private readonly config: Pick<AppConfigService, 'ingestion'>,
    private readonly logger: IngestionLogger,
    private readonly timings: IngestionTimings = DEFAULT_TIMINGS,
  ) {}

  /**
   * Runs one ingestion, unless one is already running (here or in another replica).
   * Rejects only when the lock itself can't be taken (the database is unreachable);
   * after that, every outcome, failures included, is a resolved `FinishedRun`.
   */
  run(trigger: IngestionTrigger, options: RunOptions = {}): Promise<IngestionResult> {
    if (this.active !== undefined) {
      this.logger.info({ event: 'ingestion.skipped', trigger }, 'Ingestion already running here');
      return Promise.resolve({ kind: 'skipped', activeRun: null });
    }
    const promise = this.execute(trigger, options).finally(() => {
      this.active = undefined;
    });
    this.active = promise;
    return promise;
  }

  get isRunning(): boolean {
    return this.active !== undefined;
  }

  /** Stops the active run and waits until it has recorded its outcome. */
  async onApplicationShutdown(): Promise<void> {
    this.shutdown.abort(new Error('application shutting down'));
    await this.active?.catch(() => undefined);
  }

  private async execute(trigger: IngestionTrigger, options: RunOptions): Promise<IngestionResult> {
    const callerSignal = options.signal;
    const abandoned = await this.repository.abandonStaleRuns(this.timings.staleRunAfterMs);
    for (const run of abandoned) {
      this.logger.warn(
        { event: 'ingestion.abandoned_run_released', runId: run.id, heartbeatAt: run.heartbeatAt },
        'Released the lock of a run that stopped heartbeating',
      );
    }

    const started = await this.repository.startRun(trigger);
    if (!started.acquired) {
      this.logger.info(
        { event: 'ingestion.skipped', trigger, activeRunId: started.activeRun?.id ?? null },
        'Ingestion already running elsewhere',
      );
      return { kind: 'skipped', activeRun: started.activeRun };
    }

    const runId = started.run.id;
    const startedAt = performance.now();
    this.logger.info({ event: 'ingestion.started', runId, trigger }, 'Ingestion started');
    options.onStarted?.(started.run);

    const stop = new AbortController();
    let stopReason: StopReason | undefined;
    const stopRun = (reason: StopReason): void => {
      stopReason ??= reason;
      stop.abort();
    };
    const external = [this.shutdown.signal, callerSignal].filter((s) => s !== undefined);
    const signal = AbortSignal.any([stop.signal, ...external]);

    const heartbeat = setInterval(() => {
      this.repository.heartbeat(runId).then(
        (held) => {
          if (held) return;
          this.logger.error({ event: 'ingestion.lock_lost', runId }, 'Lost the ingestion lock');
          stopRun('lock_lost');
        },
        (error: unknown) =>
          this.logger.warn(
            { event: 'ingestion.heartbeat_failed', runId, err: toLog(error) },
            'Heartbeat failed',
          ),
      );
    }, this.timings.heartbeatIntervalMs);
    heartbeat.unref();

    try {
      const result = await this.pipeline(runId, signal, () => stopReason, stopRun);
      this.logger.info(
        {
          event: 'ingestion.finished',
          runId,
          status: result.status,
          durationMs: Math.round(performance.now() - startedAt),
          ...result.summary,
          ...result.stats,
        },
        'Ingestion finished',
      );
      return result;
    } catch (error) {
      const failure = await this.recordFailure(runId, error);
      this.logger.error(
        {
          event: 'ingestion.failed',
          runId,
          durationMs: Math.round(performance.now() - startedAt),
          reason: failure.errorMessage,
          err: toLog(error),
        },
        'Ingestion failed, the previous snapshot is unchanged',
      );
      return failure;
    } finally {
      clearInterval(heartbeat);
    }
  }

  private async pipeline(
    runId: string,
    signal: AbortSignal,
    stopReason: () => StopReason | undefined,
    stopRun: (reason: StopReason) => void,
  ): Promise<FinishedRun> {
    const { concurrency, breakerThreshold, maxFailureRatio, makesLimit } = this.config.ingestion;

    const fetched = await this.source.fetchMakes({ signal });
    this.logRejected('makes', fetched.rejected.length);
    await this.guardAgainstShrink(fetched.items.length);

    const makes = selectMakes(fetched.items, makesLimit);
    const makeIds = makes.map((make) => make.makeId);
    this.logger.info(
      {
        event: 'ingestion.makes_fetched',
        runId,
        makes: makes.length,
        available: fetched.items.length,
      },
      'Fetched the makes list',
    );

    let consecutiveFailures = 0;
    let completed = 0;
    const results = await mapWithConcurrency(
      makeIds,
      concurrency,
      async (makeId): Promise<Result<readonly VehicleType[], AppError>> => {
        const result = await this.fetchTypesFor(makeId, signal);
        if (result.ok) {
          consecutiveFailures = 0;
        } else if (signal.aborted) {
          // Cancelled mid-flight: not the make's fault, so it must not feed the breaker.
        } else if (++consecutiveFailures >= breakerThreshold) {
          stopRun('breaker');
        }
        if (++completed % PROGRESS_LOG_EVERY === 0) {
          this.logger.info(
            { event: 'ingestion.progress', runId, completed, total: makeIds.length },
            'Ingestion progress',
          );
        }
        return result;
      },
      { signal },
    ).catch((): never => {
      // The pool only rejects once the signal aborted (`fn` never throws).
      throw stoppedFailure(stopReason(), breakerThreshold);
    });
    // It resolves normally when every make had already started at the abort.
    if (signal.aborted) throw stoppedFailure(stopReason(), breakerThreshold);

    const vehicleTypesByMake = new Map<number, readonly VehicleType[]>();
    const failedMakeIds: number[] = [];
    results.forEach((result, index) => {
      const makeId = makeIds[index] as number;
      if (result.ok) vehicleTypesByMake.set(makeId, normalizeVehicleTypes(result.value));
      else failedMakeIds.push(makeId);
    });
    const summary: RunSummary = {
      makesTotal: makeIds.length,
      makesSucceeded: vehicleTypesByMake.size,
      makesFailed: failedMakeIds.length,
      failedMakeIds,
    };

    const failureRatio = summary.makesFailed / summary.makesTotal;
    if (failureRatio > maxFailureRatio) {
      throw new RunFailure(
        `${summary.makesFailed} of ${summary.makesTotal} makes failed ` +
          `(${(failureRatio * 100).toFixed(1)}%), above the ${(maxFailureRatio * 100).toFixed(1)}% limit`,
        summary,
      );
    }

    const status = summary.makesFailed === 0 ? 'SUCCEEDED' : 'PARTIAL';
    const stats = await this.repository.commitSnapshot(
      runId,
      { makes, vehicleTypesByMake },
      { status, summary },
    );
    return { kind: 'finished', runId, status, summary, stats };
  }

  /** Never rejects: a failed make is a value, so one bad call can't sink the batch. */
  private async fetchTypesFor(
    makeId: number,
    signal: AbortSignal,
  ): Promise<Result<readonly VehicleType[], AppError>> {
    try {
      const outcome = await this.source.fetchVehicleTypes(makeId, { signal });
      return ok(outcome.items);
    } catch (error) {
      const failure = error instanceof AppError ? error : new UnexpectedFailure(error);
      if (!signal.aborted) {
        this.logger.warn(
          { event: 'ingestion.make_failed', makeId, err: failure.toLog() },
          'Could not fetch the vehicle types of a make; it keeps its previous types',
        );
      }
      return err(failure);
    }
  }

  /** An empty or sharply shrunken list is more likely a broken response than real data. */
  private async guardAgainstShrink(fetchedCount: number): Promise<void> {
    if (fetchedCount === 0) throw new RunFailure('The makes list from the source is empty');
    const stored = await this.repository.countMakes();
    if (fetchedCount < stored * MIN_MAKES_RATIO) {
      throw new RunFailure(
        `The makes list shrank from ${stored} to ${fetchedCount}; refusing to replace the snapshot`,
      );
    }
  }

  private async recordFailure(runId: string, error: unknown): Promise<FinishedRun> {
    const message = describeFailure(error);
    const summary = error instanceof RunFailure ? error.summary : undefined;
    try {
      // `false`: the run was no longer RUNNING (its lock was lost), so there is nothing to record.
      await this.repository.failRun(runId, message, summary);
    } catch (recordError) {
      this.logger.error(
        { event: 'ingestion.fail_record_failed', runId, err: toLog(recordError) },
        'Could not record the failed run; it will be released as abandoned',
      );
    }
    return {
      kind: 'finished',
      runId,
      status: 'FAILED',
      errorMessage: message,
      ...(summary === undefined ? {} : { summary }),
    };
  }

  private logRejected(source: string, count: number): void {
    if (count === 0) return;
    this.logger.warn(
      { event: 'ingestion.records_rejected', source, count },
      'Some source records were invalid and skipped',
    );
  }
}

class UnexpectedFailure extends AppError {
  readonly code = 'UNEXPECTED';
  readonly retryable = false;
  constructor(cause: unknown) {
    super('Unexpected error while fetching vehicle types', {}, { cause });
  }
}

/** The first `limit` makes by id (`0` = all): a dev shortcut for fast local cycles. */
function selectMakes(makes: readonly Make[], limit: number): Make[] {
  const sorted = [...makes].sort((a, b) => a.makeId - b.makeId);
  return limit > 0 ? sorted.slice(0, limit) : sorted;
}

/**
 * The text stored on the run and later shown by the API. Only errors raised on purpose
 * (`AppError`, `RunFailure`) are described; anything else is reduced to a fixed phrase so
 * driver and stack-trace details never reach the database or the clients.
 */
function describeFailure(error: unknown): string {
  if (error instanceof RunFailure) return error.message;
  if (error instanceof AbortedError) return 'Ingestion was cancelled';
  if (error instanceof AppError) return error.message;
  return 'Unexpected error during ingestion';
}

/** The failure for a run stopped from the inside (breaker, lost lock) or by the caller. */
function stoppedFailure(reason: StopReason | undefined, breakerThreshold: number): RunFailure {
  if (reason === 'breaker') {
    return new RunFailure(
      `Stopped after ${breakerThreshold} consecutive vehicle-type failures: the source looks down`,
    );
  }
  if (reason === 'lock_lost') return new RunFailure('The ingestion lock was lost');
  return new RunFailure('Ingestion was cancelled');
}

function toLog(error: unknown): unknown {
  return error instanceof AppError ? error.toLog() : error;
}
