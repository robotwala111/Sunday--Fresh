import { afterEach, beforeEach, expect, test } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { developmentDatabase } from '../../scripts/database-harness';
import { randomUUID } from 'node:crypto';
import { prepareLegacyPlan, syntheticLegacyFixture } from '../../scripts/legacy-plan';
let db: PGlite;
const owner = '10000000-0000-4000-8000-000000000001';
const staff = '10000000-0000-4000-8000-000000000002';
const stranger = '10000000-0000-4000-8000-000000000003';
const token = 'a'.repeat(64);
let round: string;
async function sql<T = Record<string, unknown>>(query: string, values: unknown[] = []) {
  return (await db.query<T>(query, values)).rows;
}
async function role(name: 'anon' | 'authenticated' | 'service_role' | 'postgres', user = '') {
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [user]);
  if (name !== 'postgres') await db.exec(`set role ${name}`);
}
async function rpc<T = unknown>(name: string, args: unknown[] = []): Promise<T> {
  return (
    await sql<{ result: T }>(
      `select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')}) result`,
      args,
    )
  )[0].result;
}
beforeEach(async () => {
  db = await developmentDatabase();
  await sql('insert into auth.users(id) values($1),($2),($3)', [owner, staff, stranger]);
  await sql(`insert into public.fc_staff_profiles(user_id,role) values($1,'owner'),($2,'staff')`, [
    owner,
    staff,
  ]);
  round = (
    await sql<{
      id: string;
    }>(`insert into public.fc_delivery_rounds(delivery_date,opens_at,cutoff_at,cancellation_cutoff_at,delivery_starts_at,active)
    select d,now()-interval '1 day',now()+interval '1 day',now()+interval '1 day',d::timestamp at time zone 'Asia/Kolkata',true
    from (select ((now() at time zone 'Asia/Kolkata')::date + (13-extract(dow from now() at time zone 'Asia/Kolkata')::integer)) d) x on conflict(delivery_date) do update set opens_at=excluded.opens_at,cutoff_at=excluded.cutoff_at,cancellation_cutoff_at=excluded.cancellation_cutoff_at,delivery_starts_at=excluded.delivery_starts_at,active=true returning id`)
  )[0].id;
});
afterEach(async () => {
  await db.close();
});
async function variant(mode = 'preorder', weight = false, stock = 0) {
  await role('postgres');
  const product = (
    await sql<{ id: string }>(
      `insert into fc_products(name) values('Synthetic tomato') returning id`,
    )
  )[0].id;
  const v = (
    await sql<{ id: string }>(
      `insert into fc_product_variants(product_id,sku,name,unit_code,pricing_mode,price_paise,pricing_quantity) values($1,$2,'Test pack',$3,$4,6000,$5) returning id`,
      [
        product,
        randomUUID(),
        weight ? 'gram' : 'pack',
        weight ? 'actual_weight' : 'fixed_pack',
        weight ? 1000 : 1,
      ],
    )
  )[0].id;
  const rp = (
    await sql<{ id: string }>(
      `insert into fc_round_products(round_id,variant_id,price_paise,inventory_mode) values($1,$2,6000,$3) returning id`,
      [round, v, mode],
    )
  )[0].id;
  await sql('insert into fc_inventory_balances(variant_id,on_hand) values($1,$2)', [v, stock]);
  return { v, rp };
}
function request(rp: string, q = 1) {
  return {
    idempotency_key: randomUUID(),
    round_id: round,
    customer: 'Synthetic Customer',
    phone: '9999999999',
    service_area: 'SJR Parkway Homes',
    fulfilment: 'delivery',
    address: 'Test A-101',
    notes: '',
    items: [{ round_product_id: rp, quantity: q }],
  };
}
type Receipt = {
  id: string;
  status: string;
  estimated_total_paise: number;
  items: { id: string; requested_quantity: number; fulfilled_quantity: number }[];
  invoice: { id: string; total_paise: number; paid_paise: number };
  payment: { payment_status: string; paid_paise: number; balance_paise: number | null };
  status_history: { status: string; changed_at: string }[];
};
async function checkout(req: ReturnType<typeof request>, t = token) {
  await role('service_role');
  return rpc<Receipt>('fc_place_order', [req, t]);
}
test('guest checkout snapshots server prices and retries atomically without duplicate bookings', async () => {
  const { rp, v } = await variant();
  const req = request(rp, 2);
  const first = await checkout(req);
  const retry = await checkout(req);
  expect(retry.id).toBe(first.id);
  expect(first.estimated_total_paise).toBe(12000);
  await expect(
    checkout({ ...req, items: [{ round_product_id: rp, quantity: 3 }] }),
  ).rejects.toThrow('Idempotency conflict');
  await expect(checkout(req, 'b'.repeat(64))).rejects.toThrow('Idempotency conflict');
  await role('postgres');
  expect(
    (
      await sql<{ reserved: number }>(
        'select reserved from fc_inventory_balances where variant_id=$1',
        [v],
      )
    )[0].reserved,
  ).toBe(2);
  expect((await sql('select * from fc_orders')).length).toBe(1);
});
test('variable weight estimate, packed quantities, line rounding and invoice idempotency', async () => {
  const { rp, v } = await variant('preorder', true, 2000);
  const order = await checkout(request(rp, 500));
  expect(order.estimated_total_paise).toBe(3000);
  await role('authenticated', staff);
  const packed = await rpc<Receipt>('fc_finalise_invoice', [
    order.id,
    { [order.items[0].id]: 525 },
  ]);
  expect(packed.invoice.total_paise).toBe(3150);
  expect(packed.items[0].requested_quantity).toBe(500);
  expect(packed.items[0].fulfilled_quantity).toBe(525);
  expect(
    (await rpc<Receipt>('fc_finalise_invoice', [order.id, { [order.items[0].id]: 525 }])).invoice
      .id,
  ).toBe(packed.invoice.id);
  await expect(
    rpc('fc_finalise_invoice', [order.id, { [order.items[0].id]: 550 }]),
  ).rejects.toThrow('different quantities');
  expect(
    (
      await sql<{ on_hand: number; reserved: number }>(
        'select on_hand,reserved from fc_inventory_balances where variant_id=$1',
        [v],
      )
    )[0],
  ).toEqual({ on_hand: 1475, reserved: 0 });
  expect(await rpc('fc_line_total', [1, 500, 1000]).catch(() => 'private')).toBe('private');
});
test('service area, weekend constraint, anytime ordering, required quantities and category visibility', async () => {
  const { rp } = await variant();
  await expect(checkout({ ...request(rp), service_area: 'Other society' })).rejects.toThrow(
    'Outside service area',
  );
  await expect(checkout({ ...request(rp), address: '' })).rejects.toThrow('Invalid delivery');
  await expect(checkout(request(rp, 0))).rejects.toThrow('Invalid quantity');
  const duplicated = request(rp);
  duplicated.items.push(duplicated.items[0]);
  await expect(checkout(duplicated)).rejects.toThrow('duplicate');
  await role('postgres');
  await expect(
    sql(`update fc_delivery_rounds set delivery_date=delivery_date+2 where id=$1`, [round]),
  ).rejects.toThrow();
  await sql(`update fc_delivery_rounds set cutoff_at=now()-interval '1 second' where id=$1`, [
    round,
  ]);
  expect((await checkout(request(rp))).status).toBe('received');
  await role('anon');
  const cat = await rpc<{
    rounds: { id: string; accepting_orders: boolean }[];
    products: unknown[];
  }>('fc_catalogue');
  expect(cat.rounds.find((item) => item.id === round)?.accepting_orders).toBe(true);
  expect(JSON.stringify(cat)).not.toContain('on_hand');
});
test('available-stock submissions cannot oversell, including concurrent requests', async () => {
  const { rp, v } = await variant('available_stock', false, 1);
  await role('service_role');
  // PGlite serializes connections; Promise.all validates contention outcomes. Real multi-connection lock test is a separate hosted gate.
  const results = await Promise.allSettled([
    rpc<Receipt>('fc_place_order', [request(rp), token]),
    rpc<Receipt>('fc_place_order', [request(rp), token]),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
  await role('postgres');
  expect(
    (
      await sql<{ reserved: number }>(
        'select reserved from fc_inventory_balances where variant_id=$1',
        [v],
      )
    )[0].reserved,
  ).toBe(1);
});
test('preorder shortage, secure tracking and cancellation release exactly once', async () => {
  const { rp, v } = await variant();
  const order = await checkout(request(rp, 3));
  await expect(rpc('fc_guest_order', [order.id, 'b'.repeat(64), false])).rejects.toThrow(
    'Order not found',
  );
  await role('authenticated', staff);
  expect(await rpc('fc_shortages')).toMatchObject([{ variant_id: v, shortage: 3 }]);
  await role('service_role');
  await rpc('fc_guest_order', [order.id, token, true]);
  await rpc('fc_guest_order', [order.id, token, true]);
  await role('postgres');
  expect(
    (
      await sql<{ reserved: number }>(
        'select reserved from fc_inventory_balances where variant_id=$1',
        [v],
      )
    )[0].reserved,
  ).toBe(0);
});
test('cancellation cutoff and valid fulfillment transitions', async () => {
  const { rp } = await variant('preorder', false, 2);
  const order = await checkout(request(rp));
  await role('authenticated', staff);
  await expect(rpc('fc_set_order_status', [order.id, 'delivered'])).rejects.toThrow(
    'Invalid order status',
  );
  await rpc('fc_set_order_status', [order.id, 'confirmed']);
  await role('postgres');
  await sql(
    `update fc_delivery_rounds set cancellation_cutoff_at=now()-interval '1 second' where id=$1`,
    [round],
  );
  await role('service_role');
  await expect(rpc('fc_guest_order', [order.id, token, true])).rejects.toThrow(
    'Cancellation cutoff',
  );
  await role('authenticated', staff);
  await rpc('fc_finalise_invoice', [order.id, { [order.items[0].id]: 1 }]);
  await rpc('fc_set_order_status', [order.id, 'delivered']);
  await expect(rpc('fc_set_order_status', [order.id, 'cancelled'])).rejects.toThrow(
    'Invalid order status',
  );
});
test('purchase receipt, packing, partial cash and UPI payments cannot double-count stock or overpay', async () => {
  const { rp, v } = await variant();
  const order = await checkout(request(rp, 2));
  await role('authenticated', staff);
  await expect(rpc('fc_finalise_invoice', [order.id, { [order.items[0].id]: 2 }])).rejects.toThrow(
    'Insufficient stock',
  );
  const items = [{ variant_id: v, quantity: 4, cost_paise: 8000 }];
  await rpc('fc_receive_purchase', ['TEST-PURCHASE', 'Synthetic Supplier', items]);
  await expect(
    rpc('fc_receive_purchase', ['TEST-PURCHASE', 'Synthetic Supplier', items]),
  ).rejects.toThrow();
  const receipt = await rpc<Receipt>('fc_finalise_invoice', [order.id, { [order.items[0].id]: 2 }]);
  const key = randomUUID();
  const payment = await rpc('fc_record_payment', [receipt.invoice.id, key, 'cash', 6000, null]);
  expect(await rpc('fc_record_payment', [receipt.invoice.id, key, 'cash', 6000, null])).toBe(
    payment,
  );
  await expect(
    rpc('fc_record_payment', [receipt.invoice.id, randomUUID(), 'upi', 6000, null]),
  ).rejects.toThrow('UPI reference');
  await rpc('fc_record_payment', [
    receipt.invoice.id,
    randomUUID(),
    'upi',
    6000,
    'SYNTHETIC-UPI-1',
  ]);
  await expect(
    rpc('fc_record_payment', [receipt.invoice.id, randomUUID(), 'cash', 1, null]),
  ).rejects.toThrow('overpayment');
  await rpc('fc_adjust_stock', [v, -1, 'wastage', 'Synthetic spoiled pack']);
  expect(
    (
      await sql<{ on_hand: number; reserved: number }>(
        'select on_hand,reserved from fc_inventory_balances where variant_id=$1',
        [v],
      )
    )[0],
  ).toEqual({ on_hand: 1, reserved: 0 });
  expect((await sql('select * from fc_audit_events')).length).toBeGreaterThan(10);
});
test('anonymous and non-staff accounts cannot read customer data or mutate protected records', async () => {
  const { rp } = await variant();
  await checkout(request(rp));
  await role('anon');
  await expect(sql('select * from fc_orders')).rejects.toThrow('permission denied');
  await expect(rpc('fc_place_order', [request(rp), token])).rejects.toThrow('permission denied');
  await expect(rpc('fc_order_receipt', [randomUUID()])).rejects.toThrow('permission denied');
  await role('authenticated', stranger);
  expect(await sql('select * from fc_orders')).toEqual([]);
  await expect(rpc('fc_adjust_stock', [randomUUID(), 1, 'adjustment', 'test'])).rejects.toThrow(
    'Staff authorization',
  );
  await expect(
    sql(`insert into fc_staff_profiles(user_id,role) values($1,'owner')`, [stranger]),
  ).rejects.toThrow('permission denied');
  await role('authenticated', staff);
  await expect(rpc('fc_configure', ['category', { name: 'Test', slug: 'test' }])).rejects.toThrow(
    'Staff authorization',
  );
  await expect(sql('update fc_inventory_balances set on_hand=100')).rejects.toThrow(
    'permission denied',
  );
  await role('authenticated', owner);
  const category = await rpc<{ id: string }>('fc_configure', [
    'category',
    { name: 'Test Category', slug: 'test' },
  ]);
  expect(category.id).toBeTruthy();
  await expect(rpc('fc_manage_staff', [owner, 'staff', true])).rejects.toThrow('own owner access');
});
test('rate limiting is shared and enforced in PostgreSQL', async () => {
  await role('service_role');
  for (let i = 0; i < 10; i++) await rpc('fc_rate_limit', ['f'.repeat(64), 'checkout']);
  await expect(rpc('fc_rate_limit', ['f'.repeat(64), 'checkout'])).rejects.toThrow(
    'Rate limit exceeded',
  );
});

test('rotating proxy addresses cannot bypass token limits and rotating tokens cannot bypass the project budget', async () => {
  await role('service_role');
  for (let i = 0; i < 10; i++)
    await rpc('fc_enforce_guest_rate', [
      i.toString(16).padStart(64, '0'),
      'a'.repeat(64),
      'checkout',
    ]);
  await expect(
    rpc('fc_enforce_guest_rate', ['b'.repeat(64), 'a'.repeat(64), 'checkout']),
  ).rejects.toThrow('Rate limit exceeded');
  for (let i = 0; i < 110; i++)
    await rpc('fc_enforce_guest_rate', [
      (i + 1000).toString(16).padStart(64, '0'),
      (i + 2000).toString(16).padStart(64, '0'),
      'checkout',
    ]);
  await expect(
    rpc('fc_enforce_guest_rate', ['c'.repeat(64), 'd'.repeat(64), 'checkout']),
  ).rejects.toThrow('Rate limit exceeded');
});
test('walk-in sales use the same reservations and enforce delivery-day billing', async () => {
  const { rp } = await variant('available_stock', false, 1);
  await role('authenticated', staff);
  // Fixture delivery is a future Saturday; walk-ins cannot be recorded today against that round.
  await expect(rpc('fc_walk_in', [request(rp), token])).rejects.toThrow('delivery-day only');
});
test('historical development imports are repeatable, reconcile and never create live stock reservations', async () => {
  const source = syntheticLegacyFixture();
  const plan = prepareLegacyPlan(source);
  await role('service_role');
  const first = await rpc('fc_import_legacy', [plan]);
  expect(first).toMatchObject({ orders: 1, items: 1, original_total_paise: 3000 });
  expect(await rpc('fc_import_legacy', [plan])).toEqual(first);
  await role('postgres');
  expect(await sql('select * from fc_inventory_reservations')).toHaveLength(0);
  expect((await sql<{ reference: string }>('select reference from fc_orders'))[0].reference).toBe(
    'SF-SYNTHETIC',
  );
  await role('authenticated', owner);
  await expect(rpc('fc_set_order_status', [source.orders[0].id, 'cancelled'])).rejects.toThrow(
    'read-only',
  );
  await role('postgres');
  await sql(`update fc_business_settings set environment='production' where id`);
  await role('service_role');
  await expect(rpc('fc_import_legacy', [plan])).rejects.toThrow('development-only');
});

test('owner partial updates preserve required fields and cannot change units after ordering', async () => {
  const { rp, v } = await variant('available_stock', false, 5);
  await role('authenticated', owner);
  const updated = await rpc<{ id: string; name: string; price_paise: number }>('fc_configure', [
    'variant',
    { id: v, price_paise: 8000 },
  ]);
  expect(updated.name).toBe('Test pack');
  expect(updated.price_paise).toBe(8000);
  const order = await checkout(request(rp));
  await role('authenticated', owner);
  await rpc('fc_configure', ['round_product', { id: rp, price_paise: 9000 }]);
  expect((await rpc<Receipt>('fc_admin_order', [order.id])).estimated_total_paise).toBe(6000);
  await expect(rpc('fc_configure', ['variant', { id: v, unit_code: 'piece' }])).rejects.toThrow(
    'new variant',
  );
  await expect(rpc('fc_configure', ['settings', { environment: 'production' }])).rejects.toThrow(
    'Invalid configuration',
  );
});

test('order status history records transitions once and payment status stays independent of delivery', async () => {
  const { rp } = await variant('available_stock', false, 2);
  const order = await checkout(request(rp));
  expect(order.status_history.map((h) => h.status)).toEqual(['received']);
  expect(order.payment.payment_status).toBe('unbilled');
  await role('authenticated', staff);
  await rpc('fc_set_order_status', [order.id, 'confirmed']);
  await rpc('fc_set_order_status', [order.id, 'confirmed']);
  const packed = await rpc<Receipt>('fc_finalise_invoice', [order.id, { [order.items[0].id]: 1 }]);
  expect(packed.payment.payment_status).toBe('unpaid');
  const delivered = await rpc<Receipt>('fc_set_order_status', [order.id, 'delivered']);
  expect(delivered.payment.payment_status).toBe('unpaid');
  expect(delivered.status_history.map((h) => h.status)).toEqual([
    'received',
    'confirmed',
    'packed',
    'delivered',
  ]);
  await rpc('fc_record_payment', [packed.invoice.id, randomUUID(), 'cash', 2000, null]);
  expect((await rpc<Receipt>('fc_admin_order', [order.id])).payment).toMatchObject({
    payment_status: 'partially_paid',
    paid_paise: 2000,
    balance_paise: 4000,
  });
  await rpc('fc_record_payment', [
    packed.invoice.id,
    randomUUID(),
    'upi',
    4000,
    'SYNTHETIC-PAYMENT-STATUS',
  ]);
  expect((await rpc<Receipt>('fc_admin_order', [order.id])).payment.payment_status).toBe('paid');
  await role('authenticated', stranger);
  expect(await sql('select * from fc_order_status_history')).toEqual([]);
  expect(await sql('select * from fc_order_payment_summaries')).toEqual([]);
  await expect(rpc('fc_admin_order', [order.id])).rejects.toThrow('Staff authorization');
});

test('limited stock becomes available again after cancellation while unlimited preorders remain available', async () => {
  const limited = await variant('available_stock', false, 1);
  const unlimited = await variant('preorder', false, 0);
  const order = await checkout(request(limited.rp));
  await checkout(request(unlimited.rp, 100));
  await role('anon');
  const before = await rpc<{ products: { id: string; available: boolean }[] }>('fc_catalogue');
  expect(before.products.find((p) => p.id === limited.rp)?.available).toBe(false);
  expect(before.products.find((p) => p.id === unlimited.rp)?.available).toBe(true);
  await role('service_role');
  await rpc('fc_guest_order', [order.id, token, true]);
  await role('anon');
  const after = await rpc<{ products: { id: string; available: boolean }[] }>('fc_catalogue');
  expect(after.products.find((p) => p.id === limited.rp)?.available).toBe(true);
});

test('every application table has RLS and the payment view uses invoker security', async () => {
  await role('postgres');
  const tables = await sql<{ relname: string; relrowsecurity: boolean }>(
    `select c.relname,c.relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relname like 'fc_%'`,
  );
  expect(tables.length).toBe(26);
  expect(tables.every((t) => t.relrowsecurity)).toBe(true);
  const views = await sql<{ reloptions: string[] }>(
    `select reloptions from pg_class where oid='public.fc_order_payment_summaries'::regclass`,
  );
  expect(views[0].reloptions).toContain('security_invoker=true');
  await role('anon');
  await expect(sql('select * from fc_order_payment_summaries')).rejects.toThrow(
    'permission denied',
  );
  await expect(sql('select * from fc_order_status_history')).rejects.toThrow('permission denied');
});

test('both weekend days are available without public prices and Sunday orders can be billed at actual delivery prices', async () => {
  const { rp, v } = await variant('preorder', true, 2000);
  const sunday = (
    await sql<{ id: string }>(
      `insert into fc_delivery_rounds(delivery_date,opens_at,cutoff_at,cancellation_cutoff_at,delivery_starts_at,active)
    select delivery_date+1,opens_at,cutoff_at,cancellation_cutoff_at,delivery_starts_at+interval '1 day',true from fc_delivery_rounds where id=$1 on conflict(delivery_date) do update set opens_at=excluded.opens_at,cutoff_at=excluded.cutoff_at,cancellation_cutoff_at=excluded.cancellation_cutoff_at,active=true returning id`,
      [round],
    )
  )[0].id;
  const sundayProduct = (
    await sql<{ id: string }>(
      `insert into fc_round_products(round_id,variant_id,price_paise,inventory_mode) values($1,$2,0,'preorder') returning id`,
      [sunday, v],
    )
  )[0].id;
  await role('anon');
  const catalogue = await rpc<{
    rounds: { id: string }[];
    products: { price_paise: number | null }[];
  }>('fc_catalogue');
  expect(catalogue.rounds.map((item) => item.id)).toEqual(expect.arrayContaining([round, sunday]));
  expect(catalogue.products.every((item) => item.price_paise === null)).toBe(true);
  await expect(rpc('fc_bill_order', [sunday, {}, {}])).rejects.toThrow();
  const order = await checkout({ ...request(sundayProduct, 500), round_id: sunday });
  const item = order.items[0].id;
  await role('authenticated', staff);
  await expect(rpc('fc_bill_order', [order.id, { [item]: 525 }, {}])).rejects.toThrow(
    'all actual prices',
  );
  const billed = await rpc<Receipt>('fc_bill_order', [order.id, { [item]: 525 }, { [item]: 8000 }]);
  expect(billed.invoice.total_paise).toBe(4200);
  expect(
    (await rpc<Receipt>('fc_bill_order', [order.id, { [item]: 525 }, { [item]: 8000 }])).invoice.id,
  ).toBe(billed.invoice.id);
  await expect(rpc('fc_bill_order', [order.id, { [item]: 525 }, { [item]: 9000 }])).rejects.toThrow(
    'different prices',
  );
  expect(rp).toBeTruthy();
});

test('ordering ignores opening and cutoff times while respecting inactive and past delivery days', async () => {
  const { rp } = await variant();
  await sql(
    `update fc_delivery_rounds set opens_at=now()+interval '1 day', cutoff_at=now()+interval '2 days' where id=$1`,
    [round],
  );
  expect((await checkout(request(rp))).status).toBe('received');
  await role('anon');
  const catalogue = await rpc<{ rounds: { id: string; accepting_orders: boolean }[] }>(
    'fc_catalogue',
  );
  expect(catalogue.rounds.find((item) => item.id === round)?.accepting_orders).toBe(true);
  await role('postgres');
  await sql('update fc_delivery_rounds set active=false where id=$1', [round]);
  await expect(checkout(request(rp))).rejects.toThrow('Invalid weekend delivery round');
  await role('postgres');
  await sql(
    `update fc_delivery_rounds set active=true,delivery_date=delivery_date-28,opens_at=opens_at-interval '28 days',cutoff_at=cutoff_at-interval '28 days',cancellation_cutoff_at=cancellation_cutoff_at-interval '28 days',delivery_starts_at=delivery_starts_at-interval '28 days' where id=$1`,
    [round],
  );
  await expect(checkout(request(rp))).rejects.toThrow('Invalid weekend delivery round');
});
