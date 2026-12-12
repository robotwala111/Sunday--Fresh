import { useRef, useState, type FormEvent } from 'react';
import { getAdminWorkspace, saveWeekendItem } from '../services/admin';
import { productImageUrl } from '../lib/product-image-url';
import { Button } from './ui/button';

type Workspace = Awaited<ReturnType<typeof getAdminWorkspace>>;
type Run = (action: () => Promise<unknown>, message: string) => Promise<boolean>;
type Variant = Workspace['variants'][number];
const day = (date: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(date);
function saturday(date: string) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() === 0 ? 1 : (d.getUTCDay() + 1) % 7));
  return d.toISOString().slice(0, 10);
}
function addDays(date: string, amount: number) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + amount);
  return d.toISOString().slice(0, 10);
}
function upcomingWeekend() {
  const today = day(new Date());
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  return dow === 0 || dow === 6 ? saturday(today) : addDays(today, 6 - dow);
}
function label(date: string) {
  const format = (d: string) =>
    new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      timeZone: 'Asia/Kolkata',
    }).format(new Date(`${d}T12:00:00Z`));
  return `${format(date)} – ${format(addDays(date, 1))}`;
}
function basis(v: Variant) {
  return v.pricing_mode === 'actual_weight'
    ? v.pricing_quantity === 1000
      ? 'kg'
      : `${v.pricing_quantity} g`
    : v.unit_code === 'portion'
      ? 'portion'
      : v.unit_code === 'bunch'
        ? 'bundle'
        : v.unit_code;
}
function sellingUnit(v: Variant) {
  return v.pricing_mode === 'actual_weight'
    ? 'kg'
    : v.unit_code === 'bunch'
      ? 'bundle'
      : v.unit_code;
}
function SellingOptions() {
  return (
    <>
      <option value="">Choose selling type</option>
      <option value="bundle">Per bundle</option>
      <option value="kg">Per kg</option>
      <option value="piece">Per piece</option>
      <option value="portion">Fixed amount</option>
      <option value="pack">Per pack</option>
      <option value="egg">Per egg</option>
    </>
  );
}
function paise(value: string) {
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(value))
    throw new Error('Enter a valid price, with up to two decimals.');
  const [whole, fraction = ''] = value.split('.');
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (result > 100000000) throw new Error('Price is too large.');
  return result;
}
function listing(data: Workspace, weekend: string, v: Variant) {
  const rounds = data.rounds.filter(
    (r) => r.delivery_date === weekend || r.delivery_date === addDays(weekend, 1),
  );
  const rows = data.roundProducts.filter(
    (rp) => rounds.some((r) => r.id === rp.round_id) && rp.variant_id === v.id,
  );
  return {
    price: rows[0]?.price_paise ?? v.price_paise ?? 0,
    available:
      v.active &&
      data.products.some((p) => p.id === v.product_id && p.active) &&
      rows.some((r) => r.listed),
  };
}

