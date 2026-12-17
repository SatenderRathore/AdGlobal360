import { TransformationError, XmlParseError } from '../../../../src/common/errors/index.js';
import { parseVehicleTypesXml } from '../../../../src/vehicles/domain/index.js';
import { catchError } from '../../../helpers/catch-error.js';
import { vehicleTypeRecord, vehicleTypesXml } from '../../../helpers/nhtsa-fixtures.js';

describe('parseVehicleTypesXml', () => {
  it('maps records to vehicle types with numeric ids', () => {
    const xml = vehicleTypesXml('Make ID: 440', [
      vehicleTypeRecord(2, 'Passenger Car'),
      vehicleTypeRecord(7, 'Multipurpose Passenger Vehicle (MPV)'),
    ]);
    expect(parseVehicleTypesXml(xml, 440)).toEqual({
      items: [
        { typeId: 2, typeName: 'Passenger Car' },
        { typeId: 7, typeName: 'Multipurpose Passenger Vehicle (MPV)' },
      ],
      rejected: [],
    });
  });

  it('returns a one-item list for a make with a single type', () => {
    const xml = vehicleTypesXml('Make ID: 12858', [vehicleTypeRecord(6, 'Trailer')]);
    expect(parseVehicleTypesXml(xml, 12858).items).toEqual([{ typeId: 6, typeName: 'Trailer' }]);
  });

  it('treats an empty result as "no types", not as an error', () => {
    expect(parseVehicleTypesXml(vehicleTypesXml('Make ID: 99999999', []), 99999999)).toEqual({
      items: [],
      rejected: [],
    });
  });

  it('drops duplicate type ids within a make', () => {
    const xml = vehicleTypesXml('Make ID: 1', [
      vehicleTypeRecord(2, 'Passenger Car'),
      vehicleTypeRecord(2, 'Car'),
    ]);
    const { items, rejected } = parseVehicleTypesXml(xml, 1);
    expect(items).toEqual([{ typeId: 2, typeName: 'Passenger Car' }]);
    expect(rejected).toMatchObject([{ index: 1, reason: 'duplicate' }]);
  });

  it('skips invalid type records', () => {
    const xml = vehicleTypesXml('Make ID: 1', [
      vehicleTypeRecord('x', 'Truck'),
      vehicleTypeRecord(3, 'Truck'),
    ]);
    const { items, rejected } = parseVehicleTypesXml(xml, 1);
    expect(items).toEqual([{ typeId: 3, typeName: 'Truck' }]);
    expect(rejected).toEqual([
      {
        index: 0,
        reason: 'invalid',
        issues: [{ path: 'VehicleTypeId', message: 'must be a positive integer' }],
      },
    ]);
  });

  describe('SearchCriteria integrity check', () => {
    it('rejects a response that belongs to a different make', () => {
      const xml = vehicleTypesXml('Make ID: 441', [vehicleTypeRecord(2, 'Passenger Car')]);
      const error = catchError(() => parseVehicleTypesXml(xml, 440), TransformationError);
      expect(error.message).toBe('Vehicle types response is for make 441, expected 440');
      expect(error.context).toMatchObject({ makeId: 440, echoedMakeId: 441 });
    });

    it('tolerates surrounding whitespace in the echo', () => {
      const xml = vehicleTypesXml(' Make ID:440 ', [vehicleTypeRecord(2, 'Passenger Car')]);
      expect(parseVehicleTypesXml(xml, 440).items).toHaveLength(1);
    });

    it.each([
      ['absent', null],
      ['in an unrecognized format', 'Vehicle Type: Trailer'],
    ])('skips the check when SearchCriteria is %s', (_label, criteria) => {
      const xml = vehicleTypesXml(criteria, [vehicleTypeRecord(2, 'Passenger Car')]);
      expect(parseVehicleTypesXml(xml, 440).items).toHaveLength(1);
    });
  });

  it('tags failures with the requested makeId', () => {
    const malformed = catchError(() => parseVehicleTypesXml('<Response>', 440), XmlParseError);
    expect(malformed.context).toMatchObject({ document: 'vehicleTypes', makeId: 440 });

    const truncated = vehicleTypesXml('Make ID: 440', [vehicleTypeRecord(2, 'Car')], 3);
    const mismatch = catchError(() => parseVehicleTypesXml(truncated, 440), TransformationError);
    expect(mismatch.context).toMatchObject({ document: 'vehicleTypes', makeId: 440 });
  });
});
