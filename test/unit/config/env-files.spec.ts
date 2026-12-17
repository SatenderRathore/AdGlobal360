import { join } from 'node:path';
import {
  envFilePaths,
  loadConfigFromEnvironment,
  readEnvFiles,
} from '../../../src/config/index.js';

const CWD = '/srv/app';
const DATABASE_URL = 'postgresql://vehicles:secret@localhost:5432/vehicles';

/** In-memory file system: path → content. Missing paths read as undefined. */
const filesystem =
  (files: Record<string, string>) =>
  (path: string): string | undefined =>
    files[path];

describe('envFilePaths', () => {
  it('lists development files from highest to lowest precedence', () => {
    expect(envFilePaths('development', CWD)).toEqual([
      join(CWD, '.env.development.local'),
      join(CWD, '.env.development'),
      join(CWD, '.env.local'),
      join(CWD, '.env'),
    ]);
  });

  it('skips .env.local in tests so local overrides cannot leak in', () => {
    expect(envFilePaths('test', CWD)).toEqual([
      join(CWD, '.env.test.local'),
      join(CWD, '.env.test'),
      join(CWD, '.env'),
    ]);
  });

  it('reads no files in production', () => {
    expect(envFilePaths('production', CWD)).toEqual([]);
  });
});

describe('readEnvFiles', () => {
  it('keeps the first value of a variable and skips missing files', () => {
    const read = filesystem({
      '/a': 'PORT=4000\n# comment\nLOG_LEVEL="warn"\n',
      '/c': 'PORT=5000\nINGESTION_CONCURRENCY=3\n',
    });
    expect(readEnvFiles(['/a', '/b', '/c'], read)).toEqual({
      PORT: '4000',
      LOG_LEVEL: 'warn',
      INGESTION_CONCURRENCY: '3',
    });
  });
});

describe('loadConfigFromEnvironment', () => {
  it('gives real environment variables precedence over files, and files over defaults', () => {
    const read = filesystem({
      [join(CWD, '.env.development')]: 'PORT=4000\nLOG_LEVEL=warn\n',
      [join(CWD, '.env')]: `DATABASE_URL=${DATABASE_URL}\nPORT=5000\n`,
    });
    const config = loadConfigFromEnvironment({ LOG_LEVEL: 'error' }, CWD, read);
    expect(config.log.level).toBe('error'); // real env beats .env.development
    expect(config.http.port).toBe(4000); // .env.development beats .env
    expect(config.database.url).toBe(DATABASE_URL); // from .env
    expect(config.ingestion.concurrency).toBe(10); // default
  });

  it('selects files from the real NODE_ENV', () => {
    const read = filesystem({
      [join(CWD, '.env.test')]: `DATABASE_URL=${DATABASE_URL}\nPORT=7000\n`,
    });
    expect(loadConfigFromEnvironment({ NODE_ENV: 'test' }, CWD, read).http.port).toBe(7000);
  });

  it('lets a file value fill in a blank real variable', () => {
    const read = filesystem({ [join(CWD, '.env')]: `DATABASE_URL=${DATABASE_URL}\nPORT=4500\n` });
    expect(loadConfigFromEnvironment({ PORT: '' }, CWD, read).http.port).toBe(4500);
  });

  it('ignores files in production', () => {
    const read = vi.fn<(path: string) => string | undefined>(
      filesystem({ [join(CWD, '.env')]: 'PORT=4000\n' }),
    );
    const config = loadConfigFromEnvironment({ NODE_ENV: 'production', DATABASE_URL }, CWD, read);
    expect(config.http.port).toBe(3000);
    expect(read).not.toHaveBeenCalled();
  });

  it('reads real files from disk by default', () => {
    // The repository's own .env.test supplies DATABASE_URL.
    const config = loadConfigFromEnvironment({ NODE_ENV: 'test' }, process.cwd());
    expect(config.database.url).toMatch(/^postgresql:\/\//);
  });
});
