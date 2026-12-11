import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { z } from 'zod';

async function main() {
  // Import only the existing public product catalogue; never fetch customer records.
  const response = await fetch('https://sunday-fresh.vercel.app/api/catalog');
  if (!response.ok) throw new Error('Existing public catalogue is unavailable.');
  const source = z
    .object({
      catalog: z.object({
        products: z
          .array(
            z.object({
              id: z.string().regex(/^[a-zA-Z0-9-]{1,100}$/),
              name: z.string().min(1).max(100),
              unit: z.enum(['', 'piece', 'bunch', 'egg']),
              available: z.boolean(),
            }),
          )
          .min(1)
          .max(100),
      }),
    })
    .parse(await response.json());
  const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
  const statements = [
    'begin;',
    "insert into public.fc_categories(name,slug) values('Fresh vegetables','vegetables') on conflict(slug) do nothing;",
  ];
  for (const product of source.catalog.products) {
    const weight = !product.unit;
    statements.push(
      `insert into public.fc_products(name,category_id,legacy_id,active) select ${quote(product.name)},id,${quote(product.id)},${product.available} from public.fc_categories where slug='vegetables' on conflict(legacy_id) do nothing;`,
    );
    statements.push(
      `insert into public.fc_product_variants(product_id,sku,name,unit_code,pricing_mode,pricing_quantity,min_quantity,quantity_step) select id,${quote('legacy-' + product.id)},${quote(weight ? 'By weight' : product.unit)},${quote(weight ? 'gram' : product.unit)},${quote(weight ? 'actual_weight' : 'fixed_pack')},${weight ? 1000 : 1},${weight ? 250 : 1},${weight ? 250 : 1} from public.fc_products where legacy_id=${quote(product.id)} on conflict(sku) do nothing;`,
    );
  }
  statements.push(`insert into public.fc_delivery_rounds(delivery_date,opens_at,cutoff_at,cancellation_cutoff_at,delivery_starts_at,active,announcement)
select d,now()-interval '1 minute',(d::timestamp at time zone 'Asia/Kolkata')-interval '1 hour',(d::timestamp at time zone 'Asia/Kolkata')-interval '1 hour',((d::text||' 08:00:00')::timestamp at time zone 'Asia/Kolkata'),true,'Fresh groceries delivered to your flat. Pay by cash or UPI after your final bill is confirmed.'
from (select ((now() at time zone 'Asia/Kolkata')::date + ((6-extract(dow from now() at time zone 'Asia/Kolkata')::integer+7)%7) + offset_day) d from generate_series(0,1) offset_day) days
on conflict(delivery_date) do nothing;`);
  statements.push(
    `insert into public.fc_round_products(round_id,variant_id,price_paise,inventory_mode,listed)
select r.id,v.id,0,'preorder',p.active from public.fc_delivery_rounds r cross join public.fc_product_variants v join public.fc_products p on p.id=v.product_id
where r.active and r.delivery_date >= (now() at time zone 'Asia/Kolkata')::date and v.sku like 'legacy-%' on conflict(round_id,variant_id) do nothing;`,
    'commit;',
  );
  await mkdir('local-backups', { recursive: true });
  const file = resolve('local-backups/catalogue-launch.sql');
  await writeFile(file, statements.join('\n'));
  try {
    execFileSync(
      process.execPath,
      [
        resolve('node_modules/supabase/dist/supabase.js'),
        'db',
        'query',
        '--remote=ijsdcjcihqzhieyaxhyk',
        '--yes',
        '--file',
        file,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    console.log(
      `Imported ${source.catalog.products.length} public products and prepared the coming weekend; existing records retained.`,
    );
  } catch {
    throw new Error('Catalogue import failed; inspect the saved SQL locally.');
  }
}
void main().catch(() => {
  console.error('Catalogue import failed; no credentials logged.');
  process.exitCode = 1;
});
