import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readAppVersion } from '../../src/app-info.js';

describe('readAppVersion', () => {
  it('reads the version from package.json', () => {
    expect(readAppVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('falls back to "unknown" when package.json is missing or has no version', () => {
    const dir = mkdtempSync(join(tmpdir(), 'app-info-'));
    const noVersion = join(dir, 'package.json');
    writeFileSync(noVersion, JSON.stringify({ name: 'x' }));
    expect(readAppVersion(pathToFileURL(noVersion))).toBe('unknown');
    expect(readAppVersion(pathToFileURL(join(dir, 'missing.json')))).toBe('unknown');
  });
});
