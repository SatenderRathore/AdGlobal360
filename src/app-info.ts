import { readFileSync } from 'node:fs';

export const SERVICE_NAME = 'vehicle-data-service';

/** Reads the version from package.json (one level above both `src/` and `dist/`). */
export function readAppVersion(
  packageJsonUrl = new URL('../package.json', import.meta.url),
): string {
  try {
    const pkg = JSON.parse(readFileSync(packageJsonUrl, 'utf8')) as { version?: unknown };
    return typeof pkg.version === 'string' ? pkg.version : 'unknown';
  } catch {
    return 'unknown';
  }
}
