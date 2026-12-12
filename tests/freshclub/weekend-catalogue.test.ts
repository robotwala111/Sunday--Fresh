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
