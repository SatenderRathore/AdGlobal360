import {
  AbortedError,
  NetworkError,
  PersistenceError,
} from '../../../../src/common/errors/index.js';
import {
  HEARTBEAT_INTERVAL_MS,
  IngestionService,
  type IngestionLogger,
  STALE_RUN_AFTER_MS,
} from '../../../../src/vehicles/application/ingestion.service.js';
import type { IngestionRun } from '../../../../src/vehicles/domain/ingestion-run.js';
import type { VehicleRepositoryPort } from '../../../../src/vehicles/domain/ports/vehicle-repository.port.js';
import type { VehicleSourcePort } from '../../../../src/vehicles/domain/ports/vehicle-source.port.js';
import { IngestionLockLostError } from '../../../../src/common/errors/index.js';

const run = (overrides: Partial<IngestionRun> = {}): IngestionRun => ({
  id: 'run-1',
  status: 'RUNNING',
  trigger: 'CLI',
  startedAt: new Date(0),
  heartbeatAt: new Date(0),
  finishedAt: null,
  makesTotal: null,
  makesSucceeded: null,
  makesFailed: null,
  failedMakeIds: [],
  errorMessage: null,
  ...overrides,
});

const STATS = {
  makesInserted: 1,
  makesRenamed: 0,
  makesDeleted: 0,
  vehicleTypesWritten: 1,
  linksAdded: 1,
  linksRemoved: 0,
};

const CAR = { typeId: 2, typeName: 'Passenger Car' };
const TRUCK = { typeId: 7, typeName: 'Truck' };

const networkError = () => new NetworkError('connection', 'boom');

function setup(
  config: Partial<{
    concurrency: number;
    maxFailureRatio: number;
    breakerThreshold: number;
    makesLimit: number;
  }> = {},
  makes = [
    { makeId: 3, makeName: 'C' },
    { makeId: 1, makeName: 'A' },
    { makeId: 2, makeName: 'B' },
  ],
) {
  const repository = {
    abandonStaleRuns: vi.fn().mockResolvedValue([]),
    startRun: vi.fn().mockResolvedValue({ acquired: true, run: run() }),
    heartbeat: vi.fn().mockResolvedValue(true),
    commitSnapshot: vi.fn().mockResolvedValue(STATS),
    failRun: vi.fn().mockResolvedValue(true),
    countMakes: vi.fn().mockResolvedValue(0),
    findLatestRun: vi.fn(),
  } satisfies VehicleRepositoryPort;
  const source = {
    fetchMakes: vi.fn().mockResolvedValue({ items: makes, rejected: [] }),
    fetchVehicleTypes: vi.fn().mockResolvedValue({ items: [CAR], rejected: [] }),
  } satisfies VehicleSourcePort;
  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  } satisfies IngestionLogger;
  const ingestion = {
    concurrency: 2,
    maxFailureRatio: 0.34,
    breakerThreshold: 2,
    makesLimit: 0,
    staleAfterHours: 24,
    cron: '* * * * *',
    ...config,
  };
  const service = new IngestionService(source, repository, { ingestion }, logger, {
    staleRunAfterMs: STALE_RUN_AFTER_MS,
    heartbeatIntervalMs: 10,
  });
  return { service, repository, source, logger };
}

