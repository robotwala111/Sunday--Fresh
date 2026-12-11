import { createContext, useContext } from 'react';
import type { CatalogueProduct } from '../services/commerce';

export type CartLine = { product: CatalogueProduct; quantity: number };

export type CartContextValue = {
  items: CartLine[];
  count: number;
  estimatedTotal: number | null;
  add: (product: CatalogueProduct, quantity?: number) => boolean;
  change: (productId: string, quantity: number) => void;
  remove: (productId: string) => void;
  clear: () => void;
};

export const CartContext = createContext<CartContextValue | null>(null);

function lineTotal({ product, quantity }: CartLine) {
  if (product.price_paise === null) return null;
  return Math.round((product.price_paise * quantity) / product.pricing_quantity);
}

export function useCart() {
  const context = useContext(CartContext);
  if (!context) throw new Error('CartProvider is required.');
  return context;
}

export function quantityTotal(line: CartLine) {
  return lineTotal(line);
}
