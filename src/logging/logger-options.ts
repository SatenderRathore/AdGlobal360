import { hostname } from 'node:os';
import type { Params } from 'nestjs-pino';
import { type LevelWithSilent, type LoggerOptions, stdTimeFunctions } from 'pino';
import type { AppConfig } from '../config/index.js';
import { genReqId } from './request-id.js';

export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  '*.password',
  '*.apiKey',
  '*.databaseUrl',
  '*.DATABASE_URL',
  '*.ADMIN_API_KEY',
];

const UNLOGGED_PATHS = new Set(['/health', '/ready']);

interface LogMeta {
  readonly service: string;
  readonly version: string;
  readonly env?: string;
}

export function basePinoOptions(meta: LogMeta, level: LevelWithSilent): LoggerOptions {
  return {
    level,
    base: {
      service: meta.service,
      version: meta.version,
      env: meta.env,
      pid: process.pid,
      hostname: hostname(),
    },
    timestamp: stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
  };
}

function pathOf(url: string | undefined): string {
  return (url ?? '').split('?')[0] ?? '';
}

export function buildLoggerParams(config: AppConfig, meta: Omit<LogMeta, 'env'>): Params {
  return {
    pinoHttp: {
      ...basePinoOptions({ ...meta, env: config.env }, config.log.level),
      genReqId,
      quietReqLogger: true,
      customAttributeKeys: { reqId: 'requestId' },
      autoLogging: { ignore: (req) => UNLOGGED_PATHS.has(pathOf(req.url)) },
      customLogLevel: (_req, res, error) => {
        if (error !== undefined || res.statusCode >= 500) return 'error';
        return res.statusCode >= 400 ? 'warn' : 'info';
      },
      serializers: {
        req: (req: { id?: unknown; method?: string; url?: string }) => ({
          id: req.id,
          method: req.method,
          url: req.url,
        }),
        res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
      },
      ...(config.log.pretty
        ? {
            transport: {
              target: 'pino-pretty',
              options: {
                singleLine: true,
                translateTime: 'SYS:HH:MM:ss.l',
                ignore: 'pid,hostname,service,version,env',
              },
            },
          }
        : {}),
    },
  };
}
