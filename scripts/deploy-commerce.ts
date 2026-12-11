import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';

const ref = 'ijsdcjcihqzhieyaxhyk';
let stage = 'server configuration';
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
async function main() {
  const secretFile = resolve('supabase/.temp', `commerce-${randomBytes(8).toString('hex')}.env`);
  await mkdir('supabase/.temp', { recursive: true });
  const origins = [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'https://sunday-fresh.vercel.app',
  ];
  await writeFile(
    secretFile,
    `FRESHCLUB_ALLOWED_ORIGINS=${origins.join(',')}\nFRESHCLUB_RATE_LIMIT_SALT=${randomBytes(32).toString('hex')}\n`,
    { flag: 'wx', mode: 0o600 },
  );
  try {
    cli(['secrets', 'set', '--env-file', secretFile, `--remote=${ref}`, '--yes']);
  } finally {
    await unlink(secretFile);
  }
  stage = 'commerce Edge Function deployment';
  cli([
    'functions',
    'deploy',
    'commerce',
    `--remote=${ref}`,
    '--use-api',
    '--no-verify-jwt',
    '--yes',
  ]);
  console.log(
    JSON.stringify({
      project: ref,
      function: 'commerce',
      deployed: true,
      serverConfiguration: 'set securely; temporary file removed',
      allowedOrigins: origins,
      frontendDeployed: false,
    }),
  );
}
void main().catch(() => {
  console.error(`Backend deployment stopped during ${stage}; no secret output was logged.`);
  process.exitCode = 1;
});
