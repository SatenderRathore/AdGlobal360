import { PersistenceError } from '../../../../src/common/errors/index.js';
import { Prisma } from '../../../../src/generated/prisma/client.js';
import {
  escapeLikePattern,
  PrismaVehicleReadRepository,
} from '../../../../src/vehicles/infrastructure/persistence/prisma-vehicle-read.repository.js';

/** Captures the SQL text and bound values of tagged-template `$queryRaw` calls. */
function setup(rows: unknown[][] = [[], [{ total: 0 }]]) {
  const queue = [...rows];
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  const prisma = {
    // `$queryRaw` is a tag function: rebuild the statement the way Prisma does (nested fragments
    // flattened, every value a numbered parameter).
    $queryRaw: vi.fn((strings: TemplateStringsArray, ...params: unknown[]) => {
      const query = Prisma.sql(strings, ...params);
      statements.push({ sql: query.text.replace(/\s+/g, ' ').trim(), values: query.values });
      return Promise.resolve(queue.shift() ?? []);
    }),
    make: { findUnique: vi.fn() },
    vehicleType: { findMany: vi.fn() },
  };
  return { prisma, statements, repository: new PrismaVehicleReadRepository(prisma as never) };
}

describe('escapeLikePattern', () => {
  it('escapes LIKE wildcards and the escape character itself', () => {
    expect(escapeLikePattern('100%_\\')).toBe('100\\%\\_\\\\');
    expect(escapeLikePattern('Ford')).toBe('Ford');
  });
});

describe('PrismaVehicleReadRepository', () => {
  describe('listMakes', () => {
    it('reads one extra row to know about the next page, and counts separately', async () => {
      const rows = [1, 2, 3].map((makeId) => ({ makeId, makeName: `M${makeId}` }));
      const { repository, statements } = setup([rows, [{ total: 7 }]]);
      const slice = await repository.listMakes({ first: 2 });
      expect(slice).toEqual({ makes: rows.slice(0, 2), hasNextPage: true, totalCount: 7 });
      expect(statements).toHaveLength(2);
      expect(statements[0]).toEqual({
        sql: expect.stringContaining('ORDER BY m.id LIMIT $1::int'),
        values: [3],
      });
      expect(statements[0]?.sql).not.toContain('WHERE');
      expect(statements[1]?.sql).toContain('count(*)::int AS total FROM makes m');
    });

    it('has no next page when the extra row is missing', async () => {
      const { repository } = setup([[{ makeId: 1, makeName: 'A' }], [{ total: 1 }]]);
      expect(await repository.listMakes({ first: 2 })).toMatchObject({ hasNextPage: false });
    });

    it('applies the cursor to the page only, and the filters to both statements', async () => {
      const { repository, statements } = setup();
      await repository.listMakes({
        first: 10,
        afterMakeId: 440,
        nameContains: '50%_off',
        vehicleTypeId: 2,
      });
      const [page, count] = statements;
      expect(page?.sql).toContain("m.name ILIKE $1 ESCAPE '\\'");
      expect(page?.sql).toContain('l.vehicle_type_id = $2::int');
      expect(page?.sql).toContain('m.id > $3::int');
      expect(page?.values).toEqual(['%50\\%\\_off%', 2, 440, 11]);
      expect(count?.sql).toContain('ILIKE');
      expect(count?.sql).not.toContain('m.id >');
      expect(count?.values).toEqual(['%50\\%\\_off%', 2]);
    });

    it('keeps user text out of the SQL string', async () => {
      const { repository, statements } = setup();
      await repository.listMakes({ first: 1, nameContains: "x'; DROP TABLE makes; --" });
      expect(statements.every((s) => !s.sql.includes('DROP'))).toBe(true);
    });

    it('reports a zero total when the count returns nothing', async () => {
      const { repository } = setup([[], []]);
      expect(await repository.listMakes({ first: 1 })).toEqual({
        makes: [],
        hasNextPage: false,
        totalCount: 0,
      });
    });

    it('wraps database failures', async () => {
      const { repository, prisma } = setup();
      prisma.$queryRaw.mockRejectedValue(new Error('connection refused'));
      await expect(repository.listMakes({ first: 1 })).rejects.toBeInstanceOf(PersistenceError);
    });
  });

  describe('findMake', () => {
    it('maps the row, or returns null', async () => {
      const { repository, prisma } = setup();
      prisma.make.findUnique.mockResolvedValueOnce({ id: 440, name: 'ASTON MARTIN' });
      expect(await repository.findMake(440)).toEqual({ makeId: 440, makeName: 'ASTON MARTIN' });
      expect(prisma.make.findUnique).toHaveBeenCalledWith({
        where: { id: 440 },
        select: { id: true, name: true },
      });
      prisma.make.findUnique.mockResolvedValueOnce(null);
      expect(await repository.findMake(1)).toBeNull();
    });
  });

  describe('listVehicleTypes', () => {
    it('maps and orders by id', async () => {
      const { repository, prisma } = setup();
      prisma.vehicleType.findMany.mockResolvedValue([{ id: 2, name: 'Car' }]);
      expect(await repository.listVehicleTypes()).toEqual([{ typeId: 2, typeName: 'Car' }]);
      expect(prisma.vehicleType.findMany).toHaveBeenCalledWith({ orderBy: { id: 'asc' } });
    });
  });

  describe('findVehicleTypesByMakeIds', () => {
    it('uses one statement and groups the rows by make', async () => {
      const { repository, statements } = setup([
        [
          { makeId: 1, typeId: 2, typeName: 'Car' },
          { makeId: 1, typeId: 3, typeName: 'Truck' },
          { makeId: 5, typeId: 2, typeName: 'Car' },
        ],
      ]);
      const result = await repository.findVehicleTypesByMakeIds([1, 5, 9]);
      expect(statements).toHaveLength(1);
      expect(statements[0]?.sql).toContain('l.make_id = ANY($1::int[])');
      expect(statements[0]?.values).toEqual([[1, 5, 9]]);
      expect(result.get(1)).toEqual([
        { typeId: 2, typeName: 'Car' },
        { typeId: 3, typeName: 'Truck' },
      ]);
      expect(result.get(5)).toEqual([{ typeId: 2, typeName: 'Car' }]);
      expect(result.has(9)).toBe(false);
    });

    it('skips the database for an empty batch', async () => {
      const { repository, prisma } = setup();
      expect((await repository.findVehicleTypesByMakeIds([])).size).toBe(0);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });
  });
});
