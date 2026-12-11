import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { z } from 'zod';
// Keep the proven legacy catalogue validation as the source-format validator.
const requireLegacy = createRequire(resolve('package.json'));
const { validateCatalog } = requireLegacy('./lib/catalog.cjs') as {
  validateCatalog: (input: unknown) => {
    products: {
      id: string;
      name: string;
      unit: string;
      price: number | null;
      stock: number | null;
      available: boolean;
    }[];
    date: string;
    notes: string;
  };
};
const oldItem = z
  .object({
    productId: z.string(),
    name: z.string(),
    unit: z.string(),
    amount: z.number().positive().max(10000),
    price: z.number().nonnegative().nullable().optional(),
  })
  .passthrough();
const oldOrder = z
  .object({
    id: z.uuid(),
    reference: z.string().min(1),
    weekId: z.string(),
    customer: z.string(),
    flat: z.string(),
    phone: z.string().optional(),
    notes: z.string(),
    items: z.array(oldItem),
    status: z.enum(['received', 'confirmed', 'packed', 'delivered', 'cancelled']),
    createdAt: z.iso.datetime(),
    total: z.number().nonnegative(),
    fullyPriced: z.boolean(),
  })
  .passthrough();
const sourceSchema = z
  .object({
    version: z.literal(2),
    weekId: z.string(),
    catalog: z.unknown(),
    orders: z.array(oldOrder).max(10000),
  })
  .passthrough();
function stableId(key: string) {
  const hex = createHash('sha256')
    .update(`freshclub-legacy:${key}`)
    .digest('hex')
    .slice(0, 32)
    .split('');
  hex[12] = '4';
  hex[16] = '8';
  const s = hex.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}
function integerQuantity(amount: number, unit: string) {
  const value = amount * (unit ? 1 : 1000);
  if (
    !Number.isSafeInteger(Math.round(value)) ||
    Math.abs(value - Math.round(value)) > 0.000001 ||
    (unit && !Number.isInteger(amount))
  )
    throw new Error('Legacy quantity cannot be represented without loss.');
  return Math.round(value);
}
export function prepareLegacyPlan(input: unknown) {
  const source = sourceSchema.parse(input);
  const catalog = validateCatalog(source.catalog);
  if (
    new Set(source.orders.map((o) => o.id)).size !== source.orders.length ||
    new Set(source.orders.map((o) => o.reference)).size !== source.orders.length
  )
    throw new Error('Duplicate legacy order IDs or references.');
  const warnings: string[] = [];
  const products = catalog.products.map((p) => ({
    id: stableId(`product:${p.id}`),
    legacy_id: p.id,
    name: p.name,
    active: p.available,
    variant_id: stableId(`variant:${p.id}:${p.unit}`),
    unit: p.unit || 'gram',
    pricing_mode: p.unit ? 'fixed_pack' : 'actual_weight',
    price_paise: p.price == null ? null : Math.round(p.price * 100),
    pricing_quantity: p.unit ? 1 : 1000,
    stock: p.stock == null ? null : integerQuantity(p.stock, p.unit),
  }));
  let legacyTotal = 0;
  let recalculatedTotal = 0;
  const orders = source.orders.map((order) => {
    const total = Math.round(order.total * 100);
    legacyTotal += total;
    const items = order.items.map((item, index) => {
      const quantity = integerQuantity(item.amount, item.unit);
      const price = item.price == null ? null : Math.round(item.price * 100);
      return {
        id: stableId(`item:${order.id}:${index}`),
        product_id: products.find((p) => p.legacy_id === item.productId)?.id ?? null,
        variant_id:
          products.find((p) => p.legacy_id === item.productId && p.unit === (item.unit || 'gram'))
            ?.variant_id ?? null,
        name: item.name,
        unit: item.unit || 'gram',
        pricing_mode: item.unit ? 'fixed_pack' : 'actual_weight',
        quantity,
        price_paise: price,
        pricing_quantity: item.unit ? 1 : 1000,
      };
    });
    const recalculated = items.reduce(
      (sum, i) => sum + Math.round(((i.price_paise || 0) * i.quantity) / i.pricing_quantity),
      0,
    );
    recalculatedTotal += recalculated;
    if (recalculated !== total)
      warnings.push(
        `Order ${order.reference}: original total differs from per-line rounded total; original is preserved.`,
      );
    return {
      id: order.id,
      reference: order.reference,
      status: order.status,
      created_at: order.createdAt,
      total_paise: total,
      customer_snapshot: { name: order.customer, phone: order.phone || '' },
      delivery_snapshot: {
        address: order.flat,
        original_week: order.weekId,
        service_area: 'SJR Society (legacy; unverified)',
        fulfilment: 'delivery',
      },
      notes: order.notes,
      items,
      historical_snapshot: order,
    };
  });
  if (source.orders.some((o) => !['delivered', 'cancelled'].includes(o.status)))
    warnings.push(
      'Active legacy orders require explicit operational reconciliation before cutover; historical imports do not reserve stock.',
    );
  if (catalog.products.some((p) => p.stock === null))
    warnings.push(
      'Unknown legacy stock remains unknown in the plan; do not infer available inventory.',
    );
  return {
    version: 1,
    source_hash: createHash('sha256').update(JSON.stringify(input)).digest('hex'),
    catalog_snapshot: source.catalog,
    products,
    orders,
    report: {
      products: products.length,
      orders: orders.length,
      items: orders.reduce((s, o) => s + o.items.length, 0),
      original_total_paise: legacyTotal,
      recalculated_total_paise: recalculatedTotal,
      warnings,
    },
  };
}
export const syntheticLegacyFixture = () => ({
  version: 2,
  weekId: randomUUID(),
  catalog: {
    date: '',
    notes: '',
    products: [
      {
        id: 'test-tomato',
        name: 'Synthetic Tomato',
        unit: '',
        price: 60,
        stock: 2,
        available: true,
      },
    ],
  },
  orders: [
    {
      id: randomUUID(),
      reference: 'SF-SYNTHETIC',
      weekId: 'old-week',
      customer: 'Synthetic Customer',
      flat: 'Test A-101',
      phone: '',
      notes: '',
      items: [
        { productId: 'test-tomato', name: 'Synthetic Tomato', unit: '', amount: 0.5, price: 60 },
      ],
      status: 'delivered',
      createdAt: '2026-12-06T04:00:00.000Z',
      total: 30,
      fullyPriced: true,
    },
  ],
});
