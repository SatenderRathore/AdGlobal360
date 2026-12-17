import { TransformationError } from '../../../common/errors/index.js';
import type { ParseOutcome, VehicleType } from '../models.js';
import { vehicleTypeRecordSchema } from './nhtsa.schemas.js';
import { parseNhtsaList } from './parse-nhtsa-list.js';

const SEARCH_CRITERIA = /^Make ID:\s*(\d+)$/;

/**
 * Parses a `GetVehicleTypesForMakeId` XML response. An empty result (`<Results />`, HTTP 200)
 * is a valid answer ("no types"), not an error.
 *
 * vPIC echoes the query in `SearchCriteria` ("Make ID: 440"). When it names a different make
 * than the one requested, the response is rejected: attaching another make's types would be
 * silent data corruption (e.g. from a misbehaving cache or proxy).
 *
 * @throws XmlParseError | TransformationError (see `parseNhtsaList`).
 */
export function parseVehicleTypesXml(xml: string, makeId: number): ParseOutcome<VehicleType> {
  const { items, rejected, searchCriteria } = parseNhtsaList(
    xml,
    {
      document: 'vehicleTypes',
      recordTag: 'VehicleTypesForMakeIds',
      recordSchema: vehicleTypeRecordSchema,
      keyOf: (type) => type.typeId,
    },
    { makeId },
  );

  const echoedMakeId = SEARCH_CRITERIA.exec(searchCriteria?.trim() ?? '')?.[1];
  if (echoedMakeId !== undefined && Number(echoedMakeId) !== makeId) {
    throw new TransformationError(
      `Vehicle types response is for make ${echoedMakeId}, expected ${makeId}`,
      [],
      { document: 'vehicleTypes', makeId, echoedMakeId: Number(echoedMakeId) },
    );
  }
  return { items, rejected };
}
