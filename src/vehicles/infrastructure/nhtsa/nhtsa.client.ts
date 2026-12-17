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
  /** Without a trailing slash (the config layer strips it). */
  readonly baseUrl: string;
  readonly makesPath: string;
  /** Must contain `{makeId}`. */
  readonly vehicleTypesPath: string;
  readonly timeoutMs: number;
  readonly retry: RetryPolicy;
  readonly userAgent: string;
}

/** The two pino methods the client uses; pino's `Logger` and nestjs-pino's `PinoLogger` fit. */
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

/**
 * NHTSA vPIC adapter for `VehicleSourcePort`: HTTP GET with a per-attempt timeout and retries
 * (full jitter, `Retry-After`), then the pure domain parsers turn the XML into validated records.
 *
 * Only transport failures and 408/429/5xx are retried. Parse and validation errors are not:
 * repeating the same request would return the same bad document.
 *
 * Logging: one `warn` per retry and one `debug` per completed request. A final failure is thrown,
 * not logged, so the caller (the ingestion run) logs it once with its own context.
 */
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
    // Parsing here surfaces a bad base URL at startup, not on the first ingestion.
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

  /** The URL for one make's vehicle types. */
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
