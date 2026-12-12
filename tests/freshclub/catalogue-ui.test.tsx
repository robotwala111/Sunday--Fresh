// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { WeeklyCatalogue } from '../../frontend/src/components/weekly-catalogue';
import type { getAdminWorkspace } from '../../frontend/src/services/admin';
vi.mock('../../frontend/src/services/admin', () => ({ saveWeekendItem: vi.fn() }));
test('existing catalogue rows and their Edit dialog expose an editable selling type', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const data = {
    variants: [
      {
        id: 'v',
        product_id: 'p',
        pricing_mode: 'actual_weight',
        pricing_quantity: 1000,
        unit_code: 'gram',
        active: true,
        price_paise: 6000,
      },
    ],
    products: [{ id: 'p', name: 'Curry leaves', active: true }],
    rounds: [],
    roundProducts: [],
    categories: [],
  } as unknown as Awaited<ReturnType<typeof getAdminWorkspace>>;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(<WeeklyCatalogue data={data} run={async () => true} busy={false} />),
    );
    const row = host.querySelector<HTMLSelectElement>('[aria-label="Curry leaves selling type"]')!;
    expect(row).not.toBeNull();
    expect(row.value).toBe('kg');
    expect([...row.options].map((o) => o.text)).toEqual(
      expect.arrayContaining(['Per kg', 'Per bundle', 'Per piece', 'Fixed amount', 'Per pack']),
    );
    await act(async () => {
      row.value = 'bundle';
      row.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const dialog = host.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    const selling = dialog.querySelector<HTMLSelectElement>('[aria-label="Selling type"]')!;
    expect(selling.tagName).toBe('SELECT');
    expect(selling.value).toBe('bundle');
    expect(dialog.querySelector<HTMLInputElement>('[name="price"]')!.value).toBe('');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