export function WeeklyCatalogue({ data, run, busy }: { data: Workspace; run: Run; busy: boolean }) {
  const [weekend, setWeekend] = useState(upcomingWeekend);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [editingUnit, setEditingUnit] = useState('');
  const variants = data.variants.filter((v) => !v.replaced_by);
  const [editing, setEditing] = useState<Variant | 'new' | null>(null);
  const weekends = [
    ...new Set([
      upcomingWeekend(),
      ...Array.from({ length: 6 }, (_, i) => addDays(upcomingWeekend(), i * 7)),
      ...data.rounds
        .map((r) => saturday(r.delivery_date))
        .filter((d) => addDays(d, 1) >= day(new Date())),
    ]),
  ].sort();
  const rows = variants.filter((v) => {
    const p = data.products.find((p) => p.id === v.product_id);
    const state = listing(data, weekend, v);
    return (
      p &&
      `${p.name} ${v.name}`.toLowerCase().includes(search.toLowerCase()) &&
      (filter === 'all' || (filter === 'active' ? state.available : !state.available))
    );
  });
  const active = variants.filter((v) => listing(data, weekend, v).available).length;
  return (
    <div className="admin-page weekly-catalogue">
      <div className="admin-section-heading">
        <div>
          <p className="eyebrow">Your weekend market</p>
          <h2>Weekly catalogue</h2>
          <p className="muted">Set prices and availability for Saturday & Sunday together.</p>
        </div>
        <Button onClick={() => (setEditingUnit(''), setEditing('new'))}>+ Add item</Button>
      </div>
      <div className="week-picker admin-card">
        <label className="field">
          <span>Weekend</span>
          <select value={weekend} onChange={(e) => setWeekend(e.target.value)}>
            {weekends.map((w) => (
              <option key={w} value={w}>
                {label(w)}
              </option>
            ))}
          </select>
        </label>
        <div className="week-summary">
          <strong>{active} available</strong>
          <span>{variants.length - active} inactive · prices apply to this weekend only</span>
        </div>
      </div>
      <div className="catalogue-toolbar">
        <input
          aria-label="Search catalogue"
          type="search"
          placeholder="Search items…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="catalogue-filters">
          {['all', 'active', 'inactive'].map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f === 'all' ? 'All items' : f === 'active' ? 'Available' : 'Inactive'}
            </button>
          ))}
        </div>
      </div>
      <div className="simple-catalogue-list">
        {rows.map((v) => {
          const p = data.products.find((p) => p.id === v.product_id)!;
          const state = listing(data, weekend, v);
          return (
            <ItemRow
              key={`${weekend}:${v.id}:${state.price}:${state.available}`}
              data={data}
              variant={v}
              name={p.name}
              weekend={weekend}
              price={state.price}
              available={state.available}
              busy={busy}
              run={run}
              onEdit={(unit) => {
                setEditingUnit(unit ?? '');
                setEditing(v);
              }}
            />
          );
        })}
        {!rows.length && (
          <div className="empty-panel">
            <h3>{search ? 'No matching items' : 'Your catalogue is ready for fresh items'}</h3>
            <p>Add an item with its name, unit and sale price.</p>
            <Button onClick={() => (setEditingUnit(''), setEditing('new'))}>+ Add item</Button>
          </div>
        )}
      </div>
      {editing && (
        <ItemEditor
          key={editing === 'new' ? 'new' : editing.id}
          data={data}
          variant={editing === 'new' ? null : editing}
          selectedUnit={editingUnit}
          weekend={weekend}
          run={run}
          busy={busy}
          close={() => setEditing(null)}
        />
      )}
    </div>
  );
}
function ItemRow({
  data,
  variant: v,
  name,
  weekend,
  price,
  available,
  busy,
  run,
  onEdit,
}: {
  data: Workspace;
  variant: Variant;
  name: string;
  weekend: string;
  price: number;
  available: boolean;
  busy: boolean;
  run: Run;
  onEdit: (unit?: string) => void;
}) {
  const [value, setValue] = useState(price > 0 ? (price / 100).toFixed(2) : '');
  const original = price > 0 ? (price / 100).toFixed(2) : '';
  const product = data.products.find((p) => p.id === v.product_id)!;
  async function save(nextAvailable: boolean) {
    await run(
      async () => {
        const amount = paise(value || '0');
        if (nextAvailable && amount <= 0)
          throw new Error('Set a price before making this item available.');
        await saveWeekendItem({
          variant_id: v.id,
          weekend,
          name,
          category_id: product.category_id,
          price_paise: amount,
          available: nextAvailable,
        });
      },
      nextAvailable ? 'Weekend item updated.' : 'Item marked inactive for this weekend.',
    );
  }
  return (
    <form
      className={`simple-item-row ${available ? '' : 'item-inactive'}`}
      onSubmit={(e) => {
        e.preventDefault();
        void save(available);
      }}
    >
      <div className="simple-item-name">
        {product.image_path && (
          <img
            className="catalogue-item-photo"
            src={productImageUrl(product.image_path)}
            alt=""
            loading="lazy"
            onError={(e) => {
              e.currentTarget.style.display = 'none';
            }}
          />
        )}
        <strong>{name}</strong>
        <small>
          {data.categories.find((c) => c.id === product.category_id)?.name || 'Groceries'} · per{' '}
          {basis(v)}
        </small>
      </div>
      <label className="simple-selling-type">
        <span>Selling type</span>
        <select
          aria-label={`${name} selling type`}
          value={sellingUnit(v)}
          disabled={busy}
          onChange={(e) => onEdit(e.target.value)}
        >
          <SellingOptions />
        </select>
      </label>
      <label className="simple-price">
        <span>₹ / {basis(v)}</span>
        <input
          aria-label={`${name} price per ${basis(v)}`}
          inputMode="decimal"
          placeholder="Set price"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          disabled={busy}
        />
      </label>
      <div className="simple-item-actions">
        {value !== original && (
          <Button type="submit" disabled={busy}>
            Save price
          </Button>
        )}
        <button
          className="availability-toggle"
          type="button"
          role="switch"
          aria-checked={available}
          aria-label={`${name} available this weekend`}
          disabled={busy}
          onClick={() => void save(!available)}
        >
          <span className="toggle-track">
            <span />
          </span>
          <span>{available ? 'Available' : 'Inactive'}</span>
        </button>
        <button className="text-button" type="button" onClick={() => onEdit()} disabled={busy}>
          Edit
        </button>
      </div>
    </form>
  );
}
function ItemEditor({
  data,
  variant,
  selectedUnit,
  weekend,
  run,
  busy,
  close,
}: {
  data: Workspace;
  variant: Variant | null;
  selectedUnit: string;
  weekend: string;
  run: Run;
  busy: boolean;
  close: () => void;
}) {
  const product = data.products.find((p) => p.id === variant?.product_id);
  const state = variant ? listing(data, weekend, variant) : null;
  const id = useRef(variant?.id ?? crypto.randomUUID());
  const [error, setError] = useState('');
  const [unit, setUnit] = useState(selectedUnit || (variant ? sellingUnit(variant) : ''));
  const [price, setPrice] = useState(
    selectedUnit && variant && selectedUnit !== sellingUnit(variant)
      ? ''
      : state && state.price > 0
        ? (state.price / 100).toFixed(2)
        : '',
  );
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    const values = new FormData(e.currentTarget);
    try {
      const amount = paise(String(values.get('price')));
      if (amount <= 0) throw new Error('Enter a price greater than zero.');
      const saved = await run(
        () =>
          saveWeekendItem({
            variant_id: id.current,
            weekend,
            name: String(values.get('name')).trim(),
            category_id: String(values.get('category') || '') || null,
            unit,
            price_paise: amount,
            available: values.get('available') === 'on',
          }),
        variant ? 'Item updated for this weekend.' : 'Item added for this weekend.',
      );
      if (saved) close();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Check the item details.');
    }
  }
  return (
    <div
      className="catalogue-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) close();
      }}
    >
      <section
        className="catalogue-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="item-title"
      >
        <div className="card-heading">
          <div>
            <p className="eyebrow">{label(weekend)}</p>
            <h3 id="item-title">{variant ? 'Edit item' : 'Add an item'}</h3>
          </div>
          <button
            className="close-detail"
            type="button"
            aria-label="Close item editor"
            disabled={busy}
            onClick={close}
          >
            ×
          </button>
        </div>
        <form className="inline-form" onSubmit={(e) => void submit(e)}>
          <label className="field">
            <span>Item name</span>
            <input
              name="name"
              defaultValue={product?.name}
              placeholder="e.g. Tomatoes"
              autoFocus
              maxLength={100}
              required
            />
          </label>
          <div className="form-grid">
            <label className="field">
              <span>Selling type</span>
              <select
                aria-label="Selling type"
                value={unit}
                onChange={(e) => {
                  setUnit(e.target.value);
                  setPrice('');
                }}
                required
              >
                <SellingOptions />
              </select>
            </label>
            <label className="field">
              <span>{unit === 'portion' ? 'Default amount (₹)' : `Sale price (₹ / ${unit})`}</span>
              <input
                name="price"
                inputMode="decimal"
                placeholder="e.g. 60"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                required
              />
            </label>
          </div>
          {unit === 'portion' && (
            <p className="small-note">
              Set a default such as ₹5. At billing, choose ₹5, ₹10 or enter a custom amount.
              Residents order portions.
            </p>
          )}
          <label className="field">
            <span>
              Category <small>(optional)</small>
            </span>
            <select name="category" defaultValue={product?.category_id ?? ''}>
              <option value="">Groceries</option>
              {data.categories
                .filter((c) => c.active)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="check-field">
            <input type="checkbox" name="available" defaultChecked={state?.available ?? true} />
            <span>Available this weekend</span>
          </label>
          {error && (
            <p className="notice notice-error" role="alert">
              {error}
            </p>
          )}
          <div className="form-actions">
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving…' : variant ? 'Save item' : 'Add item'}
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}
