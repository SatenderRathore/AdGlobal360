import { InvalidInputError } from '../../../../src/common/errors/index.js';
import { VehicleQueryService } from '../../../../src/vehicles/application/vehicle-query.service.js';
import type { VehicleReadPort } from '../../../../src/vehicles/domain/index.js';

function setup(
  slice = {
    makes: [
      { makeId: 1, makeName: 'A' },
      { makeId: 2, makeName: 'B' },
    ],
    hasNextPage: true,
    totalCount: 9,
  },
) {
  const reader = {
    listMakes: vi.fn().mockResolvedValue(slice),
    findMake: vi.fn().mockResolvedValue({ makeId: 5, makeName: 'E' }),
    listVehicleTypes: vi.fn().mockResolvedValue([{ typeId: 2, typeName: 'Car' }]),
    findVehicleTypesByMakeIds: vi.fn(),
  } satisfies VehicleReadPort;
  const repository = { findLatestRun: vi.fn().mockResolvedValue(null) };
  const service = new VehicleQueryService(reader, repository, {
    graphql: { maxPageSize: 100 },
  } as never);
  return { reader, repository, service };
}

describe('VehicleQueryService', () => {
  it('defaults to 50 and returns items, total and an end cursor', async () => {
    const { service, reader } = setup();
    const page = await service.makes();
    expect(reader.listMakes).toHaveBeenCalledWith({ first: 50 });
    expect(page).toEqual({
      items: [
        { makeId: 1, makeName: 'A' },
        { makeId: 2, makeName: 'B' },
      ],
      totalCount: 9,
      pageInfo: { hasNextPage: true, endCursor: 'Mg' },
    });
  });

  it('has a null end cursor on an empty page', async () => {
    const { service } = setup({ makes: [], hasNextPage: false, totalCount: 0 });
    expect((await service.makes()).pageInfo).toEqual({ hasNextPage: false, endCursor: null });
  });

  it('passes the decoded cursor, the trimmed name and the type to the reader', async () => {
    const { service, reader } = setup();
    await service.makes({
      first: 100,
      after: 'NDQw',
      filter: { nameContains: '  aston ', vehicleTypeId: 2 },
    });
    expect(reader.listMakes).toHaveBeenCalledWith({
      first: 100,
      afterMakeId: 440,
      nameContains: 'aston',
      vehicleTypeId: 2,
    });
  });

  it('ignores null and blank arguments', async () => {
    const { service, reader } = setup();
    await service.makes({
      after: null as never,
      filter: { nameContains: '  ', vehicleTypeId: null },
    });
    expect(reader.listMakes).toHaveBeenCalledWith({ first: 50 });
  });

  it.each([0, -1, 101, 1.5, Number.NaN])('rejects first = %s', async (first) => {
    const { service, reader } = setup();
    await expect(service.makes({ first })).rejects.toThrow(InvalidInputError);
    expect(reader.listMakes).not.toHaveBeenCalled();
  });

  it.each([0, -3, 2.5, 2_147_483_648])('rejects vehicleTypeId = %s', async (vehicleTypeId) => {
    const { service } = setup();
    await expect(service.makes({ filter: { vehicleTypeId } })).rejects.toThrow(InvalidInputError);
  });

  it('accepts a 100-character name and rejects 101', async () => {
    const { service } = setup();
    await expect(
      service.makes({ filter: { nameContains: 'x'.repeat(100) } }),
    ).resolves.toBeDefined();
    await expect(service.makes({ filter: { nameContains: 'x'.repeat(101) } })).rejects.toThrow(
      InvalidInputError,
    );
  });

  it('rejects a bad cursor', async () => {
    const { service } = setup();
    await expect(service.makes({ after: 'nope!' })).rejects.toThrow(InvalidInputError);
  });

  it('finds a make, and answers null (without a query) for ids that cannot exist', async () => {
    const { service, reader } = setup();
    await expect(service.make(5)).resolves.toEqual({ makeId: 5, makeName: 'E' });
    for (const id of [0, -1, 1.5, 2_147_483_648, Number.NaN]) {
      await expect(service.make(id)).resolves.toBeNull();
    }
    expect(reader.findMake).toHaveBeenCalledTimes(1);
  });

  it('lists vehicle types and the latest run', async () => {
    const { service, repository } = setup();
    await expect(service.vehicleTypes()).resolves.toEqual([{ typeId: 2, typeName: 'Car' }]);
    await expect(service.latestIngestionRun()).resolves.toBeNull();
    expect(repository.findLatestRun).toHaveBeenCalledWith();
  });
});
