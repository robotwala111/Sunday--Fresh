import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { createClient } from '@supabase/supabase-js';
import { isPublicSupabaseKey } from '../shared/public-key';

const ref = 'ijsdcjcihqzhieyaxhyk';
const url = `https://${ref}.supabase.co`;
let stage = 'private owner configuration';
function cli(args: string[]) {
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
function secretKeys(value: unknown): string[] {
  if (typeof value === 'string') {
    if (value.startsWith('sb_secret_')) return [value];
    try {
      if (JSON.parse(atob(value.split('.')[1])).role === 'service_role') return [value];
    } catch {
      /* Not a server key. */
    }
    return [];
  }
  if (Array.isArray(value)) return value.flatMap(secretKeys);
  if (value && typeof value === 'object') return Object.values(value).flatMap(secretKeys);
  return [];
}
function publicKeys(value: unknown): string[] {
  if (typeof value === 'string') return isPublicSupabaseKey(value) ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(publicKeys);
  if (value && typeof value === 'object') return Object.values(value).flatMap(publicKeys);
  return [];
}
async function main() {
  const existingIndex = process.argv.indexOf('--existing-user');
  if (existingIndex !== -1) {
    const id = process.argv[existingIndex + 1];
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || ''))
      throw new Error('Invalid user UUID');
    stage = 'existing owner role assignment';
    cli([
      'db',
      'query',
      `--remote=${ref}`,
      '--yes',
      `do $$ begin if not exists(select 1 from auth.users where id='${id}'::uuid) then raise exception 'Auth user does not exist'; end if; insert into public.fc_staff_profiles(user_id,role,active) values('${id}'::uuid,'owner',true) on conflict(user_id) do update set role='owner',active=true; end $$;`,
    ]);
    console.log(
      'Existing Auth user assigned the FreshClub owner role. Password sign-in requires that user’s credentials.',
    );
    return;
  }
  if (existsSync('supabase/.env.owner.local')) loadEnvFile('supabase/.env.owner.local');
  const email = process.env.FRESHCLUB_OWNER_EMAIL?.trim();
  const password = process.env.FRESHCLUB_OWNER_PASSWORD;
  if (!email || !email.includes('@') || !password || password.length < 12)
    throw new Error('Owner credentials missing');
  stage = 'secure server-key retrieval';
  const keyResponse: unknown = JSON.parse(
    cli(['projects', 'api-keys', `--remote=${ref}`, '--reveal', '--output', 'json']),
  );
  const key = secretKeys(keyResponse)[0];
  const publicKey = publicKeys(keyResponse)[0];
  if (!key || !publicKey) throw new Error('Required key unavailable');
  const admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  stage = 'owner Auth provisioning';
  const listed = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (listed.error) throw new Error('Auth user lookup failed');
  let user = listed.data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
  if (!user) {
    // Admin createUser does not send an invitation or confirmation email.
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error || !created.data.user) throw new Error('Owner creation failed');
    user = created.data.user;
  }
  stage = 'owner password validation';
  if (process.argv.includes('--reset-password')) {
    stage = 'requested owner password reset';
    const updated = await admin.auth.admin.updateUserById(user.id, { password });
    if (updated.error) throw new Error('Owner password reset failed');
  }
  const ownerClient = createClient(url, publicKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const signedIn = await ownerClient.auth.signInWithPassword({ email, password });
  if (signedIn.error || signedIn.data.user?.id !== user.id || !signedIn.data.session)
    throw new Error('Owner sign-in failed');
  // Verify the supplied password before granting owner access. Existing passwords are never reset.
  const elevated = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  stage = 'owner profile creation';
  const grant = await elevated
    .from('fc_staff_profiles')
    .upsert({ user_id: user.id, role: 'owner', active: true });
  if (grant.error) throw new Error('Owner role grant failed');
  const verified = await ownerClient.rpc('fc_staff_role');
  if (verified.error || verified.data !== 'owner') throw new Error('Owner authorization failed');
  const access = await ownerClient.from('fc_orders').select('id').limit(1);
  if (access.error) throw new Error('Owner RLS check failed');
  await ownerClient.auth.signOut();
  console.log(
    'Real owner account provisioned; password sign-in, owner role and RLS access verified. Credentials were not logged.',
  );
}
void main().catch(() => {
  console.error(
    `Owner setup stopped during ${stage}. No passwords, tokens or server keys were printed.`,
  );
  process.exitCode = 1;
});
