import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve, relative, isAbsolute } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { prepareLegacyPlan, syntheticLegacyFixture } from './legacy-plan';
async function main() {
  const args = process.argv.slice(2);
  const path = args.includes('--input') ? args[args.indexOf('--input') + 1] : null;
  if (!path && !args.includes('--synthetic'))
    throw new Error(
      'Use --input <private-blob-export.json> or --synthetic. Dry-run is the default.',
    );
  const plan = prepareLegacyPlan(
    path ? JSON.parse(await readFile(path, 'utf8')) : syntheticLegacyFixture(),
  );
  if (args.includes('--write-plan')) {
    const output = resolve(args[args.indexOf('--write-plan') + 1] || '');
    const safe = relative(resolve('local-backups'), output);
    if (safe.startsWith('..') || isAbsolute(safe) || !safe)
      throw new Error('Write plans only inside ignored local-backups/.');
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, JSON.stringify(plan, null, 2), { flag: 'wx' });
  }
  if (args.includes('--apply-development')) {
    const url = process.env.FRESHCLUB_MIGRATION_URL;
    const key = process.env.FRESHCLUB_MIGRATION_SERVICE_KEY;
    const ref = process.env.FRESHCLUB_DEV_PROJECT_REF;
    if (
      !url ||
      !key ||
      !ref ||
      new URL(url).hostname !== `${ref}.supabase.co` ||
      process.env.FRESHCLUB_ALLOW_LEGACY_IMPORT !== 'development-only'
    )
      throw new Error('Explicit isolated development project and server credentials required.');
    const client = createClient(url, key, { auth: { persistSession: false } });
    const { data, error } = await client.rpc('fc_import_legacy', { p_plan: plan });
    if (error)
      throw new Error('Development import failed. No credentials or source records are logged.');
    console.log(JSON.stringify({ mode: 'development-import', reconciliation: data }));
  } else console.log(JSON.stringify({ mode: 'dry-run', ...plan.report }, null, 2));
}
void main().catch(() => {
  console.error(
    'Migration failed validation or configuration. Check the private input and development environment; no source records were logged.',
  );
  process.exitCode = 1;
});
