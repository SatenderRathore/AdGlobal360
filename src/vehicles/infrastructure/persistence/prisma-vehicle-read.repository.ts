import { toPersistenceError } from '../../../database/persistence-errors.js';
import type { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { Make, VehicleType } from '../../domain/models.js';
import type {
  MakePageQuery,
  MakePageSlice,
  VehicleReadPort,
} from '../../domain/ports/vehicle-read.port.js';

/** Escapes `\`, `%` and `_` so user text is matched literally by `ILIKE ... ESCAPE '\'`. */
export function escapeLikePattern(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&');
}

/**
 * `VehicleReadPort` on PostgreSQL. Raw SQL, so each read is exactly the statement the roadmap
 * describes (keyset page, `ILIKE` served by the trigram index, one batched types query) and
 * user text is always a bound parameter, never part of the SQL string.
 */
export class PrismaVehicleReadRepository implements VehicleReadPort {
  constructor(private readonly prisma: PrismaService) {}

  listMakes(query: MakePageQuery): Promise<MakePageSlice> {
    return this.execute('listMakes', async () => {
      const filters = [
        ...(query.nameContains === undefined
          ? []
          : [Prisma.sql`m.name ILIKE ${`%${escapeLikePattern(query.nameContains)}%`} ESCAPE '\\'`]),
        ...(query.vehicleTypeId === undefined
          ? []
          : [
              Prisma.sql`EXISTS (
                SELECT 1 FROM make_vehicle_types l
                WHERE l.make_id = m.id AND l.vehicle_type_id = ${query.vehicleTypeId}::int)`,
            ]),
      ];
      const matching = whereClause(filters);
      const page = whereClause(
        query.afterMakeId === undefined
          ? filters
          : [...filters, Prisma.sql`m.id > ${query.afterMakeId}::int`],
      );

      // One extra row tells whether another page exists, without a second query.
      const [rows, counts] = await Promise.all([
        this.prisma.$queryRaw<Array<{ makeId: number; makeName: string }>>`
          SELECT m.id AS "makeId", m.name AS "makeName" FROM makes m
          ${page} ORDER BY m.id LIMIT ${query.first + 1}::int`,
        this.prisma.$queryRaw<Array<{ total: number }>>`
          SELECT count(*)::int AS total FROM makes m ${matching}`,
      ]);
      return {
        makes: rows.slice(0, query.first),
        hasNextPage: rows.length > query.first,
        totalCount: counts[0]?.total ?? 0,
      };
    });
  }

  findMake(makeId: number): Promise<Make | null> {
    return this.execute('findMake', async () => {
      const make = await this.prisma.make.findUnique({
        where: { id: makeId },
        select: { id: true, name: true },
      });
      return make === null ? null : { makeId: make.id, makeName: make.name };
    });
  }

  listVehicleTypes(): Promise<readonly VehicleType[]> {
    return this.execute('listVehicleTypes', async () => {
      const types = await this.prisma.vehicleType.findMany({ orderBy: { id: 'asc' } });
      return types.map((type): VehicleType => ({ typeId: type.id, typeName: type.name }));
    });
  }

  findVehicleTypesByMakeIds(
    makeIds: readonly number[],
  ): Promise<ReadonlyMap<number, readonly VehicleType[]>> {
    return this.execute('findVehicleTypesByMakeIds', async () => {
      const grouped = new Map<number, VehicleType[]>();
      if (makeIds.length === 0) return grouped;
      const rows = await this.prisma.$queryRaw<
        Array<{ makeId: number; typeId: number; typeName: string }>
      >`
        SELECT l.make_id AS "makeId", t.id AS "typeId", t.name AS "typeName"
        FROM make_vehicle_types l
        JOIN vehicle_types t ON t.id = l.vehicle_type_id
        WHERE l.make_id = ANY(${[...makeIds]}::int[])
        ORDER BY l.make_id, t.id`;
      for (const { makeId, typeId, typeName } of rows) {
        const types = grouped.get(makeId) ?? [];
        types.push({ typeId, typeName });
        grouped.set(makeId, types);
      }
      return grouped;
    });
  }

  private async execute<T>(operation: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      throw toPersistenceError(error, operation);
    }
  }
}

function whereClause(conditions: readonly Prisma.Sql[]): Prisma.Sql {
  return conditions.length === 0
    ? Prisma.empty
    : Prisma.sql`WHERE ${Prisma.join([...conditions], ' AND ')}`;
}
