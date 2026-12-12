import { expect, test } from 'vitest';
import { developmentDatabase } from '../../scripts/database-harness';

test('one simple item creates both weekend listings, supports weekly prices and reversible availability, and requires an owner', async () => {
  const db = await developmentDatabase();
  try {
    await db.exec(`insert into auth.users values('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002');
  insert into fc_staff_profiles(user_id,role) values('10000000-0000-4000-8000-000000000001','owner'),('10000000-0000-4000-8000-000000000002','staff');`);
    const dates = (
      await db.query<{ delivery_date: string }>(
        `select delivery_date::text from fc_delivery_rounds where extract(dow from delivery_date)=6 and delivery_date>=(now() at time zone 'Asia/Kolkata')::date order by delivery_date limit 2`,
      )
    ).rows;
    const request = {
      weekend: dates[0].delivery_date,
      variant_id: '20000000-0000-4000-8000-000000000001',
      name: 'Fresh tomatoes',
      unit: 'kg',
      price_paise: 6000,
      available: true,
    };
    await db.exec(
      `select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false); set role authenticated;`,
    );
    const save = (input: unknown) => db.query('select fc_save_weekend_item($1)', [input]);
    await save(request);
    await save(request);
    expect(
      (await db.query<{ n: number }>('select count(*)::integer n from fc_products')).rows[0].n,
    ).toBe(1);
    expect(
      (await db.query<{ n: number }>('select count(*)::integer n from fc_round_products')).rows[0]
        .n,
    ).toBe(2);
    await save({ ...request, weekend: dates[1].delivery_date, price_paise: 7500 });
    async function listings(weekend: string) {
      return (
        await db.query<{ price_paise: number; listed: boolean }>(
          `select rp.price_paise,rp.listed from fc_round_products rp join fc_delivery_rounds r on r.id=rp.round_id where r.delivery_date between $1::date and $1::date+1`,
          [weekend],
        )
      ).rows;
    }
    expect(await listings(dates[0].delivery_date)).toEqual([
      { price_paise: 6000, listed: true },
      { price_paise: 6000, listed: true },
    ]);
    expect(await listings(dates[1].delivery_date)).toEqual([
      { price_paise: 7500, listed: true },
      { price_paise: 7500, listed: true },
    ]);
    await save({ ...request, available: false });
    expect((await listings(request.weekend)).every((r) => !r.listed)).toBe(true);
    await save({ ...request, price_paise: 6500 });
    expect((await listings(request.weekend)).every((r) => r.listed && r.price_paise === 6500)).toBe(
      true,
    );
    await expect(save({ ...request, price_paise: 0 })).rejects.toThrow('greater than zero');
    await db.exec(
      `reset role;select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',false);set role authenticated;`,
    );
    await expect(save(request)).rejects.toThrow();
    await db.exec('reset role;set role anon');
    await expect(save(request)).rejects.toThrow();
  } finally {
    await db.close();
  }
});

test('changing an existing selling type preserves pending order units and is retry safe', async () => {
  const db = await developmentDatabase();
  try {
    await db.exec(
      `insert into auth.users values('10000000-0000-4000-8000-000000000001');insert into fc_staff_profiles(user_id,role) values('10000000-0000-4000-8000-000000000001','owner');select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);set role authenticated;`,
    );
    const weekend = (
      await db.query<{ d: string }>(
        `select delivery_date::text d from fc_delivery_rounds where extract(dow from delivery_date)=6 and delivery_date>=(now() at time zone 'Asia/Kolkata')::date order by delivery_date limit 1`,
      )
    ).rows[0].d;
    const request = {
      variant_id: '20000000-0000-4000-8000-000000000001',
      weekend,
      name: 'Curry leaves',
      unit: 'kg',
      price_paise: 6000,
      available: true,
    };
    await db.query('select fc_save_weekend_item($1)', [request]);
    const rp = (
      await db.query<{ id: string; round_id: string }>(
        `select rp.id,rp.round_id from fc_round_products rp join fc_delivery_rounds r on r.id=rp.round_id where r.delivery_date=$1`,
        [weekend],
      )
    ).rows[0];
    await db.exec('reset role');
    const order = (
      await db.query<{ o: { id: string } }>('select fc_place_order($1,$2) o', [
        {
          idempotency_key: '30000000-0000-4000-8000-000000000001',
          round_id: rp.round_id,
          customer: 'Resident',
          phone: '9999999999',
          service_area: 'SJR Parkway Homes',
          fulfilment: 'delivery',
          address: 'B-101',
          items: [{ round_product_id: rp.id, quantity: 250 }],
        },
        'a'.repeat(64),
      ])
    ).rows[0].o;
    await db.exec('set role authenticated');
    const edit = { ...request, unit: 'bundle', price_paise: 500 };
    await db.query('select fc_save_weekend_item($1)', [edit]);
    await db.query('select fc_save_weekend_item($1)', [edit]);
    const variants = (
      await db.query<{
        unit_code: string;
        active: boolean;
        replaced_by: string | null;
        id: string;
      }>('select id,unit_code,active,replaced_by from fc_product_variants order by created_at')
    ).rows;
    expect(variants).toHaveLength(2);
    expect(variants[0].unit_code).toBe('gram');
    expect(variants[0].active).toBe(false);
    expect(variants[0].replaced_by).toBe(variants[1].id);
    expect(variants[1].unit_code).toBe('bundle');
    expect(variants[1].active).toBe(true);
    const item = (
      await db.query<{ unit_code: string; requested_quantity: number; pricing_quantity: number }>(
        'select unit_code,requested_quantity,pricing_quantity from fc_order_items where order_id=$1',
        [order.id],
      )
    ).rows[0];
    expect(item).toEqual({ unit_code: 'gram', requested_quantity: 250, pricing_quantity: 1000 });
    const sale = (
      await db.query<{ s: { total_paise: number } }>('select fc_save_sale($1) s', [
        {
          key: '40000000-0000-4000-8000-000000000001',
          order_id: order.id,
          method: 'cash',
          items: [{ variant_id: request.variant_id, quantity: 250 }],
        },
      ])
    ).rows[0].s;
    expect(sale.total_paise).toBe(1500);
  } finally {
    await db.close();
  }
});
