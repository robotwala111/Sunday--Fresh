import { useRef, useState } from 'react';
import { money } from '../../../shared/catalogue';
import { getAdminWorkspace, saveSale, settleSale } from '../services/admin';
import { Button } from './ui/button';
import type { Json } from '../types/database.generated';

type Workspace = Awaited<ReturnType<typeof getAdminWorkspace>>;
type Props = {
  data: Workspace;
  orderId: string;
  onNew: () => void;
  busy: boolean;
  run: (action: () => Promise<unknown>, message: string) => Promise<boolean>;
};
function field(value: Json, key: string) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? String(value[key] ?? '')
    : '';
}
export function Billing({ data, orderId, onNew, busy, run }: Props) {
  const order = data.orders.find((item) => item.id === orderId);
  const [roundId, setRoundId] = useState(
    order?.round_id ??
      data.rounds
        .filter(
          (item) =>
            item.active &&
            item.delivery_date >=
              new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()),
        )
        .sort((a, b) => a.delivery_date.localeCompare(b.delivery_date))[0]?.id ??
      '',
  );
  const [customer, setCustomer] = useState(field(order?.customer_snapshot ?? null, 'name'));
  const [flat, setFlat] = useState(field(order?.delivery_snapshot ?? null, 'address'));
  const [quantities, setQuantities] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      data.orderItems
        .filter((item) => item.order_id === orderId && item.variant_id)
        .map((item) => {
          const v = data.variants.find((v) => v.id === item.variant_id);
          const price =
            data.roundProducts.find(
              (rp) => rp.round_id === order?.round_id && rp.variant_id === item.variant_id,
            )?.price_paise ??
            v?.price_paise ??
            0;
          return [
            item.variant_id!,
            String(
              v?.unit_code === 'portion'
                ? (item.requested_quantity * price) / 100
                : item.requested_quantity,
            ),
          ];
        }),
    ),
  );
  const [method, setMethod] = useState<'cash' | 'upi' | 'pending'>('upi');
  const [search, setSearch] = useState('');
  const [historyDay, setHistoryDay] = useState(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()),
  );
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const variants = data.variants.filter(
    (v) =>
      (v.active && data.products.some((p) => p.id === v.product_id && p.active)) ||
      quantities[v.id],
  );
  const rate = (id: string) =>
    data.roundProducts.find((rp) => rp.round_id === roundId && rp.variant_id === id)?.price_paise ??
    data.variants.find((v) => v.id === id)?.price_paise ??
    0;
  const name = (id: string) =>
    data.products.find((p) => p.id === data.variants.find((v) => v.id === id)?.product_id)?.name ??
    'Product';
  const lines = Object.entries(quantities)
    .filter(([, q]) => Number(q) > 0)
    .map(([id, q]) => {
      const v = data.variants.find((item) => item.id === id)!;
      return {
        variant_id: id,
        quantity: v.unit_code === 'portion' ? 1 : Number(q),
        ...(v.unit_code === 'portion' ? { amount_paise: Math.round(Number(q) * 100) } : {}),
        total:
          v.unit_code === 'portion'
            ? Math.round(Number(q) * 100)
            : Math.round((rate(id) * Number(q)) / v.pricing_quantity),
      };
    });
  const valid =
    lines.length > 0 &&
    lines.every(
      (line) =>
        Number.isInteger(line.quantity) &&
        line.quantity <= 10000000 &&
        rate(line.variant_id) > 0 &&
        (line.amount_paise === undefined ||
          (line.amount_paise > 0 && line.amount_paise <= 100000000)),
    );
  const total = lines.reduce((sum, line) => sum + line.total, 0);
  const sales = data.sales.filter(
    (sale) =>
      !historyDay ||
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
        new Date(sale.sold_at),
      ) === historyDay,
  );
  const [expanded, setExpanded] = useState('');
  return (
    <div className="admin-page">
      <div className="admin-section-heading">
        <div>
          <p className="eyebrow">Community weekend market</p>
          <h2>Billing & sales</h2>
        </div>
        <Button
          variant="outline"
          onClick={() => {
            onNew();
            setQuantities({});
            setCustomer('');
            setFlat('');
            attempt.current = null;
          }}
        >
          New sale
        </Button>
      </div>
      <form
        className="admin-card inline-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!valid) return;
          const base = {
            round_id: roundId || null,
            order_id: orderId || null,
            customer: customer.trim(),
            flat: flat.trim(),
            method,
            items: lines.map(({ variant_id, quantity, amount_paise }) => ({
              variant_id,
              quantity,
              ...(amount_paise !== undefined ? { amount_paise } : {}),
            })),
          };
          const fingerprint = JSON.stringify(base);
          if (!attempt.current || attempt.current.fingerprint !== fingerprint)
            attempt.current = { fingerprint, key: crypto.randomUUID() };
          const saved = await run(
            () => saveSale({ ...base, key: attempt.current!.key }),
            'Sale recorded.',
          );
          if (saved) {
            setQuantities({});
            setCustomer('');
            setFlat('');
            attempt.current = null;
            onNew();
          }
        }}
      >
        <h3>{order ? `Bill order ${order.reference}` : 'Quick sale'}</h3>
        <div className="form-grid">
          <label className="field">
            <span>Price list for delivery day</span>
            <select
              value={roundId}
              disabled={!!order}
              onChange={(event) => setRoundId(event.target.value)}
            >
              <option value="">Default product prices</option>
              {data.rounds
                .filter((r) => r.active || r.id === roundId)
                .sort((a, b) => a.delivery_date.localeCompare(b.delivery_date))
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.delivery_date}
                  </option>
                ))}
            </select>
          </label>
          <label className="field">
            <span>Customer name (optional)</span>
            <input
              value={customer}
              maxLength={80}
              onChange={(event) => setCustomer(event.target.value)}
            />
          </label>
          <label className="field">
            <span>Flat / block (optional)</span>
            <input value={flat} maxLength={250} onChange={(event) => setFlat(event.target.value)} />
          </label>
        </div>
        <label className="field">
          <span>Find products</span>
          <input
            type="search"
            placeholder="Search product name"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <div className="billing-products">
          {variants
            .filter((v) => `${name(v.id)} ${v.name}`.toLowerCase().includes(search.toLowerCase()))
            .map((v) => (
              <div className="billing-row" key={v.id}>
                <div>
                  <strong>{name(v.id)}</strong>
                  <small>
                    {v.name} · {money(rate(v.id))} /{' '}
                    {v.pricing_mode === 'actual_weight' ? `${v.pricing_quantity} g` : v.unit_code}
                  </small>
                  {rate(v.id) <= 0 && (
                    <small className="notice-error">
                      Configure a sale price in Weekly catalogue.
                    </small>
                  )}
                </div>
                <label className="field">
                  <span>
                    {v.unit_code === 'portion'
                      ? 'Amount (₹)'
                      : v.pricing_mode === 'actual_weight'
                        ? 'Grams'
                        : v.unit_code === 'bundle' || v.unit_code === 'bunch'
                          ? 'Bundles'
                          : 'Units'}
                  </span>
                  <input
                    aria-label={`${name(v.id)} ${v.name} quantity`}
                    type="number"
                    min="0"
                    max="10000000"
                    step={v.unit_code === 'portion' ? '0.01' : '1'}
                    inputMode={v.unit_code === 'portion' ? 'decimal' : 'numeric'}
                    placeholder="0"
                    value={quantities[v.id] ?? ''}
                    onChange={(event) =>
                      setQuantities((current) => ({ ...current, [v.id]: event.target.value }))
                    }
                  />
                  {v.unit_code === 'portion' && (
                    <div className="portion-presets">
                      <button
                        type="button"
                        onClick={() => setQuantities((q) => ({ ...q, [v.id]: '5' }))}
                      >
                        ₹5
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuantities((q) => ({ ...q, [v.id]: '10' }))}
                      >
                        ₹10
                      </button>
                    </div>
                  )}
                </label>

                <strong>
                  {money(
                    v.unit_code === 'portion'
                      ? Math.round(Number(quantities[v.id] || 0) * 100)
                      : Math.round(
                          (rate(v.id) * Number(quantities[v.id] || 0)) / v.pricing_quantity,
                        ),
                  )}
                </strong>
              </div>
            ))}
        </div>
        <div className="billing-total">
          <span>Total · {lines.length} products</span>
          <strong>{money(total)}</strong>
        </div>
        <p className="small-note">
          Weighted items: enter grams (e.g. 750 for 0.75 kg). Each line rounds to the nearest paisa.
        </p>
        <label className="field">
          <span>Payment</span>
          <select
            value={method}
            onChange={(event) => setMethod(event.target.value as typeof method)}
          >
            <option value="upi">UPI received</option>
            <option value="cash">Cash received</option>
            <option value="pending">Payment pending</option>
          </select>
        </label>
        <Button type="submit" disabled={busy || !valid}>
          {busy ? 'Saving…' : order ? 'Save sale & complete order' : 'Save sale'}
        </Button>
      </form>
      <section className="admin-card inline-form">
        <div className="card-heading">
          <h3>Sales records</h3>
          <label className="field">
            <span>Sale date</span>
            <input
              type="date"
              value={historyDay}
              onChange={(event) => setHistoryDay(event.target.value)}
            />
          </label>
        </div>
        <div className="metric-grid">
          {(['cash', 'upi', 'pending'] as const).map((m) => (
            <div className="metric-card" key={m}>
              <span>{m === 'pending' ? 'Payment pending' : m.toUpperCase()}</span>
              <strong>
                {money(
                  sales.filter((s) => s.method === m).reduce((sum, s) => sum + s.total_paise, 0),
                )}
              </strong>
            </div>
          ))}
        </div>
        {!sales.length && <p className="muted">No sales recorded for this date.</p>}
        {sales.map((sale) => (
          <article key={sale.id} className="sale-record">
            <button
              type="button"
              className="compact-row sale-toggle"
              onClick={() => setExpanded(expanded === sale.id ? '' : sale.id)}
            >
              <span>
                <strong>
                  {sale.customer || 'Walk-up customer'} {sale.flat && `· ${sale.flat}`}
                </strong>
                <small>
                  {new Intl.DateTimeFormat('en-IN', {
                    timeStyle: 'short',
                    timeZone: 'Asia/Kolkata',
                  }).format(new Date(sale.sold_at))}{' '}
                  · {sale.method.toUpperCase()}
                </small>
              </span>
              <strong>{money(sale.total_paise)}</strong>
            </button>
            {expanded === sale.id && (
              <div>
                {Array.isArray(sale.items) &&
                  sale.items.map((item, index) => (
                    <div className="summary-row" key={index}>
                      <span>
                        {field(item, 'name')} · {field(item, 'quantity')} {field(item, 'unit')}
                      </span>
                      <strong>{money(Number(field(item, 'total_paise')))}</strong>
                    </div>
                  ))}
                {sale.method === 'pending' && (
                  <div className="form-actions">
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void run(() => settleSale(sale.id, 'cash'), 'Cash payment recorded.')
                      }
                    >
                      Cash received
                    </Button>
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void run(() => settleSale(sale.id, 'upi'), 'UPI payment recorded.')
                      }
                    >
                      UPI received
                    </Button>
                  </div>
                )}
              </div>
            )}
          </article>
        ))}
      </section>
    </div>
  );
}
