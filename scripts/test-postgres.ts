import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import pg from 'pg';
import { supabaseTestBootstrap } from './database-harness';
import { createCommerceHandler } from '../supabase/functions/commerce/handler';

let stage = 'local Docker startup';
const container = `freshclub-validation-${process.pid}-${Date.now()}`;
const password = randomBytes(32).toString('hex');
let started = false;
const token = 'a'.repeat(64);
const staff = '10000000-0000-4000-8000-000000000002';
const stranger = '10000000-0000-4000-8000-000000000003';
function docker(args: string[]) {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, POSTGRES_PASSWORD: password },
    timeout: 60000,
  }).trim();
}
async function main() {
  // Dedicated disposable local container. This script cannot target any remote database.
  docker(['image', 'inspect', 'postgres:17-alpine']);
  docker([
    'run',
    '-d',
    '--rm',
    '--name',
    container,
    '--env',
    'POSTGRES_PASSWORD',
    '-p',
    '127.0.0.1::5432',
    'postgres:17-alpine',
  ]);
  started = true;
  const port = Number(docker(['port', container, '5432/tcp']).split(':').at(-1));
  if (!Number.isInteger(port) || port < 1) throw new Error('Local port unavailable');
  const pool = new pg.Pool({
    host: '127.0.0.1',
    port,
    user: 'postgres',
    password,
    database: 'postgres',
    max: 12,
    connectionTimeoutMillis: 1000,
  });
  try {
    let ready = false;
    for (let i = 0; i < 60; i++) {
      try {
        await pool.query('select 1');
        ready = true;
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    if (!ready) throw new Error('Local server not ready');
    stage = 'migration validation on PostgreSQL 17';
    await pool.query(supabaseTestBootstrap);
    for (const name of (await readdir('supabase/migrations'))
      .filter((n) => n.endsWith('.sql'))
      .sort())
      await pool.query(await readFile(`supabase/migrations/${name}`, 'utf8'));
    await pool.query('insert into auth.users values($1),($2)', [staff, stranger]);
    await pool.query("insert into public.fc_staff_profiles(user_id,role) values($1,'staff')", [
      staff,
    ]);
    const round = (
      await pool.query(`insert into public.fc_delivery_rounds(delivery_date,opens_at,cutoff_at,cancellation_cutoff_at,delivery_starts_at,active)
      select d,now()-interval '1 day',now()+interval '1 day',now()+interval '1 day',d::timestamp at time zone 'Asia/Kolkata',true
      from (select ((now() at time zone 'Asia/Kolkata')::date+(13-extract(dow from now() at time zone 'Asia/Kolkata')::integer)) d) x returning id`)
    ).rows[0].id as string;
    async function rpc(name: string, args: unknown[], role = 'service_role', user = '') {
      assert(['service_role', 'authenticated', 'anon'].includes(role));
      const client = await pool.connect();
      try {
        await client.query('begin');
        await client.query(`set local role ${role}`);
        await client.query(`select set_config('request.jwt.claim.sub',$1,true)`, [user]);
        const result = await client.query(
          `select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')}) result`,
          args,
        );
        await client.query('commit');
        return result.rows[0].result;
      } catch (error) {
        await client.query('rollback');
        throw error;
      } finally {
        client.release();
      }
    }
    async function variant(stock: number) {
      const product = (
        await pool.query(
          `insert into public.fc_products(name) values('Synthetic concurrency pack') returning id`,
        )
      ).rows[0].id;
      const v = (
        await pool.query(
          `insert into public.fc_product_variants(product_id,sku,name,unit_code,pricing_mode,price_paise) values($1,$2,'Synthetic pack','pack','fixed_pack',6000) returning id`,
          [product, randomUUID()],
        )
      ).rows[0].id as string;
      const rp = (
        await pool.query(
          `insert into public.fc_round_products(round_id,variant_id,price_paise,inventory_mode) values($1,$2,6000,'available_stock') returning id`,
          [round, v],
        )
      ).rows[0].id as string;
      await pool.query(
        'insert into public.fc_inventory_balances(variant_id,on_hand) values($1,$2)',
        [v, stock],
      );
      return { v, rp };
    }
    const request = (rp: string) => ({
      idempotency_key: randomUUID(),
      round_id: round,
      customer: 'Synthetic Customer',
      phone: '9999999999',
      service_area: 'SJR Parkway Homes',
      fulfilment: 'pickup',
      address: '',
      notes: '',
      items: [{ round_product_id: rp, quantity: 1 }],
    });
    const place = (payload: ReturnType<typeof request>) =>
      rpc('fc_place_order', [JSON.stringify(payload), token]);
    stage = 'concurrent last-stock reservations';
    const last = await variant(1);
    const contenders = await Promise.allSettled([place(request(last.rp)), place(request(last.rp))]);
    assert.equal(contenders.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(
      (await pool.query('select reserved from fc_inventory_balances where variant_id=$1', [last.v]))
        .rows[0].reserved,
      1,
    );
    stage = 'concurrent duplicate submissions';
    const duplicate = await variant(10);
    const payload = request(duplicate.rp);
    const replies = await Promise.all(Array.from({ length: 8 }, () => place(payload)));
    assert.equal(new Set(replies.map((r) => r.id)).size, 1);
    assert.equal(
      (
        await pool.query('select reserved from fc_inventory_balances where variant_id=$1', [
          duplicate.v,
        ])
      ).rows[0].reserved,
      1,
    );
    stage = 'cancellation versus packing race';
    const race = await variant(1);
    const order = await place(request(race.rp));
    const outcomes = await Promise.allSettled([
      rpc('fc_guest_order', [order.id, token, true]),
      rpc(
        'fc_finalise_invoice',
        [order.id, JSON.stringify({ [order.items[0].id]: 1 })],
        'authenticated',
        staff,
      ),
    ]);
    assert.equal(outcomes.filter((r) => r.status === 'fulfilled').length, 1);
    const balance = (
      await pool.query('select on_hand,reserved from fc_inventory_balances where variant_id=$1', [
        race.v,
      ])
    ).rows[0];
    assert.equal(balance.reserved, 0);
    assert([0, 1].includes(balance.on_hand));
    stage = 'concurrent payment recording';
    const paymentVariant = await variant(1);
    const billOrder = await place(request(paymentVariant.rp));
    const packed = await rpc(
      'fc_finalise_invoice',
      [billOrder.id, JSON.stringify({ [billOrder.items[0].id]: 1 })],
      'authenticated',
      staff,
    );
    const payments = await Promise.allSettled([
      rpc(
        'fc_record_payment',
        [packed.invoice.id, randomUUID(), 'cash', 6000, null],
        'authenticated',
        staff,
      ),
      rpc(
        'fc_record_payment',
        [packed.invoice.id, randomUUID(), 'cash', 6000, null],
        'authenticated',
        staff,
      ),
    ]);
    assert.equal(payments.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(
      Number(
        (
          await pool.query('select sum(amount_paise) amount from fc_payments where invoice_id=$1', [
            packed.invoice.id,
          ])
        ).rows[0].amount,
      ),
      6000,
    );
    stage = 'opposing basket lock order';
    const a = await variant(5),
      b = await variant(5);
    const basketA = request(a.rp);
    basketA.items.push({ round_product_id: b.rp, quantity: 1 });
    const basketB = {
      ...basketA,
      idempotency_key: randomUUID(),
      items: [...basketA.items].reverse(),
    };
    await Promise.all([place(basketA), place(basketB)]);
    const balances = await pool.query(
      'select reserved from fc_inventory_balances where variant_id=any($1::uuid[])',
      [[a.v, b.v]],
    );
    assert(balances.rows.every((r) => r.reserved === 2));
    stage = 'non-staff summary authorization';
    await assert.rejects(rpc('fc_admin_order', [billOrder.id], 'authenticated', stranger));
    await assert.rejects(rpc('fc_admin_order', [billOrder.id], 'anon'));
    stage = 'guest gateway integration against PostgreSQL';
    const gatewayVariant = await variant(1);
    const handler = createCommerceHandler({
      allowedOrigins: ['http://localhost:5173'],
      rateLimitSalt: 'local-synthetic-salt',
      rpc: async (name, args) => {
        try {
          return { data: await rpc(name, Object.values(args)), error: null };
        } catch (error) {
          const failure = error as { code?: string; message: string };
          return { data: null, error: { code: failure.code, message: failure.message } };
        }
      },
    });
    async function gateway(action: string, payload: unknown) {
      return handler(
        new Request('http://localhost/commerce', {
          method: 'POST',
          headers: {
            origin: 'http://localhost:5173',
            'content-type': 'application/json',
            'x-forwarded-for': '192.0.2.10',
          },
          body: JSON.stringify({ action, token, payload }),
        }),
      );
    }
    const created = await gateway('checkout', request(gatewayVariant.rp));
    assert.equal(created.status, 200);
    const createdOrder = (await created.json()) as { id: string };
    assert.equal((await gateway('track', { order_id: createdOrder.id })).status, 200);
    assert.equal((await gateway('cancel', { order_id: createdOrder.id })).status, 200);
    assert.equal(
      (
        await pool.query('select reserved from fc_inventory_balances where variant_id=$1', [
          gatewayVariant.v,
        ])
      ).rows[0].reserved,
      0,
    );
    console.log(
      JSON.stringify({
        engine: 'PostgreSQL 17',
        migrations: 'passed',
        independentConnections: true,
        concurrencyScenarios: 5,
        authorization: 'passed',
        guestGateway: 'checkout, tracking and cancellation passed',
        syntheticData: 'local disposable database only',
      }),
    );
  } finally {
    await pool.end();
  }
}
void main()
  .catch(() => {
    console.error(`Local PostgreSQL verification failed during ${stage}; credentials suppressed.`);
    process.exitCode = 1;
  })
  .finally(() => {
    if (started) {
      try {
        docker(['stop', container]);
      } catch {
        console.error('Temporary FreshClub validation container requires cleanup.');
        process.exitCode = 1;
      }
    }
  });
