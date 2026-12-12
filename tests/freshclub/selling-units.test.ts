import { expect, test } from 'vitest';
import { developmentDatabase } from '../../scripts/database-harness';
import { randomUUID } from 'node:crypto';

test('kg, pieces, bundles and fixed amounts calculate accurately with explicit selling types', async () => {
  const db = await developmentDatabase();
  try {
    await db.exec(
      `insert into auth.users values('10000000-0000-4000-8000-000000000001');insert into fc_staff_profiles(user_id,role) values('10000000-0000-4000-8000-000000000001','owner');select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);set role authenticated;`,
    );
    const date = (
      await db.query<{ d: string }>(
        `select delivery_date::text d from fc_delivery_rounds where extract(dow from delivery_date)=6 and delivery_date>=(now() at time zone 'Asia/Kolkata')::date order by delivery_date limit 1`,
      )
    ).rows[0].d;
    const variants: Record<string, string> = {};
    for (const [unit, name, price] of [
      ['kg', 'Tomato', 4000],
      ['piece', 'Corn', 3000],
      ['bundle', 'Spinach', 2000],
      ['portion', 'Curry leaves', 500],
    ] as const) {
      variants[unit] = randomUUID();
      await db.query('select fc_save_weekend_item($1)', [
        {
          variant_id: variants[unit],
          weekend: date,
          name,
          unit,
          price_paise: price,
          available: true,
        },
      ]);
    }
    const round = (
      await db.query<{ id: string }>('select id from fc_delivery_rounds where delivery_date=$1', [
        date,
      ])
    ).rows[0].id;
    const save = async (items: unknown[]) =>
      (
        await db.query<{
          s: { total_paise: number; items: { unit: string; total_paise: number }[] };
        }>('select fc_save_sale($1) s', [
          { key: randomUUID(), round_id: round, method: 'cash', items },
        ])
      ).rows[0].s;
    const sale = await save([
      { variant_id: variants.kg, quantity: 750 },
      { variant_id: variants.piece, quantity: 3 },
      { variant_id: variants.bundle, quantity: 2 },
      { variant_id: variants.portion, quantity: 1, amount_paise: 750 },
    ]);
    expect(sale.total_paise).toBe(16750);
    expect(sale.items.find((i) => i.unit === 'portion')?.total_paise).toBe(750);
    for (const amount of [500, 1000])
      expect(
        (await save([{ variant_id: variants.portion, quantity: 1, amount_paise: amount }]))
          .total_paise,
      ).toBe(amount);
    await expect(
      save([{ variant_id: variants.piece, quantity: 1, amount_paise: 500 }]),
    ).rejects.toThrow('only for fixed');
    await expect(
      save([{ variant_id: variants.portion, quantity: 1, amount_paise: -5 }]),
    ).rejects.toThrow('valid fixed');
    await expect(save([{ variant_id: variants.bundle, quantity: 1.5 }])).rejects.toThrow('whole');
  } finally {
    await db.close();
  }
});
