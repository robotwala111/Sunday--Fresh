import { z } from 'zod';
export const catalogueSchema = z.object({
  rounds: z.array(
    z.object({
      id: z.uuid(),
      delivery_date: z.string(),
      cutoff_at: z.string(),
      cancellation_cutoff_at: z.string(),
      announcement: z.string(),
      accepting_orders: z.boolean(),
    }),
  ),
  categories: z.array(z.object({ id: z.uuid(), name: z.string(), slug: z.string() })),
  products: z.array(
    z.object({
      id: z.uuid(),
      product_id: z.uuid(),
      round_id: z.uuid(),
      delivery_date: z.string(),
      category_id: z.uuid().nullable(),
      name: z.string(),
      description: z.string(),
      image_path: z.string().nullable(),
      variant: z.string(),
      unit: z.string(),
      pricing_mode: z.enum(['fixed_pack', 'actual_weight']),
      price_paise: z.number().int().nonnegative().nullable(),
      pricing_quantity: z.number().int().positive(),
      pack_weight_grams: z.number().nullable(),
      min_quantity: z.number().int(),
      quantity_step: z.number().int(),
      inventory_mode: z.enum(['preorder', 'available_stock']),
      available: z.boolean(),
    }),
  ),
});
export type Catalogue = z.infer<typeof catalogueSchema>;
export function money(paise: number) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
}
