import { AppError, HttpStatusError } from '../../../common/errors/index.js';
import type { Make, ParseOutcome, VehicleType } from '../../domain/models.js';
import type {
  SourceCallOptions,
  VehicleSourcePort,
} from '../../domain/ports/vehicle-source.port.js';
import { parseMakesXml } from '../../domain/transform/parse-makes.js';
import { parseVehicleTypesXml } from '../../domain/transform/parse-vehicle-types.js';
import { type FetchFn, fetchText } from '../http/fetch-text.js';
import { type RetryPolicy, type Sleep, withRetry } from '../http/retry.js';

export interface NhtsaClientOptions {
  readonly baseUrl: string;
  readonly makesPath: string;
  readonly vehicleTypesPath: string;
  readonly timeoutMs: number;
  readonly retry: RetryPolicy;
  readonly userAgent: string;
}

export interface ClientLogger {
  debug(details: Record<string, unknown>, message: string): void;
  warn(details: Record<string, unknown>, message: string): void;
}

export interface NhtsaClientDependencies {
  readonly fetch?: FetchFn;
  readonly logger?: ClientLogger;
  readonly sleep?: Sleep;
  readonly random?: () => number;
}

type Operation =
  { readonly operation: 'makes' } | { readonly operation: 'vehicleTypes'; readonly makeId: number };

const SILENT: ClientLogger = { debug: () => undefined, warn: () => undefined };

export class NhtsaClient implements VehicleSourcePort {
  private readonly makesUrl: URL;
  private readonly headers: Readonly<Record<string, string>>;
  private readonly logger: ClientLogger;

  constructor(
    private readonly options: NhtsaClientOptions,
    private readonly deps: NhtsaClientDependencies = {},
  ) {
    if (!options.vehicleTypesPath.includes('{makeId}')) {
      throw new Error('vehicleTypesPath must contain the {makeId} placeholder');
    }
    this.makesUrl = new URL(options.baseUrl + options.makesPath);
    this.headers = { accept: 'application/xml, text/xml', 'user-agent': options.userAgent };
    this.logger = deps.logger ?? SILENT;
  }

  async fetchMakes(options: SourceCallOptions = {}): Promise<ParseOutcome<Make>> {
    const xml = await this.getXml(this.makesUrl, { operation: 'makes' }, options.signal);
    return parseMakesXml(xml);
  }

  async fetchVehicleTypes(
    makeId: number,
    options: SourceCallOptions = {},
  ): Promise<ParseOutcome<VehicleType>> {
    const url = this.vehicleTypesUrl(makeId);
    const xml = await this.getXml(url, { operation: 'vehicleTypes', makeId }, options.signal);
    return parseVehicleTypesXml(xml, makeId);
  }

  vehicleTypesUrl(makeId: number): URL {
    if (!Number.isSafeInteger(makeId) || makeId < 1) {
      throw new RangeError(`makeId must be a positive integer, got ${makeId}`);
    }
    const path = this.options.vehicleTypesPath.replace('{makeId}', String(makeId));
    return new URL(this.options.baseUrl + path);
  }

  private async getXml(
    url: URL,
    operation: Operation,
    signal: AbortSignal | undefined,
  ): Promise<string> {
    const startedAt = performance.now();
    let attempts = 0;
    const response = await withRetry(
      (attempt) => {
        attempts = attempt;
        return fetchText(url, {
          timeoutMs: this.options.timeoutMs,
          headers: this.headers,
          signal,
          fetch: this.deps.fetch,
        });
      },
      {
        ...this.options.retry,
        isRetryable: (error): error is AppError => error instanceof AppError && error.retryable,
        retryAfterMs: (error) =>
          error instanceof HttpStatusError ? error.retryAfterMs : undefined,
        onRetry: ({ attempt, delayMs, error }) => {
          this.logger.warn(
            {
              event: 'nhtsa.request.retry',
              ...operation,
              attempt,
              maxRetries: this.options.retry.maxRetries,
              delayMs,
              err: error.toLog(),
            },
            'NHTSA request failed, retrying',
          );
        },
        signal,
        sleep: this.deps.sleep,
        random: this.deps.random,
      },
    );
    this.logger.debug(
      {
        event: 'nhtsa.request',
        ...operation,
        status: response.status,
        attempts,
        bodyLength: response.body.length,
        durationMs: Math.round(performance.now() - startedAt),
      },
      'NHTSA request completed',
    );
    return response.body;
  }
}
