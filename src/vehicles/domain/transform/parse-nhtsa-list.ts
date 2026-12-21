import type { z } from 'zod';
import { toValidationIssues, TransformationError } from '../../../common/errors/index.js';
import type { ParseOutcome, RejectedRecord } from '../models.js';
import { parseXml } from '../xml/xml-parser.js';
import { envelopeSchema } from './nhtsa.schemas.js';

export interface ListDocumentSpec<T> {
  readonly document: string;
  readonly recordTag: string;
  readonly recordSchema: z.ZodType<T>;
  readonly keyOf: (item: T) => number;
}

export interface ListDocument<T> extends ParseOutcome<T> {
  readonly searchCriteria: string | undefined;
}

export function parseNhtsaList<T>(
  xml: string,
  spec: ListDocumentSpec<T>,
  context: Readonly<Record<string, unknown>> = {},
): ListDocument<T> {
  const errorContext = { document: spec.document, ...context };
  const json = parseXml(xml, errorContext);

  const envelope = envelopeSchema(spec.recordTag).safeParse(json);
  if (!envelope.success) {
    throw new TransformationError(
      `Unexpected ${spec.document} document structure`,
      toValidationIssues(envelope.error.issues),
      errorContext,
    );
  }

  const { Count: declaredCount, Results, SearchCriteria } = envelope.data.Response;
  const records = Results === '' ? [] : (Results[spec.recordTag] as unknown[]);
  if (records.length !== declaredCount) {
    throw new TransformationError(
      `Record count mismatch in ${spec.document} document: header says ${declaredCount}, found ${records.length}`,
      [],
      { ...errorContext, declaredCount, actualCount: records.length },
    );
  }

  const items: T[] = [];
  const rejected: RejectedRecord[] = [];
  const seenKeys = new Set<number>();
  records.forEach((record, index) => {
    const parsed = spec.recordSchema.safeParse(record);
    if (!parsed.success) {
      rejected.push({ index, reason: 'invalid', issues: toValidationIssues(parsed.error.issues) });
      return;
    }
    const key = spec.keyOf(parsed.data);
    if (seenKeys.has(key)) {
      rejected.push({
        index,
        reason: 'duplicate',
        issues: [{ path: '(record)', message: `duplicate key ${key}` }],
      });
      return;
    }
    seenKeys.add(key);
    items.push(parsed.data);
  });

  return { items, rejected, searchCriteria: SearchCriteria };
}
