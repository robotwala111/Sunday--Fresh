import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { validQuantity } from '../../../shared/quantity';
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
    if (parsed.success)
      return parsed.data.map((line) => ({
        ...line,
        product:
          line.product.pricing_mode === 'actual_weight' &&
          line.product.min_quantity === 250 &&
          line.product.quantity_step === 250
            ? { ...line.product, min_quantity: 1, quantity_step: 1 }
            : line.product,
      }));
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
      add(product, quantity = product.min_quantity) {
        if (!validQuantity(quantity, product)) throw new Error('Invalid quantity.');
        const existingLine = items.find((line) => line.product.id === product.id);
        if (existingLine && !validQuantity(existingLine.quantity + quantity, product))
          throw new Error('Quantity is too large.');
        if (
          items.length &&
          items[0].product.round_id !== product.round_id &&
          !window.confirm(
            'Start a basket for this delivery day? This replaces your current basket.',
          )
        )
          return false;
        setItems((current) => {
          if (current.length && current[0].product.round_id !== product.round_id)
            return [{ product, quantity }];
          const existing = current.find((line) => line.product.id === product.id);
          if (existing && !validQuantity(existing.quantity + quantity, product)) return current;
          if (!existing) return [...current, { product, quantity }];
          return current.map((line) =>
            line.product.id === product.id
              ? { ...line, product, quantity: line.quantity + quantity }
              : line,
          );
        });
        return true;
      },
      change(productId, quantity) {
        const line = items.find((item) => item.product.id === productId);
        if (!line || !validQuantity(quantity, line.product)) throw new Error('Invalid quantity.');
        update(productId, () => quantity);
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
