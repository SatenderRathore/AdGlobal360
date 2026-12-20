import { toSnapshotRows } from '../../../../src/vehicles/infrastructure/persistence/prisma-vehicle.repository.js';

const make = (makeId: number, makeName = `MAKE ${makeId}`) => ({ makeId, makeName });
const type = (typeId: number, typeName = `TYPE ${typeId}`) => ({ typeId, typeName });

describe('toSnapshotRows', () => {
  it('flattens the snapshot into parallel arrays for unnest', () => {
    const rows = toSnapshotRows({
      makes: [make(1, 'ACME'), make(2, 'BOLT'), make(3, 'CRUX')],
      vehicleTypesByMake: new Map([
        [1, [type(2, 'Passenger Car'), type(3, 'Truck')]],
        [2, []],
      ]),
    });
    expect(rows).toEqual({
      makeIds: [1, 2, 3],
      makeNames: ['ACME', 'BOLT', 'CRUX'],
      typeIds: [2, 3],
      typeNames: ['Passenger Car', 'Truck'],
      // Make 3 is absent from the map (its fetch failed), so its links are left alone.
      syncedMakeIds: [1, 2],
      linkMakeIds: [1, 1],
      linkTypeIds: [2, 3],
    });
  });

  it('writes each vehicle type once, keeping the first name seen', () => {
    const rows = toSnapshotRows({
      makes: [make(1), make(2)],
      vehicleTypesByMake: new Map([
        [1, [type(7, 'MPV')]],
        [2, [type(7, 'renamed later'), type(7, 'MPV')]],
      ]),
    });
    expect(rows.typeIds).toEqual([7]);
    expect(rows.typeNames).toEqual(['MPV']);
    expect(rows.linkMakeIds).toEqual([1, 2]);
    expect(rows.linkTypeIds).toEqual([7, 7]);
  });

  it('refuses an empty makes list, which would delete every make', () => {
    expect(() => toSnapshotRows({ makes: [], vehicleTypesByMake: new Map() })).toThrow(
      'Refusing to commit a snapshot without makes',
    );
  });

  it('refuses duplicate makes', () => {
    expect(() =>
      toSnapshotRows({ makes: [make(1), make(1)], vehicleTypesByMake: new Map() }),
    ).toThrow('Duplicate make 1 in snapshot');
  });

  it('refuses vehicle types for a make that is not in the snapshot', () => {
    expect(() =>
      toSnapshotRows({ makes: [make(1)], vehicleTypesByMake: new Map([[9, [type(1)]]]) }),
    ).toThrow('Vehicle types given for make 9, which is not in the snapshot');
  });
});
