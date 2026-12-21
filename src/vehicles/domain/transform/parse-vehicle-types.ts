import { TransformationError } from '../../../common/errors/index.js';
import type { ParseOutcome, VehicleType } from '../models.js';
import { vehicleTypeRecordSchema } from './nhtsa.schemas.js';
import { parseNhtsaList } from './parse-nhtsa-list.js';

const SEARCH_CRITERIA = /^Make ID:\s*(\d+)$/;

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
