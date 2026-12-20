import { PrismaService } from '../../src/database/prisma.service.js';
import { PrismaVehicleReadRepository } from '../../src/vehicles/infrastructure/persistence/prisma-vehicle-read.repository.js';
import { startMigratedPostgres, type TestDatabase } from '../helpers/postgres.js';

describe('PrismaVehicleReadRepository (real PostgreSQL)', () => {
  let db: TestDatabase;
  let prisma: PrismaService;
  let repo: PrismaVehicleReadRepository;

  beforeAll(async () => {
    db = await startMigratedPostgres();
    prisma = new PrismaService({ url: db.url, poolSize: 5 });
    repo = new PrismaVehicleReadRepository(prisma);
    await prisma.$executeRaw`
      INSERT INTO vehicle_types (id, name) VALUES (2, 'Passenger Car'), (3, 'Truck'), (5, 'Trailer')`;
    await prisma.$executeRaw`
      INSERT INTO makes (id, name) VALUES
        (1, 'Ford'), (2, '100% Cotton_Cars'), (3, 'ASTON MARTIN'), (4, 'Fordson'), (5, 'Make 50xoff')`;
    await prisma.$executeRaw`
      INSERT INTO make_vehicle_types (make_id, vehicle_type_id)
      VALUES (1, 2), (1, 3), (3, 2), (3, 5), (4, 3)`;
  }, 180_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await db?.stop();
  });

  it('pages by keyset, and reports the total independent of the page', async () => {
    const first = await repo.listMakes({ first: 2 });
    expect(first.makes.map((m) => m.makeId)).toEqual([1, 2]);
    expect(first).toMatchObject({ hasNextPage: true, totalCount: 5 });
    const last = await repo.listMakes({ first: 2, afterMakeId: 4 });
    expect(last.makes.map((m) => m.makeId)).toEqual([5]);
    expect(last).toMatchObject({ hasNextPage: false, totalCount: 5 });
  });

  it('matches names case-insensitively, and wildcards literally', async () => {
    const ids = async (nameContains: string) =>
      (await repo.listMakes({ first: 10, nameContains })).makes.map((m) => m.makeId);
    expect(await ids('FORD')).toEqual([1, 4]);
    expect(await ids('100%')).toEqual([2]);
    expect(await ids('%')).toEqual([2]);
    expect(await ids('50%off')).toEqual([]);
    expect(await ids('n_c')).toEqual([2]);
    expect(await ids("x'; DROP TABLE makes; --")).toEqual([]);
  });

  it('filters by vehicle type, alone and with a name', async () => {
    expect(
      (await repo.listMakes({ first: 10, vehicleTypeId: 2 })).makes.map((m) => m.makeId),
    ).toEqual([1, 3]);
    const both = await repo.listMakes({ first: 10, vehicleTypeId: 2, nameContains: 'aston' });
    expect(both.makes.map((m) => m.makeId)).toEqual([3]);
    expect(both.totalCount).toBe(1);
  });

  it('finds one make, or null', async () => {
    expect(await repo.findMake(3)).toEqual({ makeId: 3, makeName: 'ASTON MARTIN' });
    expect(await repo.findMake(999)).toBeNull();
  });

  it('lists vehicle types ordered by id', async () => {
    expect((await repo.listVehicleTypes()).map((t) => t.typeId)).toEqual([2, 3, 5]);
  });

  it('loads the types of many makes in one batch, ordered by type id', async () => {
    const byMake = await repo.findVehicleTypesByMakeIds([3, 1, 2, 99]);
    expect(byMake.get(1)?.map((t) => t.typeId)).toEqual([2, 3]);
    expect(byMake.get(3)?.map((t) => t.typeId)).toEqual([2, 5]);
    expect(byMake.has(2)).toBe(false);
    expect(byMake.has(99)).toBe(false);
  });
});
