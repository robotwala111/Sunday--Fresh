import { validateProductImage, productImageExtension } from '../lib/product-images';
import { supabase } from '../lib/supabase';
import type { Json, Tables } from '../types/database.generated';

function client() {
  if (!supabase) throw new Error('Supabase is not configured.');
  return supabase;
}

async function allRows<T>(
  loadPage: (
    start: number,
    end: number,
  ) => PromiseLike<{
    data: T[] | null;
    error: { message: string } | null;
  }>,
) {
  const rows: T[] = [];
  for (let start = 0; ; start += 500) {
    const { data, error } = await loadPage(start, start + 499);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page);
    if (page.length < 500) return rows;
  }
}

export async function getAdminWorkspace() {
  const db = client();
  const [sales, categories, products, variants, units, rounds, roundProducts, orders, orderItems] =
    await Promise.all([
      allRows<Tables<'fc_sales'>>((start, end) =>
        db.from('fc_sales').select('*').order('sold_at', { ascending: false }).range(start, end),
      ),
      allRows<Tables<'fc_categories'>>((start, end) =>
        db
          .from('fc_categories')
          .select('*')
          .order('sort_order', { ascending: true })
          .range(start, end),
      ),
      allRows<Tables<'fc_products'>>((start, end) =>
        db.from('fc_products').select('*').order('name', { ascending: true }).range(start, end),
      ),
      allRows<Tables<'fc_product_variants'>>((start, end) =>
        db
          .from('fc_product_variants')
          .select('*')
          .order('name', { ascending: true })
          .range(start, end),
      ),
      allRows<Tables<'fc_units'>>((start, end) =>
        db.from('fc_units').select('*').order('label', { ascending: true }).range(start, end),
      ),
      allRows<Tables<'fc_delivery_rounds'>>((start, end) =>
        db
          .from('fc_delivery_rounds')
          .select('*')
          .order('delivery_date', { ascending: false })
          .range(start, end),
      ),
      allRows<Tables<'fc_round_products'>>((start, end) =>
        db.from('fc_round_products').select('*').range(start, end),
      ),
      allRows<Tables<'fc_orders'>>((start, end) =>
        db
          .from('fc_orders')
          .select('*')
          .order('created_at', { ascending: false })
          .range(start, end),
      ),
      allRows<Tables<'fc_order_items'>>((start, end) =>
        db.from('fc_order_items').select('*').range(start, end),
      ),
    ]);
  return {
    sales,
    categories,
    products,
    variants,
    units,
    rounds,
    roundProducts,
    orders,
    orderItems,
  };
}

export async function getStaffOrder(orderId: string) {
  const { data, error } = await client().rpc('fc_admin_order', { p_order_id: orderId });
  if (error) throw error;
  return data;
}

export async function setOrderStatus(
  orderId: string,
  status: 'confirmed' | 'delivered' | 'cancelled',
) {
  const { data, error } = await client().rpc('fc_set_order_status', {
    p_order_id: orderId,
    p_status: status,
  });
  if (error) throw error;
  return data;
}

export async function configureBusiness(
  entity: 'category' | 'product' | 'variant' | 'round' | 'round_product' | 'unit' | 'settings',
  values: Record<string, Json>,
) {
  const { data, error } = await client().rpc('fc_configure', { p_entity: entity, p_data: values });
  if (error) throw error;
  return data;
}

export async function uploadProductImage(file: File) {
  validateProductImage(file);
  const path = `products/${crypto.randomUUID()}.${productImageExtension(file.type)}`;
  const { error } = await client()
    .storage.from('freshclub-products')
    .upload(path, file, { contentType: file.type, cacheControl: '31536000', upsert: false });
  if (error) throw error;
  return path;
}
export async function removeUnusedProductImage(path: string) {
  const { error } = await client().storage.from('freshclub-products').remove([path]);
  if (error) console.error('Unable to remove unused product photo.', error.message);
}

export async function saveSale(request: Json) {
  const { data, error } = await client().rpc('fc_save_sale', { p_request: request });
  if (error) throw error;
  return data;
}
export async function settleSale(saleId: string, method: 'cash' | 'upi') {
  const { error } = await client().rpc('fc_set_sale_payment', {
    p_sale_id: saleId,
    p_method: method,
  });
  if (error) throw error;
}

export async function saveWeekendItem(request: Json) {
  const { error } = await client().rpc('fc_save_weekend_item', { p_request: request });
  if (error) throw error;
}
