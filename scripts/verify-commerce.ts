import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
let stage = 'public environment';
let lastStatus: number | undefined;
function status(response: Response, expected: number, check: string) {
  stage = check;
  lastStatus = response.status;
  assert.equal(response.status, expected);
}

async function main() {
  const env = await readFile('frontend/.env.local', 'utf8');
  const key = env.match(/^VITE_SUPABASE_PUBLISHABLE_KEY=(.+)$/m)?.[1].trim();
  if (!key) throw new Error('Public key missing');
  const endpoint = 'https://ijsdcjcihqzhieyaxhyk.supabase.co/functions/v1/commerce';
  const token = randomBytes(32).toString('hex');
  function send(body: unknown, origin = 'http://localhost:5173') {
    return fetch(endpoint, {
      method: 'POST',
      headers: { apikey: key!, origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  status(await fetch(endpoint, { headers: { apikey: key } }), 405, 'method restriction');
  status(await send({}, 'https://untrusted.example'), 403, 'origin restriction');
  status(await send({ action: 'track', token: 'invalid', payload: {} }), 400, 'token validation');
  // All tracking IDs are absent; no customer/order/payment record is created.
  const missing = await send({ action: 'track', token, payload: { order_id: randomUUID() } });
  status(missing, 404, 'unknown tracking token');
  const rejected = await send({
    action: 'checkout',
    token,
    payload: { idempotency_key: randomUUID(), service_area: 'Outside approved service area' },
  });
  status(rejected, 409, 'service-area restriction');
  assert.equal(((await rejected.json()) as { error: string }).error, 'Outside service area');
  const attempts = await Promise.all(
    Array.from({ length: 12 }, () => send({ action: 'checkout', token, payload: {} })),
  );
  stage = 'persistent rate limit';
  lastStatus = attempts.at(-1)?.status;
  assert(attempts.some((response) => response.status === 429));
  console.log(
    JSON.stringify({
      hostedCommerce: 'reachable',
      cors: 'enforced',
      tokenValidation: 'passed',
      unknownOrder: 'denied',
      serviceArea: 'enforced',
      rateLimit: 'enforced',
      syntheticOrdersCreated: 0,
    }),
  );
}
void main().catch(() => {
  console.error(
    `Hosted commerce verification failed during ${stage} (HTTP ${lastStatus ?? 'unavailable'}); sensitive data suppressed.`,
  );
  process.exitCode = 1;
});
