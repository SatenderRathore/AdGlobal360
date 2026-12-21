import type { Make, ParseOutcome } from '../models.js';
import { makeRecordSchema } from './nhtsa.schemas.js';
import { parseNhtsaList } from './parse-nhtsa-list.js';

export function parseMakesXml(xml: string): ParseOutcome<Make> {
  const { items, rejected } = parseNhtsaList(xml, {
    document: 'makes',
    recordTag: 'AllVehicleMakes',
    recordSchema: makeRecordSchema,
    keyOf: (make) => make.makeId,
  });
  return { items, rejected };
}
