// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Billing } from '../../frontend/src/components/billing';
import { saveSale, type getAdminWorkspace } from '../../frontend/src/services/admin';
vi.mock('../../frontend/src/services/admin', () => ({ saveSale: vi.fn(), settleSale: vi.fn() }));
type Workspace = Awaited<ReturnType<typeof getAdminWorkspace>>;
const data = {
  rounds: [{ id: 'round', active: true, delivery_date: '2099-01-03' }],
  roundProducts: [
    { round_id: 'round', variant_id: 'tomato', listed: true, price_paise: 8000 },
    { round_id: 'round', variant_id: 'corn', listed: true, price_paise: 3000 },
    { round_id: 'round', variant_id: 'leaves', listed: true, price_paise: 500 },
  ],
  products: [
    { id: 'p1', name: 'Tomato', active: true },
    { id: 'p2', name: 'Corn', active: true },
    { id: 'p3', name: 'Curry leaves', active: true },
  ],
  variants: [
    {
      id: 'tomato',
      product_id: 'p1',
      name: 'Loose',
      active: true,
      pricing_mode: 'actual_weight',
      pricing_quantity: 1000,
      unit_code: 'gram',
    },
    {
      id: 'corn',
      product_id: 'p2',
      name: 'Piece',
      active: true,
      pricing_mode: 'fixed_pack',
      pricing_quantity: 1,
      unit_code: 'piece',
    },
    {
      id: 'leaves',
      product_id: 'p3',
      name: 'Portion',
      active: true,
      pricing_mode: 'fixed_pack',
      pricing_quantity: 1,
      unit_code: 'portion',
    },
  ],
  categories: [],
  orderItems: [],
  orders: [],
  sales: [],
} as unknown as Workspace;
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
function button(text: string) {
  const found = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text));
  if (!found) throw new Error('Missing button ' + text);
  return found;
}
async function click(text: string) {
  await act(async () => button(text).click());
}
async function render(run: (action: () => Promise<unknown>, message: string) => Promise<boolean>) {
  await act(async () =>
    root.render(<Billing data={data} orderId="" onNew={() => {}} busy={false} run={run} />),
  );
}
test('weighted billing requires actual weight, saves in one payment tap and resets for the next customer', async () => {
  await render(async (action) => {
    await action();
    return true;
  });
  await click('Tomato');
  expect(button('Cash received').disabled).toBe(true);
  await click('500 g');
  expect(host.querySelector('.pos-total')?.textContent).toContain('40.00');
  await click('Cash received');
  expect(saveSale).toHaveBeenCalledWith(
    expect.objectContaining({ method: 'cash', items: [{ variant_id: 'tomato', quantity: 500 }] }),
  );
  expect(host.querySelectorAll('.pos-bill-line')).toHaveLength(0);
  expect(host.textContent).toContain('Ready for the next customer');
});
test('piece quantities and fixed amounts are quick to add and drafts survive viewing sales history', async () => {
  await render(async (action) => {
    await action();
    return true;
  });
  await click('Corn');
  await click('Corn');
  await click('Curry leaves');
  await click('₹10');
  expect(host.querySelector('.pos-total')?.textContent).toContain('70.00');
  await click('Sales history');
  expect(host.textContent).toContain('Sales records');
  await click('New bill');
  expect(host.querySelector('.pos-total')?.textContent).toContain('70.00');
  await click('UPI received');
  expect(saveSale).toHaveBeenCalledWith(
    expect.objectContaining({
      method: 'upi',
      items: [
        { variant_id: 'corn', quantity: 2 },
        { variant_id: 'leaves', quantity: 1, amount_paise: 1000 },
      ],
    }),
  );
});
test('a failed save retains the bill and retries with the same idempotency key', async () => {
  let attempts = 0;
  await render(async (action) => {
    await action();
    return ++attempts > 1;
  });
  await click('Corn');
  await click('Cash received');
  expect(host.querySelectorAll('.pos-bill-line')).toHaveLength(1);
  await click('Cash received');
  expect(vi.mocked(saveSale).mock.calls[0][0]).toEqual(vi.mocked(saveSale).mock.calls[1][0]);
  expect(host.querySelectorAll('.pos-bill-line')).toHaveLength(0);
});
