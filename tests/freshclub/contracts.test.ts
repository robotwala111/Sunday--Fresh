import { expect, test } from 'vitest';
import { randomUUID } from 'node:crypto';
import { checkoutSchema, newTrackingToken } from '../../shared/checkout';
import { isPublicSupabaseKey } from '../../shared/public-key';
test('checkout contract accepts guest pickup and rejects unsupported areas, missing delivery addresses and fractional base quantities', () => {
  const request = {
    idempotency_key: randomUUID(),
    round_id: randomUUID(),
    customer: 'Synthetic Customer',
    phone: '9999999999',
    service_area: 'SJR Parkway Homes',
    fulfilment: 'pickup',
    address: '',
    items: [{ round_product_id: randomUUID(), quantity: 500 }],
  };
  expect(checkoutSchema.safeParse(request).success).toBe(true);
  expect(checkoutSchema.safeParse({ ...request, fulfilment: 'delivery' }).success).toBe(false);
  expect(checkoutSchema.safeParse({ ...request, service_area: 'Other society' }).success).toBe(
    false,
  );
  expect(
    checkoutSchema.safeParse({ ...request, items: [{ ...request.items[0], quantity: 0.5 }] })
      .success,
  ).toBe(false);
});
test('frontend configuration rejects privileged keys before bundling', () => {
  const syntheticJwt = (role: string) => `header.${btoa(JSON.stringify({ role }))}.signature`;
  expect(isPublicSupabaseKey('sb_publishable_SYNTHETIC')).toBe(true);
  expect(isPublicSupabaseKey(syntheticJwt('anon'))).toBe(true);
  expect(isPublicSupabaseKey(syntheticJwt('service_role'))).toBe(false);
  expect(isPublicSupabaseKey('sb_secret_SYNTHETIC')).toBe(false);
});
test('guest tracking capabilities use independent 256-bit tokens', () => {
  const a = newTrackingToken();
  const b = newTrackingToken();
  expect(a).toMatch(/^[0-9a-f]{64}$/);
  expect(a).not.toBe(b);
});
