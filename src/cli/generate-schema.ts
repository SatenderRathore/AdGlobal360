import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { generateSchemaSdl } from '../vehicles/presentation/graphql/generate-schema.js';

const SCHEMA_PATH = fileURLToPath(new URL('../../schema.gql', import.meta.url));

/** `node dist/cli/generate-schema.js` writes schema.gql; with `--check` it fails if it is stale. */
const sdl = await generateSchemaSdl();
if (process.argv.includes('--check')) {
  const committed = await readFile(SCHEMA_PATH, 'utf8').catch(() => '');
  if (committed !== sdl) {
    process.stderr.write(
      'schema.gql is out of date: run `npm run schema:generate` and commit it\n',
    );
    process.exit(1);
  }
  process.stdout.write('schema.gql is up to date\n');
} else {
  await writeFile(SCHEMA_PATH, sdl);
  process.stdout.write(`Wrote ${SCHEMA_PATH}\n`);
}
