import { expect, test } from 'vitest';
import { parseQuantity } from '../../shared/quantity';
import { validateProductImage } from '../../frontend/src/lib/product-images';

test('custom weights support grams and decimal kilograms without fractional grams', () => {
  const rules = { min_quantity: 1, quantity_step: 1 };
  expect(parseQuantity('175', 'g', rules)).toBe(175);
  expect(parseQuantity('1.375', 'kg', rules)).toBe(1375);
  expect(() => parseQuantity('0.0001', 'kg', rules)).toThrow();
  expect(() => parseQuantity('0', 'g', rules)).toThrow();
  expect(() => parseQuantity('-1', 'kg', rules)).toThrow();
  expect(() => parseQuantity('10001', 'kg', rules)).toThrow();
});
test('custom piece quantities remain whole numbers and respect configured increments', () => {
  expect(parseQuantity('7', 'piece', { min_quantity: 1, quantity_step: 1 })).toBe(7);
  expect(() => parseQuantity('1.5', 'piece', { min_quantity: 1, quantity_step: 1 })).toThrow();
  expect(() => parseQuantity('375', 'g', { min_quantity: 250, quantity_step: 250 })).toThrow();
});
test('product photos accept supported images only within the storage size limit', () => {
  expect(() => validateProductImage({ type: 'image/jpeg', size: 200000 })).not.toThrow();
  expect(() => validateProductImage({ type: 'image/webp', size: 2 * 1024 * 1024 })).not.toThrow();
  expect(() => validateProductImage({ type: 'image/svg+xml', size: 100 })).toThrow();
  expect(() => validateProductImage({ type: 'image/png', size: 2 * 1024 * 1024 + 1 })).toThrow();
  expect(() => validateProductImage({ type: 'image/png', size: 0 })).toThrow();
});
