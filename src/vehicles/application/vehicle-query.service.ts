import { InvalidInputError } from '../../common/errors/index.js';
import type { AppConfigService } from '../../config/index.js';
import type { IngestionRun } from '../domain/ingestion-run.js';
import type { Make, VehicleType } from '../domain/models.js';
import type { VehicleReadPort } from '../domain/ports/vehicle-read.port.js';
import type { VehicleRepositoryPort } from '../domain/ports/vehicle-repository.port.js';
import { decodeCursor, encodeCursor } from './cursor.js';

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_NAME_FILTER_LENGTH = 100;
/** Largest value of a Postgres `integer`; the ids are `int4` columns. */
const MAX_INT = 2_147_483_647;

export interface MakesArgs {
  readonly first?: number;
  readonly after?: string;
  readonly filter?: {
    readonly nameContains?: string | null;
    readonly vehicleTypeId?: number | null;
  };
}

export interface MakesPage {
  readonly items: readonly Make[];
  readonly totalCount: number;
  readonly pageInfo: { readonly hasNextPage: boolean; readonly endCursor: string | null };
}

/**
 * The API's read use cases: validates input (`InvalidInputError` → `BAD_USER_INPUT`), turns
 * cursors into keys and back, and leaves the queries to `VehicleReadPort`.
 */
export class VehicleQueryService {
  constructor(
    private readonly reader: VehicleReadPort,
    private readonly repository: Pick<VehicleRepositoryPort, 'findLatestRun'>,
    private readonly config: Pick<AppConfigService, 'graphql'>,
  ) {}

  async makes(args: MakesArgs = {}): Promise<MakesPage> {
    const first = this.validatePageSize(args.first ?? DEFAULT_PAGE_SIZE);
    const afterMakeId = args.after == null ? undefined : decodeCursor(args.after);
    const nameContains = this.validateName(args.filter?.nameContains);
    const vehicleTypeId = validateId('vehicleTypeId', args.filter?.vehicleTypeId);

    const slice = await this.reader.listMakes({
      first,
      ...(afterMakeId === undefined ? {} : { afterMakeId }),
      ...(nameContains === undefined ? {} : { nameContains }),
      ...(vehicleTypeId === undefined ? {} : { vehicleTypeId }),
    });
    const last = slice.makes.at(-1);
    return {
      items: slice.makes,
      totalCount: slice.totalCount,
      pageInfo: {
        hasNextPage: slice.hasNextPage,
        endCursor: last === undefined ? null : encodeCursor(last.makeId),
      },
    };
  }

  /** `null` for an unknown make: not-found is data, not an error. */
  make(makeId: number): Promise<Make | null> {
    // An out-of-range id can't exist, and must not reach an `int4` parameter.
    if (!Number.isInteger(makeId) || makeId < 1 || makeId > MAX_INT) return Promise.resolve(null);
    return this.reader.findMake(makeId);
  }

  vehicleTypes(): Promise<readonly VehicleType[]> {
    return this.reader.listVehicleTypes();
  }

  latestIngestionRun(): Promise<IngestionRun | null> {
    return this.repository.findLatestRun();
  }

  private validatePageSize(first: number): number {
    const max = this.config.graphql.maxPageSize;
    if (!Number.isInteger(first) || first < 1 || first > max) {
      throw new InvalidInputError(`first must be an integer between 1 and ${max}`, {
        argument: 'first',
      });
    }
    return first;
  }

  private validateName(value: string | null | undefined): string | undefined {
    const name = value?.trim();
    if (name === undefined || name === '') return undefined;
    if (name.length > MAX_NAME_FILTER_LENGTH) {
      throw new InvalidInputError(
        `filter.nameContains must be at most ${MAX_NAME_FILTER_LENGTH} characters`,
        { argument: 'filter.nameContains' },
      );
    }
    return name;
  }
}

function validateId(argument: string, value: number | null | undefined): number | undefined {
  if (value == null) return undefined;
  if (!Number.isInteger(value) || value < 1 || value > MAX_INT) {
    throw new InvalidInputError(`filter.${argument} must be a positive integer`, {
      argument: `filter.${argument}`,
    });
  }
  return value;
}
