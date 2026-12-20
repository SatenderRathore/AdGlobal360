import { exitCodeFor } from '../../../src/cli/exit-code.js';

describe('exitCodeFor', () => {
  it.each([
    [{ kind: 'finished', runId: 'r', status: 'SUCCEEDED' }, 0],
    [{ kind: 'finished', runId: 'r', status: 'PARTIAL' }, 0],
    [{ kind: 'finished', runId: 'r', status: 'FAILED' }, 1],
    [{ kind: 'skipped', activeRun: null }, 2],
  ] as const)('maps %j to %i', (result, code) => {
    expect(exitCodeFor(result)).toBe(code);
  });
});
