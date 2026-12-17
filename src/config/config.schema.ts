import { z } from 'zod';

export const NODE_ENVS = ['development', 'test', 'production'] as const;
export type NodeEnv = (typeof NODE_ENVS)[number];

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/**
 * Defaults, written exactly as environment variables would be, so that defaults go through
 * the same parsing and validation as real input, and docs/configuration.md mirrors this table.
 *
 * Production defaults are the safe ones (developer conveniences off); the other
 * environments opt in to conveniences in `ENVIRONMENT_DEFAULTS` below.
 */
export const BASE_DEFAULTS = {
  PORT: '3000',
  LOG_LEVEL: 'info',
  LOG_PRETTY: 'false',
  DATABASE_POOL_SIZE: '10',
  NHTSA_BASE_URL: 'https://vpic.nhtsa.dot.gov/api/vehicles',
  NHTSA_MAKES_PATH: '/getallmakes?format=XML',
  NHTSA_VEHICLE_TYPES_PATH: '/GetVehicleTypesForMakeId/{makeId}?format=xml',
  HTTP_TIMEOUT_MS: '10000',
  HTTP_MAX_RETRIES: '3',
  HTTP_RETRY_BASE_DELAY_MS: '500',
  HTTP_RETRY_MAX_DELAY_MS: '8000',
  INGESTION_CONCURRENCY: '10',
  INGESTION_MAX_FAILURE_RATIO: '0.02',
  INGESTION_BREAKER_THRESHOLD: '25',
  INGESTION_MAKES_LIMIT: '0',
  INGESTION_STALE_AFTER_HOURS: '24',
  INGESTION_CRON: '0 3 * * *',
  FEATURE_INGEST_ON_STARTUP: 'true',
  FEATURE_SCHEDULED_INGESTION: 'false',
  FEATURE_INGESTION_MUTATION: 'false',
  GRAPHQL_PLAYGROUND: 'false',
  GRAPHQL_INTROSPECTION: 'false',
  GRAPHQL_MAX_PAGE_SIZE: '500',
  SHUTDOWN_TIMEOUT_MS: '10000',
} as const satisfies Record<string, string>;

type DefaultableKey = keyof typeof BASE_DEFAULTS;

export const ENVIRONMENT_DEFAULTS: Readonly<
  Record<NodeEnv, Readonly<Partial<Record<DefaultableKey, string>>>>
> = {
  development: {
    LOG_LEVEL: 'debug',
    LOG_PRETTY: 'true',
    FEATURE_INGESTION_MUTATION: 'true',
    GRAPHQL_PLAYGROUND: 'true',
    GRAPHQL_INTROSPECTION: 'true',
  },
  test: {
    LOG_LEVEL: 'silent',
    FEATURE_INGEST_ON_STARTUP: 'false',
    GRAPHQL_INTROSPECTION: 'true',
  },
  production: {},
};

const integer = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const flag = () => z.stringbool();

