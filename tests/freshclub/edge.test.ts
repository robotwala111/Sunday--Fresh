import { expect, test, vi } from 'vitest';
import { createCommerceHandler } from '../../supabase/functions/commerce/handler';
function request(body: unknown, origin = 'http://localhost:5173') {
  return new Request('https://example.test/commerce', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'x-forwarded-for': '192.0.2.1' },
    body: JSON.stringify(body),
  });
}
test('edge enforces CORS, method, body size and token validation before calling database', async () => {
  const rpc = vi.fn();
  const handler = createCommerceHandler({
    rpc,
    allowedOrigins: ['http://localhost:5173'],
    rateLimitSalt: 'synthetic-salt',
  });
  expect((await handler(request({}, 'https://untrusted.example'))).status).toBe(403);
  expect((await handler(new Request('https://example.test/commerce'))).status).toBe(405);
  expect((await handler(request({ action: 'track', token: 'bad' }))).status).toBe(400);
  expect((await handler(request({ data: 'a'.repeat(33000) }))).status).toBe(413);
  expect(rpc).not.toHaveBeenCalled();
});
test('edge applies persistent rate limit before checkout and never returns token hashes or credentials', async () => {
  const rpc = vi
    .fn()
    .mockResolvedValueOnce({ data: null, error: null })
    .mockResolvedValueOnce({ data: { reference: 'FC-TEST' }, error: null });
  const handler = createCommerceHandler({
    rpc,
    allowedOrigins: ['http://localhost:5173'],
    rateLimitSalt: 'synthetic-salt',
  });
  const response = await handler(
    request({ action: 'checkout', token: 'a'.repeat(64), payload: {} }),
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ reference: 'FC-TEST' });
  expect(rpc.mock.calls[0][0]).toBe('fc_enforce_guest_rate');
  expect(rpc.mock.calls[0][1].p_ip_hash).toMatch(/^[0-9a-f]{64}$/);
  expect(rpc.mock.calls[0][1].p_token_hash).toMatch(/^[0-9a-f]{64}$/);
  expect(rpc.mock.calls[1][0]).toBe('fc_place_order');
});
test('edge returns 429 and does not attempt checkout once rate limited', async () => {
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: null, error: { code: 'P0429', message: 'Rate limit exceeded' } });
  const response = await createCommerceHandler({ rpc, allowedOrigins: [], rateLimitSalt: 'salt' })(
    new Request('https://example.test/commerce', {
      method: 'POST',
      body: JSON.stringify({ action: 'checkout', token: 'a'.repeat(64), payload: {} }),
    }),
  );
  expect(response.status).toBe(429);
  expect(rpc).toHaveBeenCalledTimes(1);
});
