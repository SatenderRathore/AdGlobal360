import { SchedulerRegistry } from '@nestjs/schedule';
import { PersistenceError } from '../../../../src/common/errors/index.js';
import {
  INGESTION_CRON_JOB,
  ScheduledIngestionTrigger,
} from '../../../../src/vehicles/triggers/scheduled-ingestion.trigger.js';

function setup(enabled: boolean) {
  const ingestion = { run: vi.fn().mockResolvedValue({ kind: 'skipped', activeRun: null }) };
  const registry = new SchedulerRegistry();
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const trigger = new ScheduledIngestionTrigger(
    ingestion as never,
    registry,
    { features: { scheduledIngestion: enabled }, ingestion: { cron: '0 3 * * *' } } as never,
    logger,
  );
  return { trigger, ingestion, registry, logger };
}

describe('ScheduledIngestionTrigger', () => {
  it('registers nothing when scheduling is off', () => {
    const { trigger, registry } = setup(false);
    trigger.onApplicationBootstrap();
    expect(registry.doesExist('cron', INGESTION_CRON_JOB)).toBe(false);
    expect(() => trigger.onApplicationShutdown()).not.toThrow();
  });

  it('registers a running cron job on the configured expression, and stops it on shutdown', () => {
    const { trigger, registry, logger } = setup(true);
    trigger.onApplicationBootstrap();
    const job = registry.getCronJob(INGESTION_CRON_JOB);
    expect(job.isActive).toBe(true);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'ingestion.scheduled', cron: '0 3 * * *' }),
      expect.any(String),
    );
    trigger.onApplicationShutdown();
    expect(job.isActive).toBe(false);
  });

  it('a tick runs a SCHEDULE ingestion', async () => {
    const { trigger, ingestion } = setup(true);
    await trigger.tick();
    expect(ingestion.run).toHaveBeenCalledWith('SCHEDULE');
  });

  it('a tick never rejects', async () => {
    const { trigger, ingestion, logger } = setup(true);
    ingestion.run.mockRejectedValueOnce(new PersistenceError('down', true));
    ingestion.run.mockRejectedValueOnce(new Error('weird'));
    await expect(trigger.tick()).resolves.toBeUndefined();
    await expect(trigger.tick()).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledTimes(2);
  });

  it('the cron callback triggers a tick', () => {
    const { trigger, ingestion } = setup(true);
    trigger.onApplicationBootstrap();
    const job = trigger['job'];
    void job?.fireOnTick();
    expect(ingestion.run).toHaveBeenCalledWith('SCHEDULE');
    trigger.onApplicationShutdown();
  });
});