/** Validates the flat environment (strings in, typed values out). Unknown variables are ignored. */
export const envSchema = z
  .object({
    NODE_ENV: z.enum(NODE_ENVS),
    PORT: integer(1, 65_535),
    LOG_LEVEL: z.enum(LOG_LEVELS),
    LOG_PRETTY: flag(),

    DATABASE_URL: z
      .string({ error: 'is required' })
      .regex(/^postgres(ql)?:\/\/\S+$/, 'must be a postgres:// or postgresql:// connection URL'),
    DATABASE_POOL_SIZE: integer(1, 100),

    NHTSA_BASE_URL: z.url({ protocol: /^https?$/, error: 'must be an http(s) URL' }),
    NHTSA_MAKES_PATH: z.string().startsWith('/', 'must start with "/"'),
    NHTSA_VEHICLE_TYPES_PATH: z
      .string()
      .startsWith('/', 'must start with "/"')
      .includes('{makeId}', { error: 'must contain the {makeId} placeholder' }),

    HTTP_TIMEOUT_MS: integer(100, 120_000),
    HTTP_MAX_RETRIES: integer(0, 10),
    HTTP_RETRY_BASE_DELAY_MS: integer(0, 60_000),
    HTTP_RETRY_MAX_DELAY_MS: integer(0, 300_000),

    INGESTION_CONCURRENCY: integer(1, 50),
    INGESTION_MAX_FAILURE_RATIO: z.coerce.number().min(0).max(1),
    INGESTION_BREAKER_THRESHOLD: integer(1, 100_000),
    INGESTION_MAKES_LIMIT: integer(0, 1_000_000),
    INGESTION_STALE_AFTER_HOURS: z.coerce
      .number()
      .min(0)
      .max(24 * 365),
    INGESTION_CRON: z
      .string()
      .regex(/^\S+(\s+\S+){4,5}$/, 'must be a 5- or 6-field cron expression'),

    FEATURE_INGEST_ON_STARTUP: flag(),
    FEATURE_SCHEDULED_INGESTION: flag(),
    FEATURE_INGESTION_MUTATION: flag(),
    ADMIN_API_KEY: z.string().min(16, 'must be at least 16 characters').optional(),

    GRAPHQL_PLAYGROUND: flag(),
    GRAPHQL_INTROSPECTION: flag(),
    GRAPHQL_MAX_PAGE_SIZE: integer(1, 1_000),

    SHUTDOWN_TIMEOUT_MS: integer(1_000, 120_000),
  })
  .superRefine((env, ctx) => {
    if (env.HTTP_RETRY_BASE_DELAY_MS > env.HTTP_RETRY_MAX_DELAY_MS) {
      ctx.addIssue({
        code: 'custom',
        path: ['HTTP_RETRY_BASE_DELAY_MS'],
        message: 'must be less than or equal to HTTP_RETRY_MAX_DELAY_MS',
      });
    }
    if (env.NODE_ENV !== 'production') return;
    if (env.LOG_PRETTY) {
      ctx.addIssue({
        code: 'custom',
        path: ['LOG_PRETTY'],
        message: 'must be false in production (JSON logs; pino-pretty is a dev dependency)',
      });
    }
    if (env.FEATURE_INGESTION_MUTATION && env.ADMIN_API_KEY === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['ADMIN_API_KEY'],
        message: 'is required in production when FEATURE_INGESTION_MUTATION is enabled',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

/** Groups the flat, validated environment into the shape the application consumes. */
export function toAppConfig(env: Env) {
  return {
    env: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    http: { port: env.PORT },
    log: { level: env.LOG_LEVEL, pretty: env.LOG_PRETTY },
    database: { url: env.DATABASE_URL, poolSize: env.DATABASE_POOL_SIZE },
    nhtsa: {
      baseUrl: env.NHTSA_BASE_URL.replace(/\/+$/, ''),
      makesPath: env.NHTSA_MAKES_PATH,
      vehicleTypesPath: env.NHTSA_VEHICLE_TYPES_PATH,
    },
    httpClient: {
      timeoutMs: env.HTTP_TIMEOUT_MS,
      maxRetries: env.HTTP_MAX_RETRIES,
      retryBaseDelayMs: env.HTTP_RETRY_BASE_DELAY_MS,
      retryMaxDelayMs: env.HTTP_RETRY_MAX_DELAY_MS,
    },
    ingestion: {
      concurrency: env.INGESTION_CONCURRENCY,
      maxFailureRatio: env.INGESTION_MAX_FAILURE_RATIO,
      breakerThreshold: env.INGESTION_BREAKER_THRESHOLD,
      makesLimit: env.INGESTION_MAKES_LIMIT,
      staleAfterHours: env.INGESTION_STALE_AFTER_HOURS,
      cron: env.INGESTION_CRON,
    },
    features: {
      ingestOnStartup: env.FEATURE_INGEST_ON_STARTUP,
      scheduledIngestion: env.FEATURE_SCHEDULED_INGESTION,
      ingestionMutation: env.FEATURE_INGESTION_MUTATION,
    },
    admin: { apiKey: env.ADMIN_API_KEY },
    graphql: {
      playground: env.GRAPHQL_PLAYGROUND,
      introspection: env.GRAPHQL_INTROSPECTION,
      maxPageSize: env.GRAPHQL_MAX_PAGE_SIZE,
    },
    shutdown: { timeoutMs: env.SHUTDOWN_TIMEOUT_MS },
  } as const;
}

/** The validated, immutable application configuration. */
export type AppConfig = ReturnType<typeof toAppConfig>;
