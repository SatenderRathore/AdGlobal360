import { IngestionAlreadyRunningError } from '../../../../src/common/errors/index.js';
import { ManualIngestionService } from '../../../../src/vehicles/application/manual-ingestion.service.js';
import type { IngestionRun } from '../../../../src/vehicles/domain/index.js';

const RUN = { id: 'run-1', status: 'RUNNING' } as IngestionRun;

describe('ManualIngestionService', () => {
  it('resolves with the run as soon as it starts, before the pipeline ends', async () => {
    let finish!: () => void;
    const run = vi.fn((_trigger: string, options: { onStarted: (run: IngestionRun) => void }) => {
      options.onStarted(RUN);
      return new Promise((resolve) => {
        finish = () => resolve({ kind: 'finished' });
      });
    });
    await expect(new ManualIngestionService({ run } as never).start()).resolves.toBe(RUN);
    expect(run).toHaveBeenCalledWith('MANUAL', { onStarted: expect.any(Function) });
    finish();
  });

  it('keeps the started run when the pipeline later finishes', async () => {
    const run = vi.fn(
      async (_trigger: string, options: { onStarted: (run: IngestionRun) => void }) => {
        options.onStarted(RUN);
        return { kind: 'finished' };
      },
    );
    await expect(new ManualIngestionService({ run } as never).start()).resolves.toBe(RUN);
  });

  it('rejects when another replica holds the lock', async () => {
    const run = vi.fn().mockResolvedValue({ kind: 'skipped', activeRun: { id: 'other' } });
    const error = await new ManualIngestionService({ run } as never)
      .start()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IngestionAlreadyRunningError);
    expect((error as IngestionAlreadyRunningError).context).toEqual({ activeRunId: 'other' });
  });

  it('rejects when this process is already running one (no active run known)', async () => {
    const run = vi.fn().mockResolvedValue({ kind: 'skipped', activeRun: null });
    const error = await new ManualIngestionService({ run } as never)
      .start()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IngestionAlreadyRunningError);
    expect((error as IngestionAlreadyRunningError).context).toEqual({ activeRunId: null });
  });

  it('rejects with the underlying error when the lock cannot be taken', async () => {
    const boom = new Error('db down');
    const run = vi.fn().mockRejectedValue(boom);
    await expect(new ManualIngestionService({ run } as never).start()).rejects.toBe(boom);
  });

  it('wraps a non-Error rejection', async () => {
    const run = vi.fn().mockRejectedValue('weird');
    await expect(new ManualIngestionService({ run } as never).start()).rejects.toThrow('weird');
  });
});
