import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { loadEnvFile } from 'node:process';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
const sourceSchema = z.array(
  z.object({
    slug: z.string().regex(/^[a-z-]+$/),
    product: z.string(),
    title: z.string(),
    url: z.url(),
    source: z.url(),
    author: z.string(),
    license: z.string(),
    licenseUrl: z.string(),
  }),
);
async function main() {
  loadEnvFile('frontend/.env.local');
  loadEnvFile('supabase/.env.owner.local');
  const db = createClient(
    process.env.VITE_SUPABASE_URL!,
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const auth = await db.auth.signInWithPassword({
    email: process.env.FRESHCLUB_OWNER_EMAIL!,
    password: process.env.FRESHCLUB_OWNER_PASSWORD!,
  });
  if (auth.error) throw new Error('Owner authentication failed');
  try {
    const sources = sourceSchema.parse(
      JSON.parse(await readFile('data/product-image-sources.json', 'utf8')),
    );
    const { data: products, error } = await db.from('fc_products').select('id,name,image_path');
    if (error || !products) throw new Error('Catalogue read failed');
    await mkdir('local-backups/product-photos', { recursive: true });
    await writeFile('local-backups/product-photos/before.json', JSON.stringify(products, null, 2));
    let attached = 0;
    for (const entry of sources) {
      const product = products.find((p) => p.name === entry.product);
      if (!product) throw new Error(`Product missing: ${entry.product}`);
      if (product.image_path) {
        console.log(`Photo retained: ${product.name}`);
        continue;
      }
      const url = new URL(entry.url);
      if (!['upload.wikimedia.org', 'thumb.wikimedia.org'].includes(url.hostname))
        throw new Error('Unexpected image source');
      const response = await fetch(url, { headers: { 'User-Agent': 'FreshClubCatalogue/1.0' } });
      if (!response.ok)
        throw new Error(`Image download failed: ${entry.slug} (${response.status})`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const type = response.headers.get('content-type')?.split(';')[0];
      if (
        !type ||
        !['image/jpeg', 'image/png', 'image/webp'].includes(type) ||
        !bytes.length ||
        bytes.length > 2 * 1024 * 1024
      )
        throw new Error(`Invalid image: ${entry.slug}`);
      const extension = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg';
      const path = `products/catalogue/${entry.slug}.${extension}`;
      await writeFile(`local-backups/product-photos/${entry.slug}.${extension}`, bytes);
      const uploaded = await db.storage
        .from('freshclub-products')
        .upload(path, bytes, { contentType: type, cacheControl: '31536000', upsert: true });
      if (uploaded.error) throw new Error(`Image upload failed: ${entry.slug}`);
      const updated = await db.rpc('fc_configure', {
        p_entity: 'product',
        p_data: { id: product.id, image_path: path },
      });
      if (updated.error) throw new Error(`Image assignment failed: ${entry.slug}`);
      attached++;
      console.log(`Photo attached: ${product.name}`);
    }
    const result = await db
      .from('fc_products')
      .select('id', { count: 'exact', head: true })
      .is('image_path', null);
    if (result.error || result.count)
      throw new Error(`${result.count ?? 'Unknown'} products still need photos`);
    console.log(
      `Completed: ${attached} photos attached; all ${products.length} products have images.`,
    );
  } finally {
    await db.auth.signOut();
  }
}
void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Product image import failed');
  process.exitCode = 1;
});
