import {
  combineMakesWithVehicleTypes,
  distinctVehicleTypes,
  normalizeVehicleTypes,
  type VehicleType,
} from '../../../../src/vehicles/domain/index.js';

const PASSENGER_CAR = { typeId: 2, typeName: 'Passenger Car' };
const TRAILER = { typeId: 6, typeName: 'Trailer' };
const MPV = { typeId: 7, typeName: 'Multipurpose Passenger Vehicle (MPV)' };

describe('combineMakesWithVehicleTypes', () => {
  it('produces exactly the unified JSON shape from the brief (field names and order)', () => {
    const unified = combineMakesWithVehicleTypes(
      [{ makeId: 440, makeName: 'ASTON MARTIN' }],
      new Map([[440, [PASSENGER_CAR, MPV]]]),
    );
    expect(JSON.stringify(unified)).toBe(
      '[{"makeId":440,"makeName":"ASTON MARTIN","vehicleTypes":[' +
        '{"typeId":2,"typeName":"Passenger Car"},' +
        '{"typeId":7,"typeName":"Multipurpose Passenger Vehicle (MPV)"}]}]',
    );
  });

  it('sorts makes and their vehicle types by id', () => {
    const unified = combineMakesWithVehicleTypes(
      [
        { makeId: 12858, makeName: '#1 ALPINE CUSTOMS' },
        { makeId: 440, makeName: 'ASTON MARTIN' },
      ],
      new Map<number, VehicleType[]>([
        [440, [MPV, PASSENGER_CAR]],
        [12858, [TRAILER]],
      ]),
    );
    expect(unified).toEqual([
      { makeId: 440, makeName: 'ASTON MARTIN', vehicleTypes: [PASSENGER_CAR, MPV] },
      { makeId: 12858, makeName: '#1 ALPINE CUSTOMS', vehicleTypes: [TRAILER] },
    ]);
  });

  it('gives a make without vehicle types an empty list and ignores types of unknown makes', () => {
    const unified = combineMakesWithVehicleTypes(
      [{ makeId: 1, makeName: 'A' }],
      new Map([[999, [TRAILER]]]),
    );
    expect(unified).toEqual([{ makeId: 1, makeName: 'A', vehicleTypes: [] }]);
  });

  it('keeps the first of duplicate makes and duplicate types', () => {
    const unified = combineMakesWithVehicleTypes(
      [
        { makeId: 1, makeName: 'FIRST' },
        { makeId: 1, makeName: 'SECOND' },
      ],
      new Map([[1, [PASSENGER_CAR, { typeId: 2, typeName: 'Car' }]]]),
    );
    expect(unified).toEqual([{ makeId: 1, makeName: 'FIRST', vehicleTypes: [PASSENGER_CAR] }]);
  });

  it('copies only the published fields and never mutates its inputs', () => {
    const makes = [
      { makeId: 2, makeName: 'B', internal: true },
      { makeId: 1, makeName: 'A' },
    ];
    const types = [{ typeId: 7, typeName: 'MPV', internal: true }, PASSENGER_CAR];
    const unified = combineMakesWithVehicleTypes(makes, new Map([[2, types]]));
    expect(unified[1]).toEqual({
      makeId: 2,
      makeName: 'B',
      vehicleTypes: [PASSENGER_CAR, { typeId: 7, typeName: 'MPV' }],
    });
    expect(Object.keys(unified[1]!)).toEqual(['makeId', 'makeName', 'vehicleTypes']);
    expect(makes.map((m) => m.makeId)).toEqual([2, 1]);
    expect(types.map((t) => t.typeId)).toEqual([7, 2]);
  });

  it('returns an empty structure for no makes', () => {
    expect(combineMakesWithVehicleTypes([], new Map())).toEqual([]);
  });
});

describe('normalizeVehicleTypes', () => {
  it('de-duplicates by typeId (first wins) and sorts by typeId', () => {
    expect(normalizeVehicleTypes([MPV, PASSENGER_CAR, { typeId: 7, typeName: 'MPV' }])).toEqual([
      PASSENGER_CAR,
      MPV,
    ]);
  });

  it('handles an empty list', () => {
    expect(normalizeVehicleTypes([])).toEqual([]);
  });
});

describe('distinctVehicleTypes', () => {
  it('collects the distinct types across all makes, sorted, first make winning name conflicts', () => {
    expect(
      distinctVehicleTypes([
        { makeId: 1, makeName: 'A', vehicleTypes: [MPV, PASSENGER_CAR] },
        { makeId: 2, makeName: 'B', vehicleTypes: [{ typeId: 2, typeName: 'Car' }, TRAILER] },
        { makeId: 3, makeName: 'C', vehicleTypes: [] },
      ]),
    ).toEqual([PASSENGER_CAR, TRAILER, MPV]);
  });
});
