import { PersistenceError } from '../../../../src/common/errors/index.js';
import type { IngestionRun } from '../../../../src/vehicles/domain/ingestion-run.js';
import { StartupIngestionTrigger } from '../../../../src/vehicles/triggers/startup-ingestion.trigger.js';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 20, 12);

const lastRun = (finishedAt: Date | null): IngestionRun =>
  ({ id: 'last', status: 'SUCCEEDED', finishedAt }) as IngestionRun;

function setup(options: { onStartup?: boolean; staleAfterHours?: number } = {}) {
  const ingestion = { run: vi.fn().mockResolvedValue({ kind: 'skipped', activeRun: null }) };
  const repository = { findLatestRun: vi.fn().mockResolvedValue(null) };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const trigger = new StartupIngestionTrigger(
    ingestion as never,
    repository as never,
    {
      features: { ingestOnStartup: options.onStartup ?? true },
      ingestion: { staleAfterHours: options.staleAfterHours ?? 24 },
    } as never,
    logger,
    () => NOW,
  );
  return { trigger, ingestion, repository, logger };
}

describe('StartupIngestionTrigger', () => {
  it('does nothing when the feature flag is off', () => {
    const { trigger, repository } = setup({ onStartup: false });
    trigger.onApplicationBootstrap();
    expect(repository.findLatestRun).not.toHaveBeenCalled();
  });

  it('starts the check without blocking the boot', async () => {
    const { trigger, ingestion } = setup();
    const gate = Promise.withResolvers<never>();
    ingestion.run.mockReturnValue(gate.promise);
    trigger.onApplicationBootstrap();
    await vi.waitFor(() => expect(ingestion.run).toHaveBeenCalledWith('STARTUP'));
  });

  it('ingests when there has never been a successful run', async () => {
    const { trigger, ingestion, repository } = setup();
    await trigger.runIfStale();
    expect(repository.findLatestRun).toHaveBeenCalledWith(['SUCCEEDED', 'PARTIAL']);
    expect(ingestion.run).toHaveBeenCalledWith('STARTUP');
  });

  it('ingests when the last run has no finish time', async () => {
    const { trigger, ingestion, repository } = setup();
    repository.findLatestRun.mockResolvedValue(lastRun(null));
    await trigger.runIfStale();
    expect(ingestion.run).toHaveBeenCalled();
  });

  it('skips when the snapshot is fresh, even exactly at the limit', async () => {
    const { trigger, ingestion, repository, logger } = setup();
    repository.findLatestRun.mockResolvedValue(lastRun(new Date(NOW - 24 * HOUR)));
    await trigger.runIfStale();
    expect(ingestion.run).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'ingestion.startup_fresh' }),
      expect.any(String),
    );
  });

  it('ingests when the snapshot is older than the limit', async () => {
    const { trigger, ingestion, repository } = setup();
    repository.findLatestRun.mockResolvedValue(lastRun(new Date(NOW - 24 * HOUR - 1)));
    await trigger.runIfStale();
    expect(ingestion.run).toHaveBeenCalledWith('STARTUP');
  });

  it('logs and swallows failures, deliberate or not', async () => {
    const { trigger, repository, logger } = setup();
    repository.findLatestRun.mockRejectedValueOnce(new PersistenceError('down', true));
    await expect(trigger.runIfStale()).resolves.toBeUndefined();
    repository.findLatestRun.mockRejectedValueOnce(new Error('weird'));
    await expect(trigger.runIfStale()).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledTimes(2);
  });

  it('defaults to the real clock', async () => {
    const { ingestion, repository, logger } = setup();
    const trigger = new StartupIngestionTrigger(
      ingestion as never,
      repository as never,
      { features: { ingestOnStartup: true }, ingestion: { staleAfterHours: 1 } } as never,
      logger,
    );
    repository.findLatestRun.mockResolvedValue(lastRun(new Date()));
    await trigger.runIfStale();
    expect(ingestion.run).not.toHaveBeenCalled();
  });
});
