import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Options } from 'pino-http';
import { loadConfig } from '../../../src/config/index.js';
import {
  basePinoOptions,
  buildLoggerParams,
  REDACT_PATHS,
} from '../../../src/logging/logger-options.js';

const DATABASE_URL = 'postgresql://u:p@localhost:5432/db';
const META = { service: 'svc', version: '1.2.3' };

function httpOptions(env: Record<string, string> = {}): Options {
  const params = buildLoggerParams(loadConfig({ DATABASE_URL, ...env }), META);
  return params.pinoHttp as Options;
}

const req = (url: string) => ({ url }) as IncomingMessage;
const res = (statusCode: number) => ({ statusCode }) as ServerResponse;

describe('basePinoOptions', () => {
  it('produces ISO timestamps, level labels, metadata and redaction', () => {
    const options = basePinoOptions({ ...META, env: 'production' }, 'warn');
    expect(options.level).toBe('warn');
    expect(options.base).toMatchObject({ service: 'svc', version: '1.2.3', env: 'production' });
    expect(options.formatters?.level?.('info', 30)).toEqual({ level: 'info' });
    expect(options.redact).toEqual({ paths: REDACT_PATHS, censor: '[REDACTED]' });
  });
});

describe('buildLoggerParams', () => {
  it('uses JSON output in production and pretty output only when enabled', () => {
    expect(httpOptions({ NODE_ENV: 'production' }).transport).toBeUndefined();
    expect(httpOptions({ NODE_ENV: 'development' }).transport).toMatchObject({
      target: 'pino-pretty',
    });
  });

  it('takes the level and environment from config', () => {
    const options = httpOptions({ NODE_ENV: 'production', LOG_LEVEL: 'error' });
    expect(options.level).toBe('error');
    expect(options.base).toMatchObject({ env: 'production' });
  });

  it('does not log health probes, with or without a query string', () => {
    const ignore = (httpOptions().autoLogging as { ignore: (r: IncomingMessage) => boolean })
      .ignore;
    expect(ignore(req('/health'))).toBe(true);
    expect(ignore(req('/ready?verbose=1'))).toBe(true);
    expect(ignore(req('/graphql'))).toBe(false);
    expect(ignore({} as IncomingMessage)).toBe(false);
  });

  it('maps response status to log level', () => {
    const level = httpOptions().customLogLevel!;
    expect(level(req('/'), res(200), undefined)).toBe('info');
    expect(level(req('/'), res(404), undefined)).toBe('warn');
    expect(level(req('/'), res(503), undefined)).toBe('error');
    expect(level(req('/'), res(200), new Error('boom'))).toBe('error');
  });

  it('logs only id, method and url of requests and the status of responses', () => {
    const serializers = httpOptions().serializers as Record<string, (value: unknown) => unknown>;
    expect(
      serializers['req']!({
        id: 'r1',
        method: 'GET',
        url: '/x',
        headers: { authorization: 'secret' },
      }),
    ).toEqual({ id: 'r1', method: 'GET', url: '/x' });
    expect(serializers['res']!({ statusCode: 201, headers: {} })).toEqual({ statusCode: 201 });
  });
});
