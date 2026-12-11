import { expect, test } from 'vitest';
import { prepareLegacyPlan, syntheticLegacyFixture } from '../../scripts/legacy-plan';
test('legacy dry run preserves references, prices, original records and uses stable product mappings', () => {
  const source = syntheticLegacyFixture();
  const a = prepareLegacyPlan(source);
  const b = prepareLegacyPlan(source);
  expect(a).toEqual(b);
  expect(a.orders[0].reference).toBe('SF-SYNTHETIC');
  expect(a.orders[0].historical_snapshot).toEqual(source.orders[0]);
  expect(a.orders[0].items[0].quantity).toBe(500);
  expect(a.report.original_total_paise).toBe(3000);
  expect(a.report.recalculated_total_paise).toBe(3000);
});
test('migration rejects duplicates and lossy quantities rather than silently dropping history', () => {
  const duplicate = syntheticLegacyFixture();
  duplicate.orders.push(duplicate.orders[0]);
  expect(() => prepareLegacyPlan(duplicate)).toThrow('Duplicate');
  const invalid = syntheticLegacyFixture();
  invalid.orders[0].items[0].amount = 0.0001;
  expect(() => prepareLegacyPlan(invalid)).toThrow('without loss');
});
