import {
  combineMakesWithVehicleTypes,
  parseMakesXml,
  parseVehicleTypesXml,
} from '../../../../src/vehicles/domain/index.js';
import { declaredCount, readFixture } from '../../../helpers/nhtsa-fixtures.js';

/**
 * Regression tests against genuine NHTSA payloads captured by scripts/capture-fixtures.sh.
 * They pin the behaviour on real data (entities, trailing spaces, numeric-looking names, the
 * full ~12.5k-make document) rather than on hand-written XML only.
 */
describe('real NHTSA payloads', () => {
  describe('getallmakes (full document)', () => {
    const xml = readFixture('makes.full.xml.gz');
    const { items, rejected } = parseMakesXml(xml);

    it('parses every make listed in the Count header, rejecting none', () => {
      expect(items.length).toBe(declaredCount(xml));
      expect(items.length).toBeGreaterThan(12_000);
      expect(rejected).toEqual([]);
    });

    it('yields unique ids and trimmed, non-empty names', () => {
      expect(new Set(items.map((m) => m.makeId)).size).toBe(items.length);
      expect(items.every((m) => m.makeName.length > 0 && m.makeName === m.makeName.trim())).toBe(
        true,
      );
    });

    it('handles the known edge cases in the real data', () => {
      expect(items).toContainEqual({ makeId: 11968, makeName: '818' });
      expect(items).toContainEqual({
        makeId: 8792,
        makeName: '3&1 ENTERPRISES, LLC DBA IMPACT TRAILERS',
      });
      expect(items.some((m) => m.makeName.includes('&amp;'))).toBe(false);
    });
  });

  describe('GetVehicleTypesForMakeId', () => {
    it('parses a make with several types (474)', () => {
      expect(parseVehicleTypesXml(readFixture('vehicle-types.474.many.xml'), 474).items).toEqual([
        { typeId: 1, typeName: 'Motorcycle' },
        { typeId: 2, typeName: 'Passenger Car' },
        { typeId: 3, typeName: 'Truck' },
        { typeId: 7, typeName: 'Multipurpose Passenger Vehicle (MPV)' },
      ]);
    });

    it('parses a make with a single type (12858) as a one-item list', () => {
      expect(
        parseVehicleTypesXml(readFixture('vehicle-types.12858.single.xml'), 12858).items,
      ).toEqual([{ typeId: 6, typeName: 'Trailer' }]);
    });

    it('parses an empty result (99999999) as no types', () => {
      expect(
        parseVehicleTypesXml(readFixture('vehicle-types.99999999.empty.xml'), 99999999).items,
      ).toEqual([]);
    });
  });

  it('combines real payloads into the unified structure', () => {
    const makes = parseMakesXml(readFixture('makes.full.xml.gz')).items.filter((m) =>
      [440, 12858].includes(m.makeId),
    );
    const unified = combineMakesWithVehicleTypes(
      makes,
      new Map([
        [440, parseVehicleTypesXml(readFixture('vehicle-types.440.many.xml'), 440).items],
        [12858, parseVehicleTypesXml(readFixture('vehicle-types.12858.single.xml'), 12858).items],
      ]),
    );
    expect(unified).toEqual([
      {
        makeId: 440,
        makeName: 'ASTON MARTIN',
        vehicleTypes: [
          { typeId: 2, typeName: 'Passenger Car' },
          { typeId: 7, typeName: 'Multipurpose Passenger Vehicle (MPV)' },
        ],
      },
      {
        makeId: 12858,
        makeName: '#1 ALPINE CUSTOMS',
        vehicleTypes: [{ typeId: 6, typeName: 'Trailer' }],
      },
    ]);
  });
});
