import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { CartContext, type CartContextValue, type CartLine } from './cart-context';

const lineSchema = z.object({
  product: z.object({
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
    min_quantity: z.number().int().positive(),
    quantity_step: z.number().int().positive(),
    inventory_mode: z.enum(['preorder', 'available_stock']),
    available: z.boolean(),
  }),
  quantity: z.number().int().positive(),
});
const cartSchema = z.array(lineSchema);
const storageKey = 'freshclub.cart';
function lineTotal({ product, quantity }: CartLine) {
  return Math.round(((product.price_paise ?? 0) * quantity) / product.pricing_quantity);
}

function readCart() {
  try {
    const stored = sessionStorage.getItem(storageKey);
    if (!stored) return [];
    const parsed = cartSchema.safeParse(JSON.parse(stored));
    if (parsed.success) return parsed.data;
    console.error('Saved FreshClub cart did not match the current catalogue format.');
    return [];
  } catch (error) {
    console.error('Unable to restore the saved FreshClub cart.', error);
    return [];
  }
}

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartLine[]>(readCart);

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(items));
    } catch (error) {
      console.error('Unable to persist the FreshClub cart in this browser.', error);
    }
  }, [items]);

  const value = useMemo<CartContextValue>(() => {
    const update = (productId: string, changeQuantity: (line: CartLine) => number) => {
      setItems((current) =>
        current
          .map((line) =>
            line.product.id === productId ? { ...line, quantity: changeQuantity(line) } : line,
          )
          .filter((line) => line.quantity > 0),
      );
    };
    return {
      items,
      count: items.length,
      estimatedTotal: items.reduce((total, line) => total + lineTotal(line), 0),
      add(product) {
        setItems((current) => {
          if (current.length && current[0].product.round_id !== product.round_id) {
            if (
              !window.confirm(
                'Start a basket for this delivery day? This replaces your current basket.',
              )
            )
              return current;
            return [{ product, quantity: product.min_quantity }];
          }
          const existing = current.find((line) => line.product.id === product.id);
          if (!existing) return [...current, { product, quantity: product.min_quantity }];
          return current.map((line) =>
            line.product.id === product.id
              ? { ...line, product, quantity: line.quantity + product.quantity_step }
              : line,
          );
        });
      },
      change(productId, quantity) {
        update(productId, (line) => Math.max(line.product.min_quantity, quantity));
      },
      remove(productId) {
        update(productId, () => 0);
      },
      clear() {
        setItems([]);
      },
    };
  }, [items]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}
