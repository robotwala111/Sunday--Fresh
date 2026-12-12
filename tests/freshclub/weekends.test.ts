import { expect, test } from 'vitest';
import { developmentDatabase } from '../../scripts/database-harness';

test('catalogue maintains weekend dates and preserves staff closures and product availability', async () => {
  const db = await developmentDatabase();
  try {
    const first = await db.query<{ id: string }>(
      'select id from fc_delivery_rounds order by delivery_date limit 1',
    );
    const id = first.rows[0].id;
    await db.query('update fc_delivery_rounds set active=false where id=$1', [id]);
    await db.exec('select fc_catalogue(); select fc_catalogue();');
    const result = await db.query<{ count: number; weekend_only: boolean }>(
      'select count(*)::integer as count, bool_and(extract(dow from delivery_date) in (0,6)) as weekend_only from fc_delivery_rounds',
    );
    expect(result.rows[0]).toEqual({ count: 8, weekend_only: true });
    const closed = await db.query<{ active: boolean }>(
      'select active from fc_delivery_rounds where id=$1',
      [id],
    );
    expect(closed.rows[0].active).toBe(false);
    await db.exec(`insert into fc_products(name) values('Weekend tomato');
      insert into fc_product_variants(product_id,sku,name,unit_code,pricing_mode,price_paise)
      select id,'weekend-test','Pack','pack','fixed_pack',0 from fc_products where name='Weekend tomato';
      select fc_catalogue();
      update fc_round_products set listed=false;
      select fc_catalogue();`);
    const listed = await db.query<{ count: number }>(
      'select count(*)::integer as count from fc_round_products where listed',
    );
    expect(listed.rows[0].count).toBe(0);
  } finally {
    await db.close();
  }
});
