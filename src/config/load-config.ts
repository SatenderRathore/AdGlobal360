import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { z } from 'zod';
import { ConfigValidationError, toValidationIssues } from '../common/errors/index.js';
import {
  type AppConfig,
  BASE_DEFAULTS,
  ENVIRONMENT_DEFAULTS,
  envSchema,
  NODE_ENVS,
  type NodeEnv,
  toAppConfig,
} from './config.schema.js';

type RawEnv = Readonly<Record<string, string | undefined>>;
type FileReader = (path: string) => string | undefined;

/**
 * Env files for an environment, highest precedence first. Production reads none:
 * there, configuration comes only from real environment variables (12-factor).
 * Tests skip `.env.local` so a developer's local overrides cannot leak into them.
 */
export function envFilePaths(nodeEnv: NodeEnv, cwd: string): string[] {
  if (nodeEnv === 'production') return [];
  const names = [
    `.env.${nodeEnv}.local`,
    `.env.${nodeEnv}`,
    ...(nodeEnv === 'test' ? [] : ['.env.local']),
    '.env',
  ];
  return names.map((name) => join(cwd, name));
}

/** Reads and merges env files; a variable defined in several files keeps its first value. */
export function readEnvFiles(
  paths: readonly string[],
  readFile: FileReader,
): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const path of paths) {
    const content = readFile(path);
    if (content === undefined) continue;
    for (const [key, value] of Object.entries(parseEnv(content))) {
      if (!(key in merged) && value !== undefined) merged[key] = value;
    }
  }
  return merged;
}

/** Blank values (`PORT=`) mean "not set", so they fall back to the next source or default. */
function withoutBlanks(env: RawEnv): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== '',
    ),
  );
}

function parseNodeEnv(value: string | undefined): NodeEnv {
  const result = z.enum(NODE_ENVS).default('development').safeParse(value);
  if (!result.success) {
    throw new ConfigValidationError([
      { path: 'NODE_ENV', message: `must be one of: ${NODE_ENVS.join(', ')}` },
    ]);
  }
  return result.data;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

/**
 * Validates raw variables against the schema, after applying base and per-environment
 * defaults. Pure: no file or process access, so every rule is unit-testable.
 *
 * @throws ConfigValidationError listing every invalid variable (paths and messages, never values).
 *   Cross-field rules (e.g. production-only requirements) are checked once the fields themselves are valid.
 */
export function loadConfig(raw: RawEnv): AppConfig {
  const provided = withoutBlanks(raw);
  const nodeEnv = parseNodeEnv(provided['NODE_ENV']);
  const input = {
    ...BASE_DEFAULTS,
    ...ENVIRONMENT_DEFAULTS[nodeEnv],
    ...provided,
    NODE_ENV: nodeEnv,
  };
  const result = envSchema.safeParse(input);
  if (!result.success) {
    throw new ConfigValidationError(toValidationIssues(result.error.issues));
  }
  return deepFreeze(toAppConfig(result.data));
}

const readIfExists: FileReader = (path) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
};

/**
 * Entry point used by `main.ts`, before the Nest container is built:
 * precedence is real environment variables > env files > per-environment defaults > base defaults.
 */
export function loadConfigFromEnvironment(
  env: RawEnv = process.env,
  cwd: string = process.cwd(),
  readFile: FileReader = readIfExists,
): AppConfig {
  const realEnv = withoutBlanks(env);
  const nodeEnv = parseNodeEnv(realEnv['NODE_ENV']);
  const fromFiles = withoutBlanks(readEnvFiles(envFilePaths(nodeEnv, cwd), readFile));
  return loadConfig({ ...fromFiles, ...realEnv });
}
