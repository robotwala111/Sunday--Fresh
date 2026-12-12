import { useRef, useState } from 'react';
import { money } from '../../../shared/catalogue';
import { getAdminWorkspace, saveSale, settleSale } from '../services/admin';
import { productImageUrl } from '../lib/product-image-url';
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
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const order = data.orders.find((o) => o.id === orderId);
  const [roundId, setRoundId] = useState(
    order?.round_id ??
      data.rounds
        .filter((r) => r.active && r.delivery_date >= today)
        .sort((a, b) => a.delivery_date.localeCompare(b.delivery_date))[0]?.id ??
      '',
  );
  const rate = (id: string) =>
    data.roundProducts.find((rp) => rp.round_id === roundId && rp.variant_id === id)?.price_paise ??
    data.variants.find((v) => v.id === id)?.price_paise ??
    0;
  const name = (id: string) =>
    data.products.find((p) => p.id === data.variants.find((v) => v.id === id)?.product_id)?.name ??
    'Product';
  const [quantities, setQuantities] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      data.orderItems
        .filter((i) => i.order_id === orderId && i.variant_id)
        .map((i) => [
          i.variant_id!,
          String(
            data.variants.find((v) => v.id === i.variant_id)?.unit_code === 'portion'
              ? (i.requested_quantity * rate(i.variant_id!)) / 100
              : i.requested_quantity,
          ),
        ]),
    ),
  );
  const [customer, setCustomer] = useState(field(order?.customer_snapshot ?? null, 'name'));
  const [flat, setFlat] = useState(field(order?.delivery_snapshot ?? null, 'address'));
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [view, setView] = useState<'billing' | 'history'>('billing');
  const [historyDay, setHistoryDay] = useState(today);
  const [expanded, setExpanded] = useState('');
  const [saved, setSaved] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const saving = useRef(false);
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const chosen = Object.keys(quantities)
    .map((id) => data.variants.find((v) => v.id === id))
    .filter((v): v is Workspace['variants'][number] => !!v);
  const lineTotal = (id: string) => {
    const v = data.variants.find((v) => v.id === id)!;
    return v.unit_code === 'portion'
      ? Math.round(Number(quantities[id] || 0) * 100)
      : Math.round((rate(id) * Number(quantities[id] || 0)) / v.pricing_quantity);
  };
  const valid =
    chosen.length > 0 &&
    chosen.every((v) => {
      const q = Number(quantities[v.id]);
      return (
        rate(v.id) > 0 &&
        Number.isFinite(q) &&
        q > 0 &&
        (v.unit_code === 'portion'
          ? /^\d+(?:\.\d{1,2})?$/.test(quantities[v.id]) && q <= 1000000
          : Number.isInteger(q) && q <= 10000000)
      );
    });
  const total = chosen.reduce((sum, v) => sum + lineTotal(v.id), 0);
  const variants = data.variants.filter(
    (v) =>
      v.active &&
      data.products.some((p) => p.id === v.product_id && p.active) &&
      (roundId
        ? data.roundProducts.some(
            (rp) => rp.round_id === roundId && rp.variant_id === v.id && rp.listed,
          )
        : true),
  );
  const filtered = variants.filter(
    (v) =>
      `${name(v.id)} ${v.name}`.toLowerCase().includes(search.trim().toLowerCase()) &&
      (category === 'all' ||
        data.products.some((p) => p.id === v.product_id && p.category_id === category)),
  );
  const sales = data.sales.filter(
    (sale) =>
      !historyDay ||
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
        new Date(sale.sold_at),
      ) === historyDay,
  );
  function add(id: string) {
    if (busy || saving.current || rate(id) <= 0) return;
    const v = data.variants.find((v) => v.id === id)!;
    setQuantities((q) => ({
      ...q,
      [id]:
        id in q
          ? v.pricing_mode === 'actual_weight' || v.unit_code === 'portion'
            ? q[id]
            : String(Number(q[id] || 0) + 1)
          : v.pricing_mode === 'actual_weight'
            ? ''
            : v.unit_code === 'portion'
              ? String(rate(id) / 100)
              : '1',
    }));
    setSearch('');
    setSaved('');
    requestAnimationFrame(() => {
      if (v.pricing_mode === 'actual_weight' || v.unit_code === 'portion') {
        inputRefs.current[id]?.focus();
        inputRefs.current[id]?.select();
      } else searchRef.current?.focus();
    });
  }
  function reset() {
    setQuantities({});
    setCustomer('');
    setFlat('');
    setSearch('');
    attempt.current = null;
    onNew();
    requestAnimationFrame(() => searchRef.current?.focus());
  }
  async function complete(method: 'cash' | 'upi' | 'pending') {
    if (!valid || busy || saving.current) return;
    saving.current = true;
    try {
      const base = {
        round_id: roundId || null,
        order_id: orderId || null,
        customer: customer.trim(),
        flat: flat.trim(),
        method,
        items: chosen.map((v) => ({
          variant_id: v.id,
          quantity: v.unit_code === 'portion' ? 1 : Number(quantities[v.id]),
          ...(v.unit_code === 'portion' ? { amount_paise: lineTotal(v.id) } : {}),
        })),
      };
      const fingerprint = JSON.stringify(base);
      if (!attempt.current || attempt.current.fingerprint !== fingerprint)
        attempt.current = { fingerprint, key: crypto.randomUUID() };
      const success = await run(
        () => saveSale({ ...base, key: attempt.current!.key }),
        `${money(total)} sale saved · ${method === 'pending' ? 'payment pending' : method.toUpperCase() + ' received'}. Ready for the next customer.`,
      );
      if (success) {
        setSaved(
          `${money(total)} saved · ${method === 'pending' ? 'payment pending' : method.toUpperCase() + ' received'}`,
        );
        reset();
      }
    } finally {
      saving.current = false;
    }
  }
  const basis = (v: Workspace['variants'][number]) =>
    v.pricing_mode === 'actual_weight'
      ? v.pricing_quantity === 1000
        ? 'kg'
        : `${v.pricing_quantity} g`
      : v.unit_code === 'bunch'
        ? 'bundle'
        : v.unit_code;
  return (
    <div className="admin-page pos-page">
      <div className="admin-section-heading">
        <div>
          <p className="eyebrow">FreshClub counter</p>
          <h2>Billing & sales</h2>
        </div>
        <div className="pos-view-tabs" aria-label="Billing views">
          {(['billing', 'history'] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>
              {v === 'billing' ? 'New bill' : 'Sales history'}
            </button>
          ))}
        </div>
      </div>
      {view === 'billing' ? (
        <>
          {saved && (
            <p className="notice notice-success" role="status">
              ✓ {saved} · Ready for the next customer.
            </p>
          )}
          <div className="pos-layout">
            <section className="pos-picker admin-card">
              <div className="pos-picker-heading">
                <h3>Choose products</h3>
                <label className="pos-day">
                  <span className="sr-only">Price list for delivery day</span>
                  <select
                    value={roundId}
                    disabled={!!order || busy || chosen.length > 0}
                    onChange={(e) => setRoundId(e.target.value)}
                  >
                    <option value="">Default prices</option>
                    {data.rounds
                      .filter((r) => r.id === roundId || (r.active && r.delivery_date >= today))
                      .sort((a, b) => a.delivery_date.localeCompare(b.delivery_date))
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {new Intl.DateTimeFormat('en-IN', {
                            weekday: 'short',
                            day: 'numeric',
                            month: 'short',
                            timeZone: 'Asia/Kolkata',
                          }).format(new Date(`${r.delivery_date}T12:00:00Z`))}
                        </option>
                      ))}
                  </select>
                </label>
              </div>
              <label className="pos-search">
                <span className="sr-only">Find a product</span>
                <input
                  ref={searchRef}
                  autoFocus
                  type="search"
                  placeholder="Search products…"
                  value={search}
                  disabled={busy}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (filtered.length) add(filtered[0].id);
                    }
                  }}
                />
                <span>Enter to add</span>
              </label>
              <div className="pos-categories" aria-label="Filter products by category">
                <button
                  type="button"
                  aria-pressed={category === 'all'}
                  onClick={() => setCategory('all')}
                >
                  All
                </button>
                {data.categories
                  .filter(
                    (c) =>
                      c.active &&
                      variants.some((v) =>
                        data.products.some((p) => p.id === v.product_id && p.category_id === c.id),
                      ),
                  )
                  .map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={category === c.id}
                      onClick={() => setCategory(c.id)}
                    >
                      {c.name}
                    </button>
                  ))}
              </div>
              <div className="pos-product-grid">
                {filtered.map((v) => (
                  <button
                    className={`pos-product ${v.id in quantities ? 'pos-product-selected' : ''}`}
                    type="button"
                    key={v.id}
                    disabled={busy || rate(v.id) <= 0}
                    onClick={() => add(v.id)}
                  >
                    <span className="pos-product-mark">{v.id in quantities ? '✓' : '+'}</span>
                    {data.products.find((p) => p.id === v.product_id)?.image_path && (
                      <img
                        className="pos-product-photo"
                        src={productImageUrl(
                          data.products.find((p) => p.id === v.product_id)?.image_path,
                        )}
                        alt=""
                        loading="lazy"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    )}
                    <strong>{name(v.id)}</strong>
                    <small>{v.name}</small>
                    <span className="pos-product-rate">
                      {rate(v.id) > 0
                        ? `${money(rate(v.id))} / ${basis(v)}`
                        : 'Set price in catalogue'}
                    </span>
                  </button>
                ))}
              </div>
              {!filtered.length && (
                <p className="empty-state">
                  No products found. Check this weekend’s availability in Weekly catalogue.
                </p>
              )}
              <a className="pos-mobile-bill" href="#current-bill">
                View bill · {chosen.length} items <strong>{money(total)}</strong>
              </a>
            </section>
            <aside className="pos-bill admin-card" id="current-bill">
              <div className="pos-bill-heading">
                <div>
                  <p className="eyebrow">{order ? order.reference : 'Walk-up sale'}</p>
                  <h3>
                    Current bill <span>{chosen.length}</span>
                  </h3>
                </div>
                <button
                  type="button"
                  className="text-button"
                  disabled={busy || !chosen.length}
                  onClick={() => {
                    if (window.confirm('Clear this bill and start a new sale?')) {
                      reset();
                      setSaved('');
                    }
                  }}
                >
                  Clear
                </button>
              </div>
              <details className="pos-customer" open={!!order}>
                <summary>
                  {order ? `${customer} · ${flat}` : '＋ Customer / flat (optional)'}
                </summary>
                <div className="form-grid">
                  <label className="field">
                    <span>Name</span>
                    <input
                      value={customer}
                      maxLength={80}
                      disabled={busy}
                      onChange={(e) => setCustomer(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>Flat / block</span>
                    <input
                      value={flat}
                      maxLength={250}
                      disabled={busy}
                      onChange={(e) => setFlat(e.target.value)}
                    />
                  </label>
                </div>
              </details>
              <div className="pos-bill-lines">
                {!chosen.length && (
                  <div className="pos-empty-bill">
                    <span aria-hidden="true">＋</span>
                    <h4>Start with a product</h4>
                    <p>
                      Tap an item to add it here.
                      <br />
                      Enter the weight or quantity, then collect payment.
                    </p>
                  </div>
                )}
                {chosen.map((v) => {
                  const weighted = v.pricing_mode === 'actual_weight';
                  const portion = v.unit_code === 'portion';
                  const countUnit =
                    v.unit_code === 'bunch' || v.unit_code === 'bundle'
                      ? 'bundles'
                      : v.unit_code === 'piece'
                        ? 'pieces'
                        : 'units';
                  return (
                    <div key={v.id} className="pos-bill-line">
                      <div className="pos-line-heading">
                        <div>
                          <strong>{name(v.id)}</strong>
                          <small>
                            {money(rate(v.id))} / {basis(v)}
                          </small>
                        </div>
                        <button
                          type="button"
                          className="pos-remove"
                          aria-label={`Remove ${name(v.id)}`}
                          disabled={busy}
                          onClick={() =>
                            setQuantities((q) => {
                              const next = { ...q };
                              delete next[v.id];
                              return next;
                            })
                          }
                        >
                          ×
                        </button>
                      </div>
                      <div className="pos-quantity-line">
                        <div className="pos-quantity-input">
                          {!weighted && !portion && (
                            <button
                              type="button"
                              aria-label={`Decrease ${name(v.id)}`}
                              disabled={busy || Number(quantities[v.id]) <= 1}
                              onClick={() =>
                                setQuantities((q) => ({
                                  ...q,
                                  [v.id]: String(Math.max(1, Number(q[v.id]) - 1)),
                                }))
                              }
                            >
                              −
                            </button>
                          )}
                          <input
                            ref={(el) => {
                              inputRefs.current[v.id] = el;
                            }}
                            aria-label={`${name(v.id)} ${portion ? 'amount in rupees' : weighted ? 'weight in grams' : 'quantity'}`}
                            type="number"
                            inputMode={portion ? 'decimal' : 'numeric'}
                            min={portion ? '0.01' : '1'}
                            max={portion ? '1000000' : '10000000'}
                            step={portion ? '0.01' : '1'}
                            value={quantities[v.id]}
                            disabled={busy}
                            placeholder={weighted ? 'Enter weight' : 'Amount'}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) =>
                              setQuantities((q) => ({ ...q, [v.id]: e.target.value }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                searchRef.current?.focus();
                                searchRef.current?.select();
                              }
                            }}
                          />
                          <span>{portion ? '₹' : weighted ? 'g' : countUnit}</span>
                          {!weighted && !portion && (
                            <button
                              type="button"
                              aria-label={`Increase ${name(v.id)}`}
                              disabled={busy}
                              onClick={() =>
                                setQuantities((q) => ({
                                  ...q,
                                  [v.id]: String(Number(q[v.id] || 0) + 1),
                                }))
                              }
                            >
                              +
                            </button>
                          )}
                        </div>
                        <strong className="pos-line-amount">{money(lineTotal(v.id))}</strong>
                      </div>
                      {(weighted || portion) && (
                        <div className="pos-presets">
                          {(weighted ? [250, 500, 1000] : [5, 10, 20]).map((q) => (
                            <button
                              type="button"
                              key={q}
                              disabled={busy}
                              onClick={() =>
                                setQuantities((current) => ({ ...current, [v.id]: String(q) }))
                              }
                            >
                              {weighted ? (q === 1000 ? '1 kg' : `${q} g`) : `₹${q}`}
                            </button>
                          ))}
                          <span>{weighted ? 'or type exact grams' : 'or type any amount'}</span>
                        </div>
                      )}
                      {(!quantities[v.id] || Number(quantities[v.id]) <= 0) && (
                        <small className="pos-line-warning">
                          {weighted
                            ? 'Enter the actual weight to continue.'
                            : 'Enter an amount or quantity.'}
                        </small>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="pos-checkout">
                <div className="pos-total">
                  <span>
                    Total to collect
                    <small>
                      {chosen.length} {chosen.length === 1 ? 'item' : 'items'}
                    </small>
                  </span>
                  <strong>{money(total)}</strong>
                </div>
                <div className="pos-payment-buttons">
                  <button
                    type="button"
                    className="pos-pay pos-pay-upi"
                    disabled={busy || !valid}
                    onClick={() => void complete('upi')}
                  >
                    {busy ? 'Saving…' : 'UPI received'}
                    <small>Save & next customer</small>
                  </button>
                  <button
                    type="button"
                    className="pos-pay pos-pay-cash"
                    disabled={busy || !valid}
                    onClick={() => void complete('cash')}
                  >
                    {busy ? 'Saving…' : 'Cash received'}
                    <small>Save & next customer</small>
                  </button>
                </div>
                <button
                  className="pos-pending"
                  type="button"
                  disabled={busy || !valid}
                  onClick={() => void complete('pending')}
                >
                  Save with payment pending
                </button>
              </div>
            </aside>
          </div>
        </>
      ) : (
        <>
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
                      sales
                        .filter((s) => s.method === m)
                        .reduce((sum, s) => sum + s.total_paise, 0),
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
        </>
      )}
    </div>
  );
}
