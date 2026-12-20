import { createLoaders } from '../../../../../src/vehicles/presentation/graphql/loaders.js';

const CAR = { typeId: 2, typeName: 'Car' };

describe('createLoaders', () => {
  it('batches loads made in the same tick into one query and keeps the order', async () => {
    const find = vi.fn().mockResolvedValue(
      new Map([
        [1, [CAR]],
        [3, [CAR]],
      ]),
    );
    const { vehicleTypesByMakeId } = createLoaders({ findVehicleTypesByMakeIds: find });
    const result = await Promise.all([3, 1, 2, 3].map((id) => vehicleTypesByMakeId.load(id)));
    expect(find).toHaveBeenCalledTimes(1);
    expect(find).toHaveBeenCalledWith([3, 1, 2]);
    // Makes without types get an empty list, not null or an error.
    expect(result).toEqual([[CAR], [CAR], [], [CAR]]);
  });

  it('gives every request its own cache', async () => {
    const find = vi.fn().mockResolvedValue(new Map());
    const reader = { findVehicleTypesByMakeIds: find };
    await createLoaders(reader).vehicleTypesByMakeId.load(1);
    await createLoaders(reader).vehicleTypesByMakeId.load(1);
    expect(find).toHaveBeenCalledTimes(2);
  });

  it('fails every waiting load when the batch query fails', async () => {
    const find = vi.fn().mockRejectedValue(new Error('db'));
    const { vehicleTypesByMakeId } = createLoaders({ findVehicleTypesByMakeIds: find });
    const results = await Promise.allSettled([
      vehicleTypesByMakeId.load(1),
      vehicleTypesByMakeId.load(2),
    ]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
  });
});