describe('IngestionService', () => {
  describe('success', () => {
    it('commits the sorted makes with normalized types and finishes SUCCEEDED', async () => {
      const { service, repository, source } = setup();
      source.fetchVehicleTypes.mockResolvedValue({ items: [TRUCK, CAR, CAR], rejected: [] });

      const result = await service.run('CLI');

      expect(result).toEqual({
        kind: 'finished',
        runId: 'run-1',
        status: 'SUCCEEDED',
        summary: { makesTotal: 3, makesSucceeded: 3, makesFailed: 0, failedMakeIds: [] },
        stats: STATS,
      });
      const [runId, snapshot, outcome] = repository.commitSnapshot.mock.calls[0] ?? [];
      expect(runId).toBe('run-1');
      expect(snapshot.makes.map((m: { makeId: number }) => m.makeId)).toEqual([1, 2, 3]);
      expect(snapshot.vehicleTypesByMake.get(2)).toEqual([CAR, TRUCK]);
      expect(outcome.status).toBe('SUCCEEDED');
      expect(repository.startRun).toHaveBeenCalledWith('CLI');
      expect(repository.failRun).not.toHaveBeenCalled();
      expect(service.isRunning).toBe(false);
    });

    it('releases abandoned runs before taking the lock, and logs them', async () => {
      const { service, repository, logger } = setup();
      repository.abandonStaleRuns.mockResolvedValue([run({ id: 'dead' })]);

      await service.run('STARTUP');

      expect(repository.abandonStaleRuns).toHaveBeenCalledWith(STALE_RUN_AFTER_MS);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'ingestion.abandoned_run_released', runId: 'dead' }),
        expect.any(String),
      );
    });

    it('limits the run to the first N makes by id', async () => {
      const { service, repository, source } = setup({ makesLimit: 2 });

      const result = await service.run('CLI');

      expect(source.fetchVehicleTypes).toHaveBeenCalledTimes(2);
      expect(repository.commitSnapshot.mock.calls[0]?.[1].makes).toEqual([
        { makeId: 1, makeName: 'A' },
        { makeId: 2, makeName: 'B' },
      ]);
      expect(result).toMatchObject({ summary: { makesTotal: 2 } });
    });

    it('logs invalid makes records that were skipped', async () => {
      const { service, source, logger } = setup();
      source.fetchMakes.mockResolvedValue({
        items: [{ makeId: 1, makeName: 'A' }],
        rejected: [{ index: 4, reason: 'invalid', issues: [] }],
      });
      await service.run('CLI');
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'ingestion.records_rejected', count: 1 }),
        expect.any(String),
      );
    });

    it('logs progress every 1,000 makes', async () => {
      const makes = Array.from({ length: 2_000 }, (_, i) => ({ makeId: i + 1, makeName: `M${i}` }));
      const { service, logger } = setup({ concurrency: 10 }, makes);
      await service.run('CLI');
      const progress = logger.info.mock.calls.filter(([d]) => d.event === 'ingestion.progress');
      expect(progress.map(([d]) => d.completed)).toEqual([1_000, 2_000]);
    });
  });

  describe('partial failures', () => {
    it('commits PARTIAL when failures stay within the ratio; failed makes keep their types', async () => {
      const { service, repository, source, logger } = setup({ maxFailureRatio: 0.5 });
      source.fetchVehicleTypes.mockImplementation((makeId: number) =>
        makeId === 2
          ? Promise.reject(networkError())
          : Promise.resolve({ items: [CAR], rejected: [] }),
      );

      const result = await service.run('CLI');

      expect(result).toMatchObject({
        status: 'PARTIAL',
        summary: { makesSucceeded: 2, makesFailed: 1, failedMakeIds: [2] },
      });
      const snapshot = repository.commitSnapshot.mock.calls[0]?.[1];
      expect([...snapshot.vehicleTypesByMake.keys()]).toEqual([1, 3]);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'ingestion.make_failed', makeId: 2 }),
        expect.any(String),
      );
    });

    it('wraps a non-AppError from the source and keeps going', async () => {
      const { service, source } = setup({ maxFailureRatio: 0.5 });
      source.fetchVehicleTypes.mockImplementation((makeId: number) =>
        makeId === 1
          ? Promise.reject(new TypeError('oops'))
          : Promise.resolve({ items: [], rejected: [] }),
      );
      expect(await service.run('CLI')).toMatchObject({ status: 'PARTIAL' });
    });

    it('fails without committing when the failure ratio is above the limit', async () => {
      const { service, repository, source } = setup({ maxFailureRatio: 0.3 });
      source.fetchVehicleTypes.mockImplementation((makeId: number) =>
        makeId === 2
          ? Promise.reject(networkError())
          : Promise.resolve({ items: [CAR], rejected: [] }),
      );

      const result = await service.run('CLI');

      expect(result).toMatchObject({
        status: 'FAILED',
        errorMessage: '1 of 3 makes failed (33.3%), above the 30.0% limit',
        summary: { makesFailed: 1, failedMakeIds: [2] },
      });
      expect(repository.commitSnapshot).not.toHaveBeenCalled();
      expect(repository.failRun).toHaveBeenCalledWith(
        'run-1',
        expect.stringContaining('1 of 3 makes failed'),
        expect.objectContaining({ makesFailed: 1 }),
      );
    });
  });

  describe('circuit breaker', () => {
    it('stops after N consecutive failures and starts no further calls', async () => {
      const makes = Array.from({ length: 100 }, (_, i) => ({ makeId: i + 1, makeName: `M${i}` }));
      const { service, repository, source } = setup(
        { concurrency: 1, breakerThreshold: 3, maxFailureRatio: 1 },
        makes,
      );
      source.fetchVehicleTypes.mockRejectedValue(networkError());

      const result = await service.run('CLI');

      expect(result).toMatchObject({
        status: 'FAILED',
        errorMessage: 'Stopped after 3 consecutive vehicle-type failures: the source looks down',
      });
      expect(source.fetchVehicleTypes).toHaveBeenCalledTimes(3);
      expect(repository.commitSnapshot).not.toHaveBeenCalled();
    });

    it('resets the count on a success, so scattered failures do not trip it', async () => {
      const makes = Array.from({ length: 6 }, (_, i) => ({ makeId: i + 1, makeName: `M${i}` }));
      const { service, source } = setup(
        { concurrency: 1, breakerThreshold: 2, maxFailureRatio: 1 },
        makes,
      );
      source.fetchVehicleTypes.mockImplementation((makeId: number) =>
        makeId % 2 === 0
          ? Promise.reject(networkError())
          : Promise.resolve({ items: [], rejected: [] }),
      );
      expect(await service.run('CLI')).toMatchObject({ status: 'PARTIAL' });
    });

    it('trips even when the last make was already started (pool resolves normally)', async () => {
      const { service, source } = setup({
        concurrency: 3,
        breakerThreshold: 2,
        maxFailureRatio: 1,
      });
      source.fetchVehicleTypes.mockRejectedValue(networkError());
      expect(await service.run('CLI')).toMatchObject({
        status: 'FAILED',
        errorMessage: expect.stringContaining('consecutive'),
      });
    });

    it('does not count calls cancelled by the abort as failures or log them', async () => {
      const { service, source, logger } = setup({
        concurrency: 3,
        breakerThreshold: 1,
        maxFailureRatio: 1,
      });
      source.fetchVehicleTypes.mockImplementation(
        (makeId: number, options: { signal: AbortSignal }) =>
          makeId === 1
            ? Promise.reject(networkError())
            : new Promise((_, reject) =>
                options.signal.addEventListener('abort', () =>
                  reject(AbortedError.fromSignal(options.signal)),
                ),
              ),
      );
      const result = await service.run('CLI');
      expect(result).toMatchObject({ status: 'FAILED' });
      const failedMakes = logger.warn.mock.calls.filter(
        ([d]) => d.event === 'ingestion.make_failed',
      );
      expect(failedMakes).toHaveLength(1);
    });
  });

  describe('guards and fatal failures', () => {
    it('fails when the makes list cannot be fetched', async () => {
      const { service, repository, source } = setup();
      source.fetchMakes.mockRejectedValue(networkError());
      const result = await service.run('CLI');
      expect(result).toMatchObject({ status: 'FAILED', errorMessage: networkError().message });
      expect(source.fetchVehicleTypes).not.toHaveBeenCalled();
      expect(repository.failRun).toHaveBeenCalledWith('run-1', networkError().message, undefined);
    });

    it('fails on an empty makes list', async () => {
      const { service, source } = setup();
      source.fetchMakes.mockResolvedValue({ items: [], rejected: [] });
      expect(await service.run('CLI')).toMatchObject({
        status: 'FAILED',
        errorMessage: 'The makes list from the source is empty',
      });
    });

    it('refuses a list under half the stored makes', async () => {
      const { service, repository } = setup();
      repository.countMakes.mockResolvedValue(7);
      expect(await service.run('CLI')).toMatchObject({
        status: 'FAILED',
        errorMessage: 'The makes list shrank from 7 to 3; refusing to replace the snapshot',
      });
    });

    it('accepts a list of exactly half the stored makes', async () => {
      const { service, repository } = setup();
      repository.countMakes.mockResolvedValue(6);
      expect(await service.run('CLI')).toMatchObject({ status: 'SUCCEEDED' });
    });

    it('reports a failed commit and hides unexpected error details', async () => {
      const { service, repository } = setup();
      repository.commitSnapshot.mockRejectedValue(new Error('password=secret host=db'));
      const result = await service.run('CLI');
      expect(result).toMatchObject({
        status: 'FAILED',
        errorMessage: 'Unexpected error during ingestion',
      });
      expect(JSON.stringify(repository.failRun.mock.calls)).not.toContain('secret');
    });

    it('keeps the message of a deliberate error, such as a lost lock or a persistence failure', async () => {
      const { service, repository } = setup();
      repository.commitSnapshot.mockRejectedValueOnce(
        new IngestionLockLostError('run-1', 'FAILED'),
      );
      expect(await service.run('CLI')).toMatchObject({
        errorMessage: 'Ingestion run run-1 is FAILED, no longer RUNNING',
      });
      repository.commitSnapshot.mockRejectedValueOnce(
        new PersistenceError('Database unavailable', true),
      );
      expect(await service.run('CLI')).toMatchObject({ errorMessage: 'Database unavailable' });
    });

    it('still returns FAILED when recording the failure also fails', async () => {
      const { service, repository, source, logger } = setup();
      source.fetchMakes.mockRejectedValue(networkError());
      repository.failRun.mockRejectedValue(new PersistenceError('down', true));
      expect(await service.run('CLI')).toMatchObject({ status: 'FAILED' });
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'ingestion.fail_record_failed' }),
        expect.any(String),
      );
    });

    it('rejects when the lock cannot be taken, and is usable again afterwards', async () => {
      const { service, repository } = setup();
      repository.startRun.mockRejectedValueOnce(new PersistenceError('down', true));
      await expect(service.run('CLI')).rejects.toThrow('down');
      expect(service.isRunning).toBe(false);
      expect(await service.run('CLI')).toMatchObject({ status: 'SUCCEEDED' });
    });
  });

  describe('locking', () => {
    it('skips when another replica holds the lock', async () => {
      const { service, repository, source } = setup();
      const active = run({ id: 'other' });
      repository.startRun.mockResolvedValue({ acquired: false, activeRun: active });
      expect(await service.run('SCHEDULE')).toEqual({ kind: 'skipped', activeRun: active });
      expect(source.fetchMakes).not.toHaveBeenCalled();
    });

    it('reports the started run to onStarted once the lock is taken, and only then', async () => {
      const { service, repository, source } = setup();
      const onStarted = vi.fn();
      source.fetchMakes.mockImplementation(() => {
        expect(onStarted).toHaveBeenCalledTimes(1);
        return Promise.resolve({ items: [{ makeId: 1, makeName: 'A' }], rejected: [] });
      });
      await service.run('MANUAL', { onStarted });
      expect(onStarted).toHaveBeenCalledWith(run());

      onStarted.mockClear();
      repository.startRun.mockResolvedValue({ acquired: false, activeRun: null });
      await service.run('MANUAL', { onStarted });
      expect(onStarted).not.toHaveBeenCalled();
    });

    it('skips when the lock holder vanished before it could be read', async () => {
      const { service, repository } = setup();
      repository.startRun.mockResolvedValue({ acquired: false, activeRun: null });
      expect(await service.run('SCHEDULE')).toEqual({ kind: 'skipped', activeRun: null });
    });

    it('skips a second run in the same process without touching the database', async () => {
      const { service, repository, source } = setup();
      const gate = Promise.withResolvers<{ items: never[]; rejected: never[] }>();
      source.fetchMakes.mockReturnValue(gate.promise);
      const first = service.run('CLI');
      await vi.waitFor(() => expect(source.fetchMakes).toHaveBeenCalled());
      expect(service.isRunning).toBe(true);

      expect(await service.run('MANUAL')).toEqual({ kind: 'skipped', activeRun: null });
      expect(repository.startRun).toHaveBeenCalledTimes(1);

      gate.resolve({ items: [], rejected: [] });
      await first;
    });

    it('stops with FAILED when the heartbeat reports the lock was lost', async () => {
      const { service, repository, source } = setup();
      repository.heartbeat.mockResolvedValue(false);
      source.fetchMakes.mockImplementation(
        (options: { signal: AbortSignal }) =>
          new Promise((_, reject) =>
            options.signal.addEventListener('abort', () =>
              reject(AbortedError.fromSignal(options.signal)),
            ),
          ),
      );
      const result = await service.run('CLI');
      expect(result).toMatchObject({ status: 'FAILED', errorMessage: 'Ingestion was cancelled' });
      expect(repository.heartbeat).toHaveBeenCalledWith('run-1');
    });

    it('names a lost lock when it interrupts the fan-out', async () => {
      const { service, repository, source } = setup({ concurrency: 1 });
      repository.heartbeat.mockResolvedValue(false);
      source.fetchVehicleTypes.mockImplementation(
        (_: number, options: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) =>
            options.signal.addEventListener('abort', () =>
              reject(AbortedError.fromSignal(options.signal)),
            ),
          ),
      );
      expect(await service.run('CLI')).toMatchObject({
        errorMessage: 'The ingestion lock was lost',
      });
    });

    it('keeps going when a heartbeat call fails', async () => {
      const { service, repository, source, logger } = setup();
      repository.heartbeat.mockRejectedValue(new PersistenceError('blip', true));
      const gate = Promise.withResolvers<{ items: never[]; rejected: never[] }>();
      source.fetchMakes.mockReturnValue(gate.promise);
      const pending = service.run('CLI');
      await vi.waitFor(() =>
        expect(logger.warn).toHaveBeenCalledWith(
          expect.objectContaining({ event: 'ingestion.heartbeat_failed' }),
          expect.any(String),
        ),
      );
      // An unexpected (non-AppError) heartbeat failure is logged as is.
      repository.heartbeat.mockRejectedValue(new Error('weird'));
      gate.resolve({ items: [], rejected: [] });
      expect(await pending).toMatchObject({ status: 'FAILED' });
    });

    it('heartbeats on the configured interval constant', () => {
      expect(HEARTBEAT_INTERVAL_MS).toBe(30_000);
    });
  });

  describe('cancellation', () => {
    it("fails the run as cancelled when the caller's signal aborts", async () => {
      const { service, repository, source } = setup({ concurrency: 1 });
      const controller = new AbortController();
      source.fetchVehicleTypes.mockImplementation(
        (_: number, options: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            options.signal.addEventListener('abort', () =>
              reject(AbortedError.fromSignal(options.signal)),
            );
            controller.abort();
          }),
      );
      const result = await service.run('CLI', { signal: controller.signal });
      expect(result).toMatchObject({ status: 'FAILED', errorMessage: 'Ingestion was cancelled' });
      expect(repository.commitSnapshot).not.toHaveBeenCalled();
    });

    it('shutdown aborts the active run and waits for its outcome', async () => {
      const { service, repository, source } = setup();
      source.fetchMakes.mockImplementation(
        (options: { signal: AbortSignal }) =>
          new Promise((_, reject) =>
            options.signal.addEventListener('abort', () =>
              reject(AbortedError.fromSignal(options.signal)),
            ),
          ),
      );
      const pending = service.run('STARTUP');
      await vi.waitFor(() => expect(source.fetchMakes).toHaveBeenCalled());

      await service.onApplicationShutdown();

      expect(repository.failRun).toHaveBeenCalledWith(
        'run-1',
        'Ingestion was cancelled',
        undefined,
      );
      expect(await pending).toMatchObject({ status: 'FAILED' });
    });

    it('shutdown with nothing running resolves at once', async () => {
      const { service } = setup();
      await expect(service.onApplicationShutdown()).resolves.toBeUndefined();
    });

    it('shutdown tolerates a run that rejected', async () => {
      const { service, repository } = setup();
      repository.startRun.mockRejectedValue(new PersistenceError('down', true));
      const pending = service.run('CLI').catch(() => undefined);
      await service.onApplicationShutdown();
      await expect(pending).resolves.toBeUndefined();
    });
  });

  it('uses the default timings when none are given', () => {
    const { source, repository, logger } = setup();
    const service = new IngestionService(
      source,
      repository,
      { ingestion: { concurrency: 1 } as never },
      logger,
    );
    expect(service.isRunning).toBe(false);
  });
});
