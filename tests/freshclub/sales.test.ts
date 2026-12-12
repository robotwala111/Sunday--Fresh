import { expect, test } from 'vitest';
import { developmentDatabase } from '../../scripts/database-harness';

test('simple sales use configured gram prices, save without invoices or stock, retry once and protect payment records', async () => {
  const db = await developmentDatabase();
  try {
    await db.exec(`insert into auth.users values('10000000-0000-4000-8000-000000000001');
   insert into fc_staff_profiles(user_id,role) values('10000000-0000-4000-8000-000000000001','owner');
   insert into fc_products(id,name) values('20000000-0000-4000-8000-000000000001','Tomato');
   insert into fc_product_variants(id,product_id,sku,name,unit_code,pricing_mode,price_paise,pricing_quantity,min_quantity,quantity_step)
   values('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','sales-tomato','Loose','gram','actual_weight',8050,1000,1,1);
   select fc_catalogue();`);
    const round = (
      await db.query<{ id: string }>(
        'select id from fc_delivery_rounds order by delivery_date limit 1',
      )
    ).rows[0].id;
    await db.query('update fc_round_products set price_paise=9000 where round_id=$1', [round]);
    await db.exec(
      `select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false); set role authenticated;`,
    );
    const request = {
      key: '40000000-0000-4000-8000-000000000001',
      round_id: round,
      customer: 'Resident',
      flat: 'B-101',
      method: 'pending',
      items: [
        { variant_id: '30000000-0000-4000-8000-000000000001', quantity: 755, price_paise: 1 },
      ],
    };
    async function save(input: unknown) {
      return (
        await db.query<{
          s: { id: string; total_paise: number; items: { price_paise: number }[] };
        }>('select fc_save_sale($1) s', [input])
      ).rows[0].s;
    }
    const sale = await save(request);
    expect(sale.total_paise).toBe(6795);
    expect(sale.items[0].price_paise).toBe(9000);
    expect((await save(request)).id).toBe(sale.id);
    await expect(save({ ...request, method: 'cash' })).rejects.toThrow('retry details changed');
    await db.query('select fc_set_sale_payment($1,$2)', [sale.id, 'cash']);
    await expect(db.query('select fc_set_sale_payment($1,$2)', [sale.id, 'upi'])).rejects.toThrow(
      'not pending',
    );
    await db.exec('reset role');
    expect(
      (await db.query<{ n: number }>('select count(*)::integer n from fc_invoices')).rows[0].n,
    ).toBe(0);
    expect(
      (await db.query<{ n: number }>('select count(*)::integer n from fc_sales')).rows[0].n,
    ).toBe(1);
    await db.exec('set role anon');
    await expect(
      save({ ...request, key: '40000000-0000-4000-8000-000000000002' }),
    ).rejects.toThrow();
    await expect(db.query('select * from fc_sales')).rejects.toThrow();
  } finally {
    await db.close();
  }
});

test('billing a preorder completes it, releases reservations and prevents a second sale', async () => {
  const db = await developmentDatabase();
  try {
    await db.exec(`insert into auth.users values('10000000-0000-4000-8000-000000000001');
   insert into fc_staff_profiles(user_id,role) values('10000000-0000-4000-8000-000000000001','owner');
   insert into fc_products(id,name) values('20000000-0000-4000-8000-000000000001','Tomato');
   insert into fc_product_variants(id,product_id,sku,name,unit_code,pricing_mode,price_paise,pricing_quantity,min_quantity,quantity_step)
   values('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','order-tomato','Loose','gram','actual_weight',8000,1000,1,1);
   select fc_catalogue();`);
    const row = (
      await db.query<{ id: string; round_id: string }>(
        `select rp.id,rp.round_id from fc_round_products rp join fc_delivery_rounds r on r.id=rp.round_id order by r.delivery_date limit 1`,
      )
    ).rows[0];
    const order = (
      await db.query<{ o: { id: string } }>('select fc_place_order($1,$2) o', [
        {
          idempotency_key: '40000000-0000-4000-8000-000000000001',
          round_id: row.round_id,
          customer: 'Resident',
          phone: '9999999999',
          service_area: 'SJR Parkway Homes',
          fulfilment: 'delivery',
          address: 'B-101',
          items: [{ round_product_id: row.id, quantity: 500 }],
        },
        'a'.repeat(64),
      ])
    ).rows[0].o;
    await db.exec(
      `select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false); set role authenticated;`,
    );
    const sale = {
      key: '40000000-0000-4000-8000-000000000002',
      order_id: order.id,
      customer: 'Resident',
      flat: 'B-101',
      method: 'upi',
      items: [{ variant_id: '30000000-0000-4000-8000-000000000001', quantity: 525 }],
    };
    await db.query('select fc_save_sale($1)', [sale]);
    await expect(
      db.query('select fc_save_sale($1)', [
        { ...sale, key: '40000000-0000-4000-8000-000000000003' },
      ]),
    ).rejects.toThrow('unavailable');
    expect(
      (await db.query<{ status: string }>('select status from fc_orders where id=$1', [order.id]))
        .rows[0].status,
    ).toBe('delivered');
    expect(
      (
        await db.query<{ fulfilled_quantity: number }>(
          'select fulfilled_quantity from fc_order_items where order_id=$1',
          [order.id],
        )
      ).rows[0].fulfilled_quantity,
    ).toBe(525);
    expect(
      (await db.query<{ reserved: number }>('select reserved from fc_inventory_balances')).rows[0]
        .reserved,
    ).toBe(0);
  } finally {
    await db.close();
  }
});
