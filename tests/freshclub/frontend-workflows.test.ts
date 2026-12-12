import { afterEach, expect, test, vi } from 'vitest';
import {
  checkoutFingerprint,
  getPendingCheckout,
  getSavedOrders,
  saveGuestOrder,
  savePendingCheckout,
} from '../../frontend/src/services/commerce';
import type { CheckoutInput } from '../../shared/checkout';

afterEach(() => {
  vi.unstubAllGlobals();
});

test('checkout retries keep the same capability and idempotency key without storing customer details', async () => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  const request: CheckoutInput = {
    idempotency_key: '10000000-0000-4000-8000-000000000001',
    round_id: '10000000-0000-4000-8000-000000000002',
    customer: 'Synthetic Customer',
    phone: '9999999999',
    service_area: 'SJR Parkway Homes',
    fulfilment: 'pickup',
    address: '',
    notes: 'Payment preference: Cash',
    items: [{ round_product_id: '10000000-0000-4000-8000-000000000003', quantity: 1 }],
  };
  const fingerprint = await checkoutFingerprint(request);
  const attempt = {
    fingerprint,
    token: 'a'.repeat(64),
    key: request.idempotency_key,
  };

  savePendingCheckout(attempt);

  expect(getPendingCheckout(fingerprint)).toEqual(attempt);
  expect(getPendingCheckout('b'.repeat(64))).toBeNull();
  expect(values.get('freshclub.pending-checkout')).not.toContain('Synthetic Customer');
  expect(
    await checkoutFingerprint({
      ...request,
      idempotency_key: '10000000-0000-4000-8000-000000000004',
    }),
  ).toBe(fingerprint);
  expect(await checkoutFingerprint({ ...request, notes: 'Payment preference: UPI' })).not.toBe(
    fingerprint,
  );

  saveGuestOrder({
    orderId: '10000000-0000-4000-8000-000000000005',
    token: attempt.token,
    reference: 'FC-SYNTHETIC',
  });
  expect(getSavedOrders()).toHaveLength(1);
  expect(values.has('freshclub.pending-checkout')).toBe(false);
});

test('saved tracking survives a closed session and retains existing session orders', () => {
  const persistent = new Map<string, string>();
  const session = new Map<string, string>();
  const storage = (values: Map<string, string>) => ({
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  vi.stubGlobal('localStorage', storage(persistent));
  vi.stubGlobal('sessionStorage', storage(session));
  const oldOrder = { orderId: '10000000-0000-4000-8000-000000000001', token: 'a'.repeat(64) };
  const newOrder = { orderId: '10000000-0000-4000-8000-000000000002', token: 'b'.repeat(64) };
  session.set('freshclub.guest-orders', JSON.stringify([oldOrder]));
  expect(getSavedOrders()).toEqual([oldOrder]);
  saveGuestOrder(newOrder);
  session.clear();
  expect(getSavedOrders()).toEqual([newOrder, oldOrder]);
});
