export type QuantityRules = { min_quantity: number; quantity_step: number };
export function validQuantity(quantity: number, rules: QuantityRules) {
  return (
    Number.isSafeInteger(quantity) &&
    quantity >= rules.min_quantity &&
    quantity <= 10_000_000 &&
    (quantity - rules.min_quantity) % rules.quantity_step === 0
  );
}
export function parseQuantity(value: string, unit: string, rules: QuantityRules) {
  if (!/^\d+(?:\.\d{1,3})?$/.test(value.trim())) throw new Error('Enter a valid quantity.');
  const quantity = Math.round(Number(value) * (unit === 'kg' ? 1000 : 1) * 1000) / 1000;
  if (!validQuantity(quantity, rules))
    throw new Error(
      `Use a minimum of ${rules.min_quantity} and increments of ${rules.quantity_step}${unit === 'kg' || unit === 'g' ? ' grams' : ' units'}.`,
    );
  return quantity;
}
