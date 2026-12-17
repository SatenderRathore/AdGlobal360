import type { z } from 'zod';
import { toValidationIssues, TransformationError } from '../../../common/errors/index.js';
import type { ParseOutcome, RejectedRecord } from '../models.js';
import { parseXml } from '../xml/xml-parser.js';
import { envelopeSchema } from './nhtsa.schemas.js';

export interface ListDocumentSpec<T> {
  /** Name used in errors and logs, e.g. "makes". */
  readonly document: string;
  /** XML element of one record, e.g. "AllVehicleMakes". */
  readonly recordTag: string;
  /** Validates one raw record and maps it to a domain object. */
  readonly recordSchema: z.ZodType<T>;
  /** Natural key used to drop duplicate records. */
  readonly keyOf: (item: T) => number;
}

export interface ListDocument<T> extends ParseOutcome<T> {
  /** vPIC's echo of the query, e.g. "Make ID: 440" (absent on some endpoints). */
  readonly searchCriteria: string | undefined;
}

/**
 * Parses one vPIC list document: XML → JSON → validated envelope → validated, de-duplicated
 * domain records. Pure and deterministic; source order is preserved.
 *
 * @throws XmlParseError when the body is not well-formed XML.
 * @throws TransformationError when the document shape is wrong or the record count does not
 *   match the `Count` header (a truncated or corrupted response).
 */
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
  // The strict envelope schema requires the record list whenever Results is not empty.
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
