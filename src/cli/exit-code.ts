import type { IngestionResult } from '../vehicles/application/ingestion.service.js';

export function exitCodeFor(result: IngestionResult): 0 | 1 | 2 {
  if (result.kind === 'skipped') return 2;
  return result.status === 'FAILED' ? 1 : 0;
}
