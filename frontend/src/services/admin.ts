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
  const [
    categories,
    products,
    variants,
    units,
    rounds,
    roundProducts,
    inventory,
    orders,
    orderItems,
    invoices,
    invoiceItems,
    payments,
    paymentSummaries,
    expenses,
    purchases,
    purchaseItems,
    businessSettings,
  ] = await Promise.all([
    allRows<Tables<'fc_categories'>>((start, end) =>
      db.from('fc_categories').select('*').order('sort_order').range(start, end),
    ),
    allRows<Tables<'fc_products'>>((start, end) =>
      db.from('fc_products').select('*').order('name').range(start, end),
    ),
    allRows<Tables<'fc_product_variants'>>((start, end) =>
      db.from('fc_product_variants').select('*').order('name').range(start, end),
    ),
    allRows<Tables<'fc_units'>>((start, end) =>
      db.from('fc_units').select('*').order('label').range(start, end),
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
    allRows<Tables<'fc_inventory_balances'>>((start, end) =>
      db.from('fc_inventory_balances').select('*').range(start, end),
    ),
    allRows<Tables<'fc_orders'>>((start, end) =>
      db.from('fc_orders').select('*').order('created_at', { ascending: false }).range(start, end),
    ),
    allRows<Tables<'fc_order_items'>>((start, end) =>
      db.from('fc_order_items').select('*').range(start, end),
    ),
    allRows<Tables<'fc_invoices'>>((start, end) =>
      db.from('fc_invoices').select('*').order('issued_at', { ascending: false }).range(start, end),
    ),
    allRows<Tables<'fc_invoice_items'>>((start, end) =>
      db.from('fc_invoice_items').select('*').range(start, end),
    ),
    allRows<Tables<'fc_payments'>>((start, end) =>
      db.from('fc_payments').select('*').order('paid_at', { ascending: false }).range(start, end),
    ),
    allRows<Tables<'fc_order_payment_summaries'>>((start, end) =>
      db.from('fc_order_payment_summaries').select('*').range(start, end),
    ),
    allRows<Tables<'fc_business_expenses'>>((start, end) =>
      db
        .from('fc_business_expenses')
        .select('*')
        .order('spent_on', { ascending: false })
        .range(start, end),
    ),
    allRows<Tables<'fc_purchases'>>((start, end) =>
      db
        .from('fc_purchases')
        .select('*')
        .order('received_at', { ascending: false })
        .range(start, end),
    ),
    allRows<Tables<'fc_purchase_items'>>((start, end) =>
      db.from('fc_purchase_items').select('*').range(start, end),
    ),
    db
      .from('fc_business_settings')
      .select('*')
      .eq('id', true)
      .single()
      .then(({ data, error }) => {
        if (error) throw error;
        return data;
      }),
  ]);
  return {
    categories,
    products,
    variants,
    units,
    rounds,
    roundProducts,
    inventory,
    orders,
    orderItems,
    invoices,
    invoiceItems,
    payments,
    paymentSummaries,
    expenses,
    purchases,
    purchaseItems,
    businessSettings,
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

export async function finaliseInvoice(
  orderId: string,
  quantities: Record<string, number>,
  prices: Record<string, number>,
) {
  const { data, error } = await client().rpc('fc_bill_order', {
    p_order_id: orderId,
    p_quantities: quantities,
    p_prices: prices,
  });
  if (error) throw error;
  return data;
}

export async function recordPayment(input: {
  invoiceId: string;
  idempotencyKey: string;
  method: 'upi' | 'cash';
  amountPaise: number;
  reference?: string;
}) {
  const { data, error } = await client().rpc('fc_record_payment', {
    p_invoice_id: input.invoiceId,
    p_key: input.idempotencyKey,
    p_method: input.method,
    p_amount: input.amountPaise,
    ...(input.reference ? { p_reference: input.reference } : {}),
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

export async function adjustStock(input: {
  variantId: string;
  delta: number;
  kind: 'adjustment' | 'wastage';
  reason: string;
}) {
  const { error } = await client().rpc('fc_adjust_stock', {
    p_variant_id: input.variantId,
    p_delta: input.delta,
    p_kind: input.kind,
    p_reason: input.reason,
  });
  if (error) throw error;
}

export async function receivePurchase(input: {
  reference: string;
  supplier: string;
  items: { variant_id: string; quantity: number; cost_paise: number }[];
}) {
  const { data, error } = await client().rpc('fc_receive_purchase', {
    p_reference: input.reference,
    p_supplier: input.supplier,
    p_items: input.items,
  });
  if (error) throw error;
  return data;
}

export async function recordExpense(input: {
  category: string;
  description: string;
  amountPaise: number;
  date: string;
}) {
  const { data, error } = await client().rpc('fc_record_expense', {
    p_category: input.category,
    p_description: input.description,
    p_amount: input.amountPaise,
    p_date: input.date,
  });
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
