import type { IngestionResult } from '../vehicles/application/ingestion.service.js';

/** 0 = data committed, 1 = run failed, 2 = skipped (another run is active). */
export function exitCodeFor(result: IngestionResult): 0 | 1 | 2 {
  if (result.kind === 'skipped') return 2;
  return result.status === 'FAILED' ? 1 : 0;
}
