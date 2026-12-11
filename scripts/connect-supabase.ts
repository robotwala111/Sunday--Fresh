import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { isPublicSupabaseKey } from '../shared/public-key';

const ref = 'ijsdcjcihqzhieyaxhyk';
const url = `https://${ref}.supabase.co`;
let stage = 'API-key retrieval';
function cli(args: string[]) {
  // Capture CLI output in memory. Never echo key responses, subprocess error objects or credentials.
  return execFileSync(
    process.execPath,
    [resolve('node_modules/supabase/dist/supabase.js'), ...args],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 8 * 1024 * 1024,
    },
  );
}
function publicKeys(value: unknown): string[] {
  if (typeof value === 'string') return isPublicSupabaseKey(value) ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(publicKeys);
  if (value && typeof value === 'object') return Object.values(value).flatMap(publicKeys);
  return [];
}
async function main() {
  if (process.argv.includes('--types')) {
    stage = 'remote type generation';
    const generated = cli(['gen', 'types', '--schema', 'public', `--remote=${ref}`]);
    if (
      !generated.includes('export type Database') ||
      !generated.includes('fc_order_status_history')
    )
      throw new Error('Unexpected type output');
    await writeFile('frontend/src/types/database.generated.ts', generated, 'utf8');
    console.log('TypeScript database types generated from the linked FreshClub schema.');
    return;
  }
  const response: unknown = JSON.parse(
    cli(['projects', 'api-keys', `--remote=${ref}`, '--output', 'json']),
  );
  stage = 'public-key selection';
  const candidates = publicKeys(response);
  const key = candidates.find((k) => k.startsWith('sb_publishable_')) || candidates[0];
  if (!key) throw new Error('Publishable key unavailable');
  let text = await readFile('frontend/.env.local', 'utf8').catch(() => '');
  text = text
    .split(/\r?\n/)
    .filter((line) => !/^VITE_SUPABASE_(URL|PUBLISHABLE_KEY)=/.test(line))
    .filter(Boolean)
    .join('\n');
  await writeFile(
    'frontend/.env.local',
    `${text ? `${text}\n` : ''}VITE_SUPABASE_URL=${url}\nVITE_SUPABASE_PUBLISHABLE_KEY=${key}\n`,
    'utf8',
  );
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  stage = 'catalogue connectivity';
  const catalogue = await client.rpc('fc_catalogue');
  if (catalogue.error) throw new Error('Catalogue connectivity failed');
  stage = 'staff signup restriction';
  const settingsResponse = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } });
  const settings = (await settingsResponse.json()) as { disable_signup?: boolean };
  if (!settingsResponse.ok || settings.disable_signup !== true)
    throw new Error('Public signup must be disabled');
  const protectedTables = [
    'fc_orders',
    'fc_order_items',
    'fc_customers',
    'fc_payments',
    'fc_staff_profiles',
    'fc_order_status_history',
  ];
  stage = 'public RLS verification';
  for (const table of protectedTables) {
    const result = await client.from(table).select('*', { head: true, count: 'exact' });
    if (!result.error || ![401, 403].includes(result.status))
      throw new Error('Public access policy check failed');
  }
  const forbidden = await client.rpc('fc_place_order', { p_request: {}, p_token: 'a'.repeat(64) });
  if (!forbidden.error) throw new Error('Public checkout bypass detected');
  console.log(
    JSON.stringify({
      project: ref,
      publicClient: 'connected',
      catalogue: 'available',
      protectedTables: 'denied',
      directGuestWrite: 'denied',
      publicSignup: 'disabled',
      environment: 'configured; keys not printed',
    }),
  );
}
void main().catch(() => {
  console.error(`Supabase integration failed during ${stage}. No credential output was logged.`);
  process.exitCode = 1;
});
