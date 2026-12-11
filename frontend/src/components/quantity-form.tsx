import { useState } from 'react';
import { parseQuantity } from '../../../shared/quantity';
import type { CatalogueProduct } from '../services/commerce';
import { Button } from './ui/button';

export function QuantityForm({
  product,
  quantity,
  onSave,
  action,
}: {
  product: CatalogueProduct;
  quantity?: number;
  onSave: (quantity: number) => void | boolean;
  action: string;
}) {
  const weight = product.pricing_mode === 'actual_weight';
  const [unit, setUnit] = useState(weight ? 'g' : product.unit);
  const [value, setValue] = useState(
    String(quantity ?? (weight && product.min_quantity === 1 ? 250 : product.min_quantity)),
  );
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const scale = unit === 'kg' ? 1000 : 1;
  return (
    <form
      className="custom-quantity"
      onSubmit={(event) => {
        event.preventDefault();
        setError('');
        try {
          setSaved(onSave(parseQuantity(value, unit, product)) !== false);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : 'Check the quantity.');
        }
      }}
    >
      <label>
        <span className="sr-only">Quantity for {product.name}</span>
        <input
          aria-label={`Quantity for ${product.name}`}
          type="number"
          inputMode="decimal"
          min={product.min_quantity / scale}
          step={product.quantity_step / scale}
          max={10_000_000 / scale}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setSaved(false);
          }}
          required
        />
      </label>
      {weight ? (
        <select
          aria-label={`Quantity unit for ${product.name}`}
          value={unit}
          onChange={(event) => {
            const next = event.target.value;
            setValue(
              String((Number(value) * (unit === 'kg' ? 1000 : 1)) / (next === 'kg' ? 1000 : 1)),
            );
            setUnit(next);
            setError('');
          }}
        >
          <option value="g">g</option>
          <option value="kg">kg</option>
        </select>
      ) : (
        <span>{product.unit}</span>
      )}
      <Button type="submit">{action}</Button>
      {error && (
        <small className="quantity-message" role="alert">
          {error}
        </small>
      )}
      {saved && (
        <small className="quantity-message" role="status">
          {action === 'Add' ? 'Added to basket' : 'Quantity updated'}
        </small>
      )}
    </form>
  );
}
