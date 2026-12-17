import { ConfigValidationError, type ValidationIssue } from '../../../src/common/errors/index.js';
import { AppConfigService, loadConfig } from '../../../src/config/index.js';
import { catchError } from '../../helpers/catch-error.js';

const DATABASE_URL = 'postgresql://vehicles:secret@localhost:5432/vehicles';

const load = (env: Record<string, string | undefined> = {}) => loadConfig({ DATABASE_URL, ...env });

function issuesOf(env: Record<string, string | undefined>): ValidationIssue[] {
  return [...catchError(() => loadConfig(env), ConfigValidationError).issues];
}

const pathsOf = (env: Record<string, string | undefined>) => issuesOf(env).map((i) => i.path);

describe('loadConfig', () => {
  describe('defaults per environment', () => {
    it('defaults to development with developer conveniences on', () => {
      const config = load();
      expect(config.env).toBe('development');
      expect(config.isProduction).toBe(false);
      expect(config.log).toEqual({ level: 'debug', pretty: true });
      expect(config.features.ingestionMutation).toBe(true);
      expect(config.graphql).toEqual({ playground: true, introspection: true, maxPageSize: 500 });
    });

    it('uses safe defaults in production', () => {
      const config = load({ NODE_ENV: 'production' });
      expect(config.isProduction).toBe(true);
      expect(config.log).toEqual({ level: 'info', pretty: false });
      expect(config.features).toEqual({
        ingestOnStartup: true,
        scheduledIngestion: false,
        ingestionMutation: false,
      });
      expect(config.graphql.playground).toBe(false);
      expect(config.graphql.introspection).toBe(false);
    });

    it('keeps tests quiet and side-effect free', () => {
      const config = load({ NODE_ENV: 'test' });
      expect(config.log.level).toBe('silent');
      expect(config.features.ingestOnStartup).toBe(false);
    });

    it('provides every documented default', () => {
      const config = load({ NODE_ENV: 'production' });
      expect(config.http.port).toBe(3000);
      expect(config.database).toEqual({ url: DATABASE_URL, poolSize: 10 });
      expect(config.nhtsa).toEqual({
        baseUrl: 'https://vpic.nhtsa.dot.gov/api/vehicles',
        makesPath: '/getallmakes?format=XML',
        vehicleTypesPath: '/GetVehicleTypesForMakeId/{makeId}?format=xml',
      });
      expect(config.httpClient).toEqual({
        timeoutMs: 10_000,
        maxRetries: 3,
        retryBaseDelayMs: 500,
        retryMaxDelayMs: 8_000,
      });
      expect(config.ingestion).toEqual({
        concurrency: 10,
        maxFailureRatio: 0.02,
        breakerThreshold: 25,
        makesLimit: 0,
        staleAfterHours: 24,
        cron: '0 3 * * *',
      });
      expect(config.admin.apiKey).toBeUndefined();
      expect(config.shutdown.timeoutMs).toBe(10_000);
    });
  });

  describe('parsing provided values', () => {
    it('coerces numbers and booleans and overrides defaults', () => {
      const config = load({
        PORT: '8080',
        LOG_PRETTY: 'no',
        FEATURE_SCHEDULED_INGESTION: 'YES',
        INGESTION_MAX_FAILURE_RATIO: '0.5',
        INGESTION_STALE_AFTER_HOURS: '1.5',
      });
      expect(config.http.port).toBe(8080);
      expect(config.log.pretty).toBe(false);
      expect(config.features.scheduledIngestion).toBe(true);
      expect(config.ingestion.maxFailureRatio).toBe(0.5);
      expect(config.ingestion.staleAfterHours).toBe(1.5);
    });

    it('treats blank values as unset', () => {
      expect(load({ PORT: '', LOG_LEVEL: '   ' }).http.port).toBe(3000);
      expect(load({ LOG_LEVEL: '   ' }).log.level).toBe('debug');
    });

    it('ignores unrelated variables', () => {
      expect(() => load({ HOME: '/home/app', PATH: '/usr/bin' })).not.toThrow();
    });

    it('normalizes a trailing slash on the API base URL', () => {
      expect(load({ NHTSA_BASE_URL: 'https://example.test/api//' }).nhtsa.baseUrl).toBe(
        'https://example.test/api',
      );
    });

    it('accepts both postgres:// and postgresql:// URLs', () => {
      expect(load({ DATABASE_URL: 'postgres://u:p@db:5432/x' }).database.url).toBe(
        'postgres://u:p@db:5432/x',
      );
    });
  });

  describe('validation', () => {
    it('rejects an unknown NODE_ENV', () => {
      expect(issuesOf({ NODE_ENV: 'staging', DATABASE_URL })).toEqual([
        { path: 'NODE_ENV', message: 'must be one of: development, test, production' },
      ]);
    });

    it('requires a postgres DATABASE_URL', () => {
      expect(issuesOf({})).toEqual([{ path: 'DATABASE_URL', message: 'is required' }]);
      expect(pathsOf({ DATABASE_URL: 'mysql://u:p@db/x' })).toEqual(['DATABASE_URL']);
    });

    it('reports every invalid field at once', () => {
      expect(
        pathsOf({ DATABASE_URL, PORT: 'abc', HTTP_MAX_RETRIES: '-1', LOG_LEVEL: 'loud' }),
      ).toEqual(['PORT', 'LOG_LEVEL', 'HTTP_MAX_RETRIES']);
    });

    it.each([
      ['PORT', '70000'],
      ['PORT', '3000.5'],
      ['LOG_PRETTY', 'maybe'],
      ['NHTSA_BASE_URL', 'ftp://vpic.example'],
      ['NHTSA_BASE_URL', 'not a url'],
      ['NHTSA_MAKES_PATH', 'getallmakes'],
      ['NHTSA_VEHICLE_TYPES_PATH', '/GetVehicleTypesForMakeId/440'],
      ['NHTSA_VEHICLE_TYPES_PATH', 'GetVehicleTypesForMakeId/{makeId}'],
      ['HTTP_TIMEOUT_MS', '50'],
      ['INGESTION_CONCURRENCY', '0'],
      ['INGESTION_CONCURRENCY', '51'],
      ['INGESTION_MAX_FAILURE_RATIO', '1.5'],
      ['INGESTION_CRON', 'every day'],
      ['ADMIN_API_KEY', 'too-short'],
      ['GRAPHQL_MAX_PAGE_SIZE', '5000'],
      ['SHUTDOWN_TIMEOUT_MS', '10'],
    ])('rejects %s=%s', (name, value) => {
      expect(pathsOf({ DATABASE_URL, [name]: value })).toEqual([name]);
    });

    it('requires the retry base delay to be at most the max delay', () => {
      expect(
        issuesOf({
          DATABASE_URL,
          HTTP_RETRY_BASE_DELAY_MS: '9000',
          HTTP_RETRY_MAX_DELAY_MS: '8000',
        }),
      ).toEqual([
        {
          path: 'HTTP_RETRY_BASE_DELAY_MS',
          message: 'must be less than or equal to HTTP_RETRY_MAX_DELAY_MS',
        },
      ]);
    });

    describe('production rules', () => {
      const prod = { NODE_ENV: 'production', DATABASE_URL };

      it('forbids pretty logs', () => {
        expect(pathsOf({ ...prod, LOG_PRETTY: 'true' })).toEqual(['LOG_PRETTY']);
      });

      it('requires an admin key when the ingestion mutation is enabled', () => {
        expect(pathsOf({ ...prod, FEATURE_INGESTION_MUTATION: 'true' })).toEqual(['ADMIN_API_KEY']);
        const config = load({
          ...prod,
          FEATURE_INGESTION_MUTATION: 'true',
          ADMIN_API_KEY: 'a-long-enough-admin-key',
        });
        expect(config.admin.apiKey).toBe('a-long-enough-admin-key');
      });

      it('does not apply production rules elsewhere', () => {
        expect(() => load({ NODE_ENV: 'development', LOG_PRETTY: 'true' })).not.toThrow();
      });
    });

    it('never echoes values (they may be secrets) in the error', () => {
      const error = catchError(
        () =>
          loadConfig({
            DATABASE_URL: 'mysql://admin:hunter2-secret@db/x',
            ADMIN_API_KEY: 'short-secret',
          }),
        ConfigValidationError,
      );
      const serialized = JSON.stringify(error.toLog());
      expect(serialized).not.toContain('hunter2-secret');
      expect(serialized).not.toContain('short-secret');
      expect(error.message).toMatch(/^Invalid configuration:\n {2}- DATABASE_URL: /);
    });
  });

  it('returns a deeply frozen object', () => {
    const config = load();
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.http)).toBe(true);
    expect(() => {
      (config.http as { port: number }).port = 1;
    }).toThrow(TypeError);
  });
});

describe('AppConfigService', () => {
  it('exposes every config section through typed getters', () => {
    const config = load();
    const service = new AppConfigService(config);
    expect(service.all).toBe(config);
    expect(service.env).toBe(config.env);
    expect(service.isProduction).toBe(config.isProduction);
    expect(service.http).toBe(config.http);
    expect(service.log).toBe(config.log);
    expect(service.database).toBe(config.database);
    expect(service.nhtsa).toBe(config.nhtsa);
    expect(service.httpClient).toBe(config.httpClient);
    expect(service.ingestion).toBe(config.ingestion);
    expect(service.features).toBe(config.features);
    expect(service.admin).toBe(config.admin);
    expect(service.graphql).toBe(config.graphql);
    expect(service.shutdown).toBe(config.shutdown);
  });
});
