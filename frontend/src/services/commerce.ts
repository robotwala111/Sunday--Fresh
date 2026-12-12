import { z } from 'zod';
import { supabase } from '../lib/supabase';
import { catalogueSchema } from '../../../shared/catalogue';
import { checkoutSchema, type CheckoutInput } from '../../../shared/checkout';

export const guestReceiptSchema = z
  .object({
    id: z.uuid(),
    reference: z.string(),
    status: z.string(),
    created_at: z.string(),
    estimated_total_paise: z.number().int().nonnegative(),
    delivery: z
      .object({
        address: z.string(),
        delivery_date: z.string(),
        delivery_fee_paise: z.number().int(),
        fulfilment: z.enum(['delivery', 'pickup']),
        service_area: z.string(),
      })
      .passthrough(),
    items: z.array(
      z
        .object({
          id: z.uuid(),
          name: z.string(),
          variant: z.string(),
          unit: z.string(),
          pricing_mode: z.enum(['fixed_pack', 'actual_weight']),
          unit_price_paise: z.number().int().nonnegative(),
          pricing_quantity: z.number().int().positive(),
          requested_quantity: z.number().int().positive(),
          confirmed_quantity: z.number().int().nullable(),
          fulfilled_quantity: z.number().int().nullable(),
        })
        .passthrough(),
    ),
    invoice: z
      .object({
        id: z.uuid(),
        reference: z.string(),
        total_paise: z.number().int().nonnegative(),
        paid_paise: z.number().int().nonnegative(),
      })
      .nullable(),
  })
  .passthrough();

export type Catalogue = z.infer<typeof catalogueSchema>;
export type CatalogueProduct = Catalogue['products'][number];
export type GuestReceipt = z.infer<typeof guestReceiptSchema>;
export type GuestOrderAccess = { orderId: string; token: string; reference?: string };

function client() {
  if (!supabase) throw new Error('Supabase is not configured.');
  return supabase;
}

export async function getCatalogue() {
  const { data, error } = await client().rpc('fc_catalogue');
  if (error) throw error;
  return catalogueSchema.parse(data);
}

export async function guestOperation(
  action: 'checkout',
  token: string,
  payload: CheckoutInput,
): Promise<GuestReceipt>;
export async function guestOperation(
  action: 'track' | 'cancel',
  token: string,
  payload: { order_id: string },
): Promise<GuestReceipt>;
export async function guestOperation(
  action: 'checkout' | 'track' | 'cancel',
  token: string,
  payload: CheckoutInput | { order_id: string },
): Promise<GuestReceipt> {
  const request = action === 'checkout' ? checkoutSchema.parse(payload) : payload;
  const { data, error } = await client().functions.invoke('commerce', {
    body: { action, token, payload: request },
  });
  if (error) throw error;
  return guestReceiptSchema.parse(data);
}

export function newTrackingToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (value) =>
    value.toString(16).padStart(2, '0'),
  ).join('');
}

const savedOrdersKey = 'freshclub.guest-orders';
const pendingCheckoutKey = 'freshclub.pending-checkout';
const pendingCheckoutSchema = z.object({
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  token: z.string().regex(/^[0-9a-f]{64}$/),
  key: z.uuid(),
});

export type CheckoutAttempt = { fingerprint: string; token: string; key: string };

export async function checkoutFingerprint(payload: CheckoutInput) {
  const fingerprintPayload = { ...payload, idempotency_key: undefined };
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(fingerprintPayload)),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function getPendingCheckout(fingerprint: string): CheckoutAttempt | null {
  let stored: string | null;
  try {
    stored = sessionStorage.getItem(pendingCheckoutKey);
  } catch (error) {
    console.error('Unable to access the pending checkout in this browser.', error);
    throw new Error('Checkout retry protection is unavailable in this browser.', { cause: error });
  }
  if (!stored) return null;
  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch (error) {
    console.error('The saved checkout retry record could not be read.', error);
    try {
      sessionStorage.removeItem(pendingCheckoutKey);
    } catch (storageError) {
      console.error('Unable to clear the malformed checkout retry record.', storageError);
    }
    return null;
  }
  const parsed = pendingCheckoutSchema.safeParse(value);
  if (!parsed.success) {
    console.error(
      'The saved checkout retry record did not match the expected format.',
      parsed.error,
    );
    return null;
  }
  return parsed.data.fingerprint === fingerprint ? parsed.data : null;
}

export function savePendingCheckout(attempt: CheckoutAttempt) {
  try {
    sessionStorage.setItem(pendingCheckoutKey, JSON.stringify(attempt));
  } catch (error) {
    console.error('Unable to save checkout retry protection.', error);
    throw new Error('Checkout retry protection could not be saved.', { cause: error });
  }
}

export function getSavedOrders(): GuestOrderAccess[] {
  let stored: string | null;
  try {
    stored = localStorage.getItem(savedOrdersKey) ?? sessionStorage.getItem(savedOrdersKey);
  } catch (error) {
    console.error('Unable to access saved guest orders.', error);
    return [];
  }
  if (!stored) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch (error) {
    console.error('Saved guest orders could not be read.', error);
    try {
      localStorage.removeItem(savedOrdersKey);
    } catch (storageError) {
      console.error('Unable to clear malformed saved guest orders.', storageError);
    }
    return [];
  }
  if (!Array.isArray(parsed)) {
    localStorage.removeItem(savedOrdersKey);
    return [];
  }
  return parsed.filter(
    (entry): entry is GuestOrderAccess =>
      !!entry &&
      typeof entry.orderId === 'string' &&
      typeof entry.token === 'string' &&
      /^[0-9a-f]{64}$/.test(entry.token),
  );
}

export function saveGuestOrder(order: GuestOrderAccess) {
  const saved = getSavedOrders().filter((entry) => entry.orderId !== order.orderId);
  try {
    localStorage.setItem(savedOrdersKey, JSON.stringify([order, ...saved].slice(0, 10)));
    sessionStorage.removeItem(pendingCheckoutKey);
  } catch (error) {
    console.error('Unable to persist guest order access.', error);
    throw new Error(
      'Order placed but tracking access could not be saved; retry safely to recover it.',
      { cause: error },
    );
  }
}
