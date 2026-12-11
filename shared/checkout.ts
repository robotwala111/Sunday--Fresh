import { z } from 'zod';
export const checkoutSchema = z
  .object({
    idempotency_key: z.uuid(),
    round_id: z.uuid(),
    customer: z.string().trim().min(1).max(80),
    phone: z.string().regex(/^\+?[0-9]{10,15}$/),
    service_area: z.literal('SJR Parkway Homes'),
    fulfilment: z.enum(['delivery', 'pickup']),
    address: z.string().trim().max(250),
    notes: z.string().max(500).default(''),
    items: z
      .array(
        z.object({
          round_product_id: z.uuid(),
          quantity: z.number().int().positive().max(10000000),
        }),
      )
      .min(1)
      .max(100),
  })
  .refine((v) => v.fulfilment !== 'delivery' || v.address.trim().length > 0, {
    message: 'Delivery address is required',
    path: ['address'],
  });
export type CheckoutInput = z.infer<typeof checkoutSchema>;
export function newTrackingToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('');
}
