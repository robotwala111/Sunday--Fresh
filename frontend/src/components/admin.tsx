import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import type { Session } from '@supabase/supabase-js';
import type { Json, Tables } from '../types/database.generated';
import { money } from '../../../shared/catalogue';
import {
  adjustStock,
  uploadProductImage,
  removeUnusedProductImage,
  configureBusiness,
  finaliseInvoice,
  getAdminWorkspace,
  getStaffOrder,
  receivePurchase,
  recordExpense,
  recordPayment,
  setOrderStatus,
} from '../services/admin';
import { guestReceiptSchema, type GuestReceipt } from '../services/commerce';
import { queryClient } from '../lib/query-client';
import { supabase } from '../lib/supabase';
import { Button } from './ui/button';
import { validateProductImage } from '../lib/product-images';

type Workspace = Awaited<ReturnType<typeof getAdminWorkspace>>;
type NoticeRunner = (action: () => Promise<unknown>, message: string) => Promise<boolean>;
type Order = Tables<'fc_orders'>;
type Product = Tables<'fc_products'>;

const navigation = [
  { id: 'overview', label: 'Overview', symbol: '⌂' },
  { id: 'orders', label: 'Orders', symbol: '▤' },
  { id: 'catalogue', label: 'Products & categories', symbol: '✳', owner: true },
  { id: 'rounds', label: 'Delivery days', symbol: '◷', owner: true },
  { id: 'inventory', label: 'Inventory', symbol: '▦' },
  { id: 'reports', label: 'Reports', symbol: '↗' },
  { id: 'settings', label: 'Settings', symbol: '⚙', owner: true },
] as const;
type TabId = (typeof navigation)[number]['id'];

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

function dateInKolkata(date: Date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(date);
}

function rupeesToPaise(value: string) {
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(value))
    throw new Error('Enter a valid amount with up to two decimals.');
  const [whole, fraction = ''] = value.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function paiseToRupees(value: number | null) {
  return value === null ? '' : (value / 100).toFixed(2);
}

function inputDateTime(date: string, time: string) {
  return `${date}T${time}`;
}

function kolkataDateTime(value: string) {
  if (!value) throw new Error('Complete all session dates and times.');
  const [date, time] = value.split('T');
  if (!date || !time) throw new Error('Enter a valid session date and time.');
  return new Date(`${date}T${time}:00+05:30`).toISOString();
}

function addDays(date: string, amount: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

function nextSaturday() {
  const today = dateInKolkata(new Date());
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const daysUntilSaturday = (6 - weekday + 7) % 7 || 7;
  return addDays(today, daysUntilSaturday);
}

function getString(value: Json, key: string) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const field = value[key];
    return typeof field === 'string' ? field : '';
  }
  return '';
}

function displayDate(value: string) {
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(value));
}

function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`admin-card ${className}`}>{children}</section>;
}

function AdminHeader({
  role,
  email,
  signOut,
}: {
  role: string;
  email: string;
  signOut: () => void;
}) {
  return (
    <div className="admin-topbar">
      <div>
        <p className="eyebrow">FreshClub workspace</p>
        <h1>Good day, {email.split('@')[0]}</h1>
      </div>
      <div className="admin-user">
        <span className="role-pill">{role}</span>
        <Button type="button" variant="outline" onClick={signOut}>
          Sign out
        </Button>
      </div>
    </div>
  );
}

function Overview({ data }: { data: Workspace }) {
  const activeRound = data.rounds
    .filter((round) => round.active && round.delivery_date >= dateInKolkata(new Date()))
    .sort((a, b) => a.delivery_date.localeCompare(b.delivery_date))[0];
  const orders = activeRound
    ? data.orders.filter((order) => order.round_id === activeRound.id)
    : [];
  const waiting = orders.filter((order) => order.status === 'received').length;
  const packed = orders.filter((order) => order.status === 'packed').length;
  const outstanding = data.paymentSummaries.reduce(
    (total, summary) => total + (summary.balance_paise ?? 0),
    0,
  );
  const invoiced = data.invoices.reduce((total, invoice) => total + invoice.total_paise, 0);
  const deliveryDate = activeRound ? displayDate(activeRound.delivery_date) : 'No active session';

  return (
    <div className="admin-page">
      <div className="admin-section-heading">
        <div>
          <p className="eyebrow">
            {activeRound ? `Next delivery · ${deliveryDate}` : 'Your business at a glance'}
          </p>
          <h2>Overview</h2>
        </div>
        <span className={`round-state ${activeRound ? 'round-state-active' : ''}`}>
          {activeRound ? 'Sales session active' : 'No active session'}
        </span>
      </div>
      <div className="metric-grid">
        <Metric
          label="Orders for next delivery"
          value={orders.length}
          detail="Customer delivery orders"
        />
        <Metric label="Need confirmation" value={waiting} detail="New orders to review" />
        <Metric label="Packed for delivery" value={packed} detail="Ready to complete delivery" />
        <Metric
          label="Outstanding balance"
          value={money(outstanding)}
          detail="Across all invoices"
        />
      </div>
      <div className="admin-two-column">
        <Card>
          <div className="card-heading">
            <h3>Recent orders</h3>
            <span>{data.orders.length} total</span>
          </div>
          {data.orders.length ? (
            <div className="compact-list">
              {data.orders.slice(0, 6).map((order) => (
                <div className="compact-row" key={order.id}>
                  <div>
                    <strong>{order.reference}</strong>
                    <small>
                      {getString(order.customer_snapshot, 'name') || 'Customer'} ·{' '}
                      {displayDate(order.created_at)}
                    </small>
                  </div>
                  <StatusPill value={order.status} />
                </div>
              ))}
            </div>
          ) : (
            <p className="muted">Orders will appear here as customers check out.</p>
          )}
        </Card>
        <Card>
          <div className="card-heading">
            <h3>Sales snapshot</h3>
            <span>All time</span>
          </div>
          <div className="report-highlight">
            <strong>{money(invoiced)}</strong>
            <span>Invoiced sales</span>
          </div>
          <div className="summary-row">
            <span>Payments recorded</span>
            <strong>
              {money(data.payments.reduce((sum, payment) => sum + payment.amount_paise, 0))}
            </strong>
          </div>
          <div className="summary-row">
            <span>Products in catalogue</span>
            <strong>{data.products.filter((product) => product.active).length}</strong>
          </div>
          <div className="summary-row">
            <span>Inventory items tracked</span>
            <strong>{data.inventory.length}</strong>
          </div>
        </Card>
      </div>
    </div>
  );
}

function Metric({ label, value, detail }: { label: string; value: ReactNode; detail: string }) {
  return (
    <div className="metric-card">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </div>
  );
}

function StatusPill({ value }: { value: string }) {
  return <span className={`status-pill status-${value}`}>{value.replace('_', ' ')}</span>;
}

function OrdersPage({ data, run, busy }: { data: Workspace; run: NoticeRunner; busy: boolean }) {
  const [filter, setFilter] = useState('all');
  const [selectedId, setSelectedId] = useState('');
  const [day, setDay] = useState('all');
  const [search, setSearch] = useState('');
  const orders = data.orders.filter(
    (order) =>
      (filter === 'all' ||
        (filter === 'pending'
          ? ['received', 'confirmed', 'packed'].includes(order.status)
          : order.status === filter)) &&
      (day === 'all' || getString(order.delivery_snapshot, 'delivery_date') === day) &&
      `${getString(order.customer_snapshot, 'name')} ${getString(order.customer_snapshot, 'phone')} ${getString(order.delivery_snapshot, 'address')}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const procurementOrders = new Set(
    data.orders
      .filter(
        (order) =>
          !['cancelled', 'delivered'].includes(order.status) &&
          (day === 'all' || getString(order.delivery_snapshot, 'delivery_date') === day),
      )
      .map((order) => order.id),
  );
  const procurement = new Map<string, { name: string; unit: string; quantity: number }>();
  for (const item of data.orderItems.filter((item) => procurementOrders.has(item.order_id))) {
    const current = procurement.get(item.variant_id ?? item.product_name + item.variant_name) ?? {
      name: `${item.product_name} · ${item.variant_name}`,
      unit: item.unit_code,
      quantity: 0,
    };
    current.quantity += item.confirmed_quantity ?? item.requested_quantity;
    procurement.set(item.variant_id ?? item.product_name + item.variant_name, current);
  }
  const selectedOrder = data.orders.find((order) => order.id === selectedId);

  return (
    <div className="admin-page">
      <div className="admin-section-heading">
        <div>
          <p className="eyebrow">Fulfilment and billing</p>
          <h2>Orders</h2>
        </div>
        <label className="select-inline">
          <span className="sr-only">Filter orders</span>
          <select value={filter} onChange={(event) => setFilter(event.target.value)}>
            <option value="all">All statuses</option>
            {['pending', 'received', 'confirmed', 'packed', 'delivered', 'cancelled'].map(
              (status) => (
                <option key={status}>{status}</option>
              ),
            )}
          </select>
        </label>
      </div>
      <div className="shop-toolbar">
        <label className="field">
          <span>Delivery day</span>
          <select value={day} onChange={(event) => setDay(event.target.value)}>
            <option value="all">All delivery days</option>
            {data.rounds.map((round) => (
              <option key={round.id} value={round.delivery_date}>
                {displayDate(round.delivery_date)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Customer, mobile or flat</span>
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search orders"
          />
        </label>
      </div>
      <Card>
        <h3>Procurement quantities</h3>
        <p className="small-note">
          Outstanding orders for the selected delivery day, excluding delivered and cancelled
          orders.
        </p>
        {[...procurement.entries()].map(([id, item]) => (
          <div className="compact-row" key={id}>
            <span>{item.name}</span>
            <strong>
              {item.quantity} {item.unit}
            </strong>
          </div>
        ))}
        {!procurement.size && <p className="muted">No quantities to procure.</p>}
      </Card>
      <div className={`orders-layout ${selectedId ? 'orders-layout-open' : ''}`}>
        <Card className="order-list-card">
          {!orders.length && <p className="muted">No orders match this filter.</p>}
          {orders.map((order) => (
            <button
              type="button"
              className={`order-list-row ${selectedId === order.id ? 'order-row-selected' : ''}`}
              key={order.id}
              onClick={() => setSelectedId(order.id)}
            >
              <span className="order-list-row-main">
                <strong>{order.reference}</strong>
                <small>
                  {getString(order.customer_snapshot, 'name') || 'Customer'} ·{' '}
                  {getString(order.delivery_snapshot, 'address')} ·{' '}
                  {displayDate(getString(order.delivery_snapshot, 'delivery_date'))}
                </small>
              </span>
              <span className="order-list-row-end">
                <StatusPill value={order.status} />
                <small>{displayDate(getString(order.delivery_snapshot, 'delivery_date'))}</small>
              </span>
            </button>
          ))}
        </Card>
        {selectedOrder ? (
          <OrderDetails
            key={selectedOrder.id}
            order={selectedOrder}
            workspace={data}
            run={run}
            busy={busy}
            close={() => setSelectedId('')}
          />
        ) : (
          <Card className="order-select-placeholder">
            <span aria-hidden="true">←</span>
            <p>Select an order to view its details.</p>
          </Card>
        )}
      </div>
    </div>
  );
}

function OrderDetails({
  order,
  workspace,
  run,
  busy,
  close,
}: {
  order: Order;
  workspace: Workspace;
  run: NoticeRunner;
  busy: boolean;
  close: () => void;
}) {
  const detail = useQuery({
    queryKey: ['admin-order', order.id],
    queryFn: async () => guestReceiptSchema.parse(await getStaffOrder(order.id)),
  });
  const customerName = getString(order.customer_snapshot, 'name');
  const phone = getString(order.customer_snapshot, 'phone');
  const address = getString(order.delivery_snapshot, 'address');
  const fulfilment = getString(order.delivery_snapshot, 'fulfilment');
  const invoice = detail.data?.invoice;
  const paymentSummary = workspace.paymentSummaries.find(
    (summary) => summary.order_id === order.id,
  );

  return (
    <Card className="order-detail-card">
      <div className="card-heading">
        <div>
          <p className="eyebrow">{order.reference}</p>
          <h3>Order details</h3>
        </div>
        <button
          className="close-detail"
          type="button"
          onClick={close}
          aria-label="Close order details"
        >
          ×
        </button>
      </div>
      {detail.isPending && (
        <div className="loading-state">
          <span className="spinner" /> Loading order…
        </div>
      )}
      {detail.isError && (
        <p className="notice notice-error" role="alert">
          {messageOf(detail.error)}
        </p>
      )}
      {detail.data && (
        <>
          <div className="customer-contact">
            <strong>{customerName || 'Customer'}</strong>
            <a href={`tel:${phone}`}>{phone}</a>
            <span>{fulfilment === 'pickup' ? 'Stall pickup' : address}</span>
          </div>
          <div className="order-detail-meta">
            <StatusPill value={detail.data.status} />
            <span>Placed {displayDate(order.created_at)}</span>
            <span>Delivery {displayDate(detail.data.delivery.delivery_date)}</span>
          </div>
          {order.notes && (
            <p className="order-note">
              <strong>Customer note</strong>
              <br />
              {order.notes}
            </p>
          )}
          <h4>Items and packing</h4>
          <ul className="admin-line-items">
            {detail.data.items.map((item) => (
              <li key={item.id}>
                <span>
                  {item.name}
                  <small>
                    {item.variant} · requested {item.requested_quantity}
                    {item.pricing_mode === 'actual_weight' ? ' g' : ` ${item.unit}`}
                  </small>
                </span>
                <span>
                  {item.fulfilled_quantity === null
                    ? 'Not packed'
                    : `Packed ${item.fulfilled_quantity}`}
                </span>
              </li>
            ))}
          </ul>
          {detail.data.status === 'received' && (
            <Button
              className="button-full"
              disabled={busy}
              onClick={() =>
                void run(() => setOrderStatus(order.id, 'confirmed'), 'Order confirmed.')
              }
            >
              Confirm order
            </Button>
          )}
          {['received', 'confirmed'].includes(detail.data.status) && (
            <PackingForm orderId={order.id} items={detail.data.items} run={run} busy={busy} />
          )}
          {detail.data.status === 'packed' && (
            <Button
              className="button-full"
              disabled={busy}
              onClick={() =>
                void run(() => setOrderStatus(order.id, 'delivered'), 'Order marked delivered.')
              }
            >
              Mark delivered
            </Button>
          )}
          {['received', 'confirmed'].includes(detail.data.status) && (
            <Button
              className="button-full danger-button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(`Cancel ${order.reference}? Its reservation will be released.`)
                ) {
                  void run(() => setOrderStatus(order.id, 'cancelled'), 'Order cancelled.');
                }
              }}
            >
              Cancel order
            </Button>
          )}
          <div className="payment-summary">
            <span>{paymentSummary?.payment_status?.replace('_', ' ') ?? 'unbilled'}</span>
            {paymentSummary?.total_paise !== null && paymentSummary?.total_paise !== undefined ? (
              <strong>
                {money(paymentSummary.paid_paise ?? 0)} paid ·{' '}
                {money(paymentSummary.balance_paise ?? 0)} due
              </strong>
            ) : (
              <strong>Invoice not finalised</strong>
            )}
          </div>
          {invoice &&
            paymentSummary &&
            paymentSummary.balance_paise !== null &&
            paymentSummary.balance_paise > 0 && (
              <PaymentForm
                key={`${invoice.id}:${paymentSummary.balance_paise}`}
                invoiceId={invoice.id}
                due={paymentSummary.balance_paise}
                run={run}
                busy={busy}
              />
            )}
        </>
      )}
    </Card>
  );
}

function PackingForm({
  orderId,
  items,
  run,
  busy,
}: {
  orderId: string;
  items: GuestReceipt['items'];
  run: NoticeRunner;
  busy: boolean;
}) {
  const [quantities, setQuantities] = useState(() =>
    Object.fromEntries(items.map((item) => [item.id, item.requested_quantity])),
  );
  const [prices, setPrices] = useState<Record<string, string>>(() =>
    Object.fromEntries(items.map((item) => [item.id, ''])),
  );
  const total = items.reduce(
    (sum, item) =>
      sum +
      Math.round(
        (Number(prices[item.id] || 0) * 100 * (quantities[item.id] ?? 0)) / item.pricing_quantity,
      ),
    0,
  );
  return (
    <form
      className="inline-form packing-form"
      onSubmit={(event) => {
        event.preventDefault();
        void run(
          () =>
            finaliseInvoice(
              orderId,
              quantities,
              Object.fromEntries(items.map((item) => [item.id, rupeesToPaise(prices[item.id])])),
            ),
          'Order packed and invoice finalised.',
        );
      }}
    >
      <h4>Pack and create invoice</h4>
      <p className="small-note">
        Enter actual prices and delivered quantities. Receive purchased stock in Inventory before
        billing.
      </p>
      {items.map((item) => (
        <div key={item.id}>
          <label className="field compact-field">
            <span>
              {item.name} · {item.variant} (
              {item.pricing_mode === 'actual_weight' ? 'grams' : item.unit})
            </span>
            <input
              type="number"
              min="0"
              max="10000000"
              step="1"
              value={quantities[item.id] ?? 0}
              onChange={(event) =>
                setQuantities((current) => ({ ...current, [item.id]: Number(event.target.value) }))
              }
              required
            />
          </label>
          <label className="field compact-field">
            <span>
              Actual price (₹ /{' '}
              {item.pricing_mode === 'actual_weight' ? `${item.pricing_quantity} g` : item.unit})
            </span>
            <input
              inputMode="decimal"
              pattern="[0-9]{1,6}([.][0-9]{1,2})?"
              value={prices[item.id]}
              onChange={(event) =>
                setPrices((current) => ({ ...current, [item.id]: event.target.value }))
              }
              required
            />
          </label>
        </div>
      ))}
      <strong>Final bill: {money(total)}</strong>
      <Button className="button-full" type="submit" disabled={busy}>
        Finalise packing & invoice
      </Button>
    </form>
  );
}

function PaymentForm({
  invoiceId,
  due,
  run,
  busy,
}: {
  invoiceId: string;
  due: number;
  run: NoticeRunner;
  busy: boolean;
}) {
  const [method, setMethod] = useState<'upi' | 'cash'>('upi');
  const [amount, setAmount] = useState(paiseToRupees(due));
  const [reference, setReference] = useState('');
  const [error, setError] = useState('');
  const paymentAttempt = useRef<{ fingerprint: string; key: string } | null>(null);
  return (
    <form
      className="inline-form"
      onSubmit={(event) => {
        event.preventDefault();
        setError('');
        try {
          const amountPaise = rupeesToPaise(amount);
          if (amountPaise > due)
            throw new Error(`Payment cannot exceed the remaining ${money(due)}.`);
          if (method === 'upi' && !reference.trim())
            throw new Error('Enter the UPI payment reference.');
          const fingerprint = JSON.stringify([invoiceId, method, amountPaise, reference.trim()]);
          let attempt = paymentAttempt.current;
          if (!attempt || attempt.fingerprint !== fingerprint) {
            attempt = { fingerprint, key: crypto.randomUUID() };
            paymentAttempt.current = attempt;
          }
          void run(
            () =>
              recordPayment({
                invoiceId,
                idempotencyKey: attempt.key,
                method,
                amountPaise,
                ...(method === 'upi' ? { reference: reference.trim() } : {}),
              }),
            'Payment recorded.',
          );
        } catch (cause) {
          setError(messageOf(cause));
        }
      }}
    >
      <h4>Record payment</h4>
      <p className="small-note">
        Manual reconciliation only. Balance due: <strong>{money(due)}</strong>
      </p>
      <label className="field compact-field">
        <span>Amount (₹)</span>
        <input
          inputMode="decimal"
          pattern="[0-9]{1,8}([.][0-9]{1,2})?"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          required
        />
      </label>
      <div className="payment-choices">
        <label className="choice-card">
          <input type="radio" checked={method === 'upi'} onChange={() => setMethod('upi')} />
          <span>
            <strong>UPI</strong>
          </span>
        </label>
        <label className="choice-card">
          <input type="radio" checked={method === 'cash'} onChange={() => setMethod('cash')} />
          <span>
            <strong>Cash</strong>
          </span>
        </label>
      </div>
      {method === 'upi' && (
        <label className="field compact-field">
          <span>UPI reference</span>
          <input
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            maxLength={100}
            required
          />
        </label>
      )}
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
      <Button className="button-full" type="submit" disabled={busy}>
        Record payment
      </Button>
    </form>
  );
}

function CataloguePage({ data, run, busy }: { data: Workspace; run: NoticeRunner; busy: boolean }) {
  return (
    <div className="admin-page">
      <div className="admin-section-heading">
        <div>
          <p className="eyebrow">Your market, your way</p>
          <h2>Products & pricing</h2>
        </div>
      </div>
      <div className="admin-two-column">
        <CategoryManager categories={data.categories} run={run} busy={busy} />
        <ProductManager data={data} run={run} busy={busy} />
      </div>
      <RoundProductsManager data={data} run={run} busy={busy} />
    </div>
  );
}

function CategoryManager({
  categories,
  run,
  busy,
}: {
  categories: Workspace['categories'];
  run: NoticeRunner;
  busy: boolean;
}) {
  const [editing, setEditing] = useState<Tables<'fc_categories'> | null>(null);
  return (
    <Card>
      <div className="card-heading">
        <h3>Categories</h3>
        <span>{categories.length}</span>
      </div>
      <form
        className="inline-form"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const values = new FormData(form);
          const payload = {
            ...(editing ? { id: editing.id } : {}),
            name: String(values.get('name')).trim(),
            slug: String(values.get('slug')).trim().toLowerCase(),
            sort_order: Number(values.get('sort_order') || 0),
            active: values.get('active') === 'on',
          };
          void run(
            () => configureBusiness('category', payload),
            editing ? 'Category updated.' : 'Category created.',
          ).then((saved) => {
            if (saved) {
              setEditing(null);
              form.reset();
            }
          });
        }}
      >
        <h4>{editing ? 'Edit category' : 'Add category'}</h4>
        <label className="field compact-field">
          <span>Name</span>
          <input name="name" defaultValue={editing?.name} maxLength={80} required />
        </label>
        <label className="field compact-field">
          <span>URL slug</span>
          <input name="slug" defaultValue={editing?.slug} pattern="[-a-z0-9]{1,100}" required />
        </label>
        <label className="field compact-field">
          <span>Sort order</span>
          <input name="sort_order" type="number" defaultValue={editing?.sort_order ?? 0} />
        </label>
        <label className="check-field">
          <input name="active" type="checkbox" defaultChecked={editing?.active ?? true} />
          <span>Visible in the shop</span>
        </label>
        <Button type="submit" disabled={busy}>
          {editing ? 'Save category' : 'Create category'}
        </Button>
        {editing && (
          <Button type="button" variant="outline" onClick={() => setEditing(null)}>
            Cancel edit
          </Button>
        )}
      </form>
      <div className="compact-list">
        {categories.map((category) => (
          <div className="compact-row" key={category.id}>
            <div>
              <strong>{category.name}</strong>
              <small>
                /{category.slug} · {category.active ? 'Visible' : 'Hidden'}
              </small>
            </div>
            <Button type="button" variant="outline" onClick={() => setEditing(category)}>
              Edit
            </Button>
          </div>
        ))}
      </div>
    </Card>
  );
}

function ProductPhotoField({ path }: { path: string | null }) {
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  const existing = path
    ? supabase?.storage.from('freshclub-products').getPublicUrl(path).data.publicUrl
    : '';
  return (
    <div className="product-photo-field">
      {(preview || existing) && (
        <img
          className="product-photo-preview"
          src={preview || existing}
          alt="Product photo preview"
        />
      )}
      <label className="field compact-field">
        <span>Product photo</span>
        <input
          name="photo"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={(event) => {
            setError('');
            const selected = event.target.files?.[0];
            if (!selected) {
              setPreview('');
              return;
            }
            try {
              validateProductImage(selected);
              setPreview(URL.createObjectURL(selected));
            } catch (cause) {
              setPreview('');
              event.target.value = '';
              setError(messageOf(cause));
            }
          }}
        />
        <small>JPG, PNG or WebP · up to 2 MB. Choose a photo, then save the product.</small>
      </label>
      {path && (
        <label className="check-field">
          <input name="remove_photo" type="checkbox" />
          <span>Remove current photo</span>
        </label>
      )}
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function ProductManager({
  data,
  run,
  busy,
}: {
  data: Workspace;
  run: NoticeRunner;
  busy: boolean;
}) {
  const [productId, setProductId] = useState('');
  const [photoRevision, setPhotoRevision] = useState(0);
  const product = data.products.find((item) => item.id === productId);
  return (
    <Card>
      <div className="card-heading">
        <h3>Products</h3>
        <span>{data.products.length}</span>
      </div>
      <label className="field compact-field">
        <span>Edit an existing product</span>
        <select value={productId} onChange={(event) => setProductId(event.target.value)}>
          <option value="">Create a new product</option>
          {data.products.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
              {item.active ? '' : ' (hidden)'}
            </option>
          ))}
        </select>
      </label>
      <form
        key={product?.id ?? 'new-product'}
        className="inline-form"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const values = new FormData(form);
          const payload = {
            ...(product ? { id: product.id } : {}),
            name: String(values.get('name')).trim(),
            description: String(values.get('description')).trim(),
            category_id: String(values.get('category_id') || '') || null,
            image_path: values.get('remove_photo') === 'on' ? null : (product?.image_path ?? null),
            active: values.get('active') === 'on',
          };
          void run(
            async () => {
              const file = values.get('photo');
              let uploaded: string | null = null;
              try {
                if (file instanceof File && file.size) uploaded = await uploadProductImage(file);
                await configureBusiness('product', {
                  ...payload,
                  image_path: uploaded ?? payload.image_path,
                });
              } catch (cause) {
                if (uploaded) await removeUnusedProductImage(uploaded);
                throw cause;
              }
            },
            product ? 'Product updated.' : 'Product created.',
          ).then((saved) => {
            if (saved) {
              if (!product) form.reset();
              const input = form.elements.namedItem('photo') as HTMLInputElement | null;
              if (input) input.value = '';
              setPhotoRevision((value) => value + 1);
            }
          });
        }}
      >
        <h4>{product ? 'Product details' : 'Add a product'}</h4>
        <label className="field compact-field">
          <span>Product name</span>
          <input name="name" defaultValue={product?.name} maxLength={100} required />
        </label>
        <label className="field compact-field">
          <span>Description</span>
          <textarea
            name="description"
            defaultValue={product?.description}
            maxLength={2000}
            rows={2}
          />
        </label>
        <label className="field compact-field">
          <span>Category</span>
          <select name="category_id" defaultValue={product?.category_id ?? ''}>
            <option value="">No category</option>
            {data.categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </label>
        <ProductPhotoField
          key={`${product?.id ?? 'new'}:${photoRevision}`}
          path={product?.image_path ?? null}
        />
        <label className="check-field">
          <input name="active" type="checkbox" defaultChecked={product?.active ?? true} />
          <span>Available in the shop</span>
        </label>
        <Button type="submit" disabled={busy}>
          {product ? 'Save product' : 'Create product'}
        </Button>
      </form>
      <VariantManager data={data} product={product} run={run} busy={busy} />
    </Card>
  );
}

function VariantManager({
  data,
  product,
  run,
  busy,
}: {
  data: Workspace;
  product: Product | undefined;
  run: NoticeRunner;
  busy: boolean;
}) {
  const variants = data.variants.filter((variant) => !product || variant.product_id === product.id);
  const [variantId, setVariantId] = useState('');
  const [formError, setFormError] = useState('');
  const variant = variants.find((item) => item.id === variantId);
  const targetProduct = product ?? data.products.find((item) => item.id === variant?.product_id);
  return (
    <form
      key={`${targetProduct?.id ?? 'none'}:${variant?.id ?? 'new'}`}
      className="inline-form variant-form"
      onSubmit={async (event) => {
        event.preventDefault();
        setFormError('');
        const form = event.currentTarget;
        try {
          const values = new FormData(form);
          const mode = String(values.get('pricing_mode'));
          const unit = String(values.get('unit_code'));
          if ((mode === 'actual_weight') !== (unit === 'gram')) {
            throw new Error('Actual-weight variants use grams; fixed packs use count units.');
          }
          const price = String(values.get('price') ?? '');
          const payload = {
            ...(variant ? { id: variant.id } : {}),
            product_id: targetProduct?.id ?? String(values.get('product_id')),
            sku: String(values.get('sku')).trim(),
            name: String(values.get('name')).trim(),
            unit_code: unit,
            pricing_mode: mode,
            price_paise: price ? rupeesToPaise(price) : null,
            pricing_quantity: mode === 'actual_weight' ? Number(values.get('pricing_quantity')) : 1,
            pack_weight_grams: String(values.get('pack_weight_grams') || '')
              ? Number(values.get('pack_weight_grams'))
              : null,
            min_quantity: Number(values.get('min_quantity')),
            quantity_step: Number(values.get('quantity_step')),
            active: values.get('variant_active') === 'on',
          };
          const saved = await run(
            () => configureBusiness('variant', payload),
            variant ? 'Variant updated.' : 'Variant created.',
          );
          if (saved && !variant) {
            setVariantId('');
            form.reset();
          }
        } catch (error) {
          setFormError(messageOf(error));
        }
      }}
    >
      <h4>{variant ? 'Edit a variant' : 'Add a product variant'}</h4>
      {formError && (
        <p className="notice notice-error" role="alert">
          {formError}
        </p>
      )}
      {!product && (
        <label className="field compact-field">
          <span>Product</span>
          <select name="product_id" defaultValue={targetProduct?.id ?? ''} required>
            <option value="">Choose product</option>
            {data.products.map((item) => (
              <option value={item.id} key={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {variants.length > 0 && (
        <label className="field compact-field">
          <span>Variant</span>
          <select value={variant?.id ?? ''} onChange={(event) => setVariantId(event.target.value)}>
            <option value="">Create new variant</option>
            {variants.map((item) => (
              <option value={item.id} key={item.id}>
                {item.name} · {item.sku}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="form-grid form-grid-compact">
        <label className="field compact-field">
          <span>Variant name</span>
          <input name="name" defaultValue={variant?.name} maxLength={100} required />
        </label>
        <label className="field compact-field">
          <span>SKU</span>
          <input name="sku" defaultValue={variant?.sku} maxLength={100} required />
        </label>
        <label className="field compact-field">
          <span>Unit</span>
          <select name="unit_code" defaultValue={variant?.unit_code ?? 'pack'}>
            {data.units.map((unit) => (
              <option key={unit.code} value={unit.code}>
                {unit.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field compact-field">
          <span>Pricing mode</span>
          <select name="pricing_mode" defaultValue={variant?.pricing_mode ?? 'fixed_pack'}>
            <option value="fixed_pack">Fixed pack / count</option>
            <option value="actual_weight">Actual weight</option>
          </select>
        </label>
        <label className="field compact-field">
          <span>Base price (₹, optional)</span>
          <input
            name="price"
            inputMode="decimal"
            pattern="[0-9]{1,7}([.][0-9]{1,2})?"
            defaultValue={paiseToRupees(variant?.price_paise ?? null)}
          />
        </label>
        <label className="field compact-field">
          <span>Pricing basis (grams)</span>
          <input
            name="pricing_quantity"
            type="number"
            min="1"
            defaultValue={variant?.pricing_quantity ?? 1000}
          />
        </label>
        <label className="field compact-field">
          <span>Pack weight (grams)</span>
          <input
            name="pack_weight_grams"
            type="number"
            min="1"
            defaultValue={variant?.pack_weight_grams ?? ''}
          />
        </label>
        <label className="field compact-field">
          <span>Minimum order quantity</span>
          <input
            name="min_quantity"
            type="number"
            min="1"
            defaultValue={variant?.min_quantity ?? 1}
            required
          />
        </label>
        <label className="field compact-field">
          <span>Quantity step</span>
          <input
            name="quantity_step"
            type="number"
            min="1"
            defaultValue={variant?.quantity_step ?? 1}
            required
          />
        </label>
      </div>
      <label className="check-field">
        <input name="variant_active" type="checkbox" defaultChecked={variant?.active ?? true} />
        <span>Active variant</span>
      </label>
      <Button type="submit" disabled={busy || (!targetProduct && data.products.length === 0)}>
        {variant ? 'Save variant' : 'Create variant'}
      </Button>
      {variant && (
        <Button type="button" variant="outline" onClick={() => setVariantId('')}>
          Cancel edit
        </Button>
      )}
    </form>
  );
}

function RoundProductsManager({
  data,
  run,
  busy,
}: {
  data: Workspace;
  run: NoticeRunner;
  busy: boolean;
}) {
  const [roundId, setRoundId] = useState(
    data.rounds
      .filter((round) => round.active && round.delivery_date >= dateInKolkata(new Date()))
      .sort((a, b) => a.delivery_date.localeCompare(b.delivery_date))[0]?.id ??
      data.rounds[0]?.id ??
      '',
  );
  const [variantId, setVariantId] = useState('');
  const [mode, setMode] = useState<'preorder' | 'available_stock'>('preorder');
  const round = data.rounds.find((item) => item.id === roundId);
  const existing = data.roundProducts.find(
    (item) => item.round_id === roundId && item.variant_id === variantId,
  );
  return (
    <Card className="pricing-card">
      <div className="card-heading">
        <div>
          <h3>Delivery availability</h3>
          <p className="muted">
            Choose products for each delivery day. Enter actual prices at delivery.
          </p>
        </div>
      </div>
      <form
        key={`${roundId}:${variantId}:${existing?.id ?? 'new'}`}
        className="form-grid"
        onSubmit={(event) => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          const payload = {
            ...(existing ? { id: existing.id } : {}),
            round_id: roundId,
            variant_id: variantId,
            price_paise: 0,
            inventory_mode: mode,
            listed: values.get('listed') === 'on',
          };
          void run(
            () => configureBusiness('round_product', payload),
            existing ? 'Weekly listing updated.' : 'Weekly listing created.',
          );
        }}
      >
        <label className="field">
          <span>Sales session</span>
          <select
            value={roundId}
            onChange={(event) => {
              setRoundId(event.target.value);
              const nextListing = data.roundProducts.find(
                (item) => item.round_id === event.target.value && item.variant_id === variantId,
              );
              setMode(
                nextListing?.inventory_mode === 'available_stock' ? 'available_stock' : 'preorder',
              );
            }}
            required
          >
            <option value="">Choose session</option>
            {data.rounds.map((item) => (
              <option key={item.id} value={item.id}>
                {displayDate(item.delivery_date)}
                {item.active ? ' · Active' : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Product variant</span>
          <select
            value={variantId}
            onChange={(event) => {
              const nextId = event.target.value;
              setVariantId(nextId);
              const nextListing = data.roundProducts.find(
                (item) => item.round_id === roundId && item.variant_id === nextId,
              );
              setMode(
                nextListing?.inventory_mode === 'available_stock' ? 'available_stock' : 'preorder',
              );
            }}
            required
          >
            <option value="">Choose a variant</option>
            {data.variants
              .filter((item) => item.active)
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {data.products.find((product) => product.id === item.product_id)?.name} ·{' '}
                  {item.name}
                </option>
              ))}
          </select>
        </label>

        <label className="field">
          <span>Inventory mode</span>
          <select value={mode} onChange={(event) => setMode(event.target.value as typeof mode)}>
            <option value="preorder">Preorder · capacity follows purchasing</option>
            <option value="available_stock">Available stock · prevent overselling</option>
          </select>
        </label>
        <label className="check-field">
          <input name="listed" type="checkbox" defaultChecked={existing?.listed ?? true} />
          <span>List this variant in the shop</span>
        </label>
        <Button type="submit" disabled={busy || !round || !variantId}>
          Save availability
        </Button>
      </form>
      {round && (
        <div className="compact-list">
          {data.roundProducts
            .filter((item) => item.round_id === round.id)
            .map((item) => {
              const variant = data.variants.find((candidate) => candidate.id === item.variant_id);
              const product = data.products.find(
                (candidate) => candidate.id === variant?.product_id,
              );
              return (
                <div className="compact-row" key={item.id}>
                  <div>
                    <strong>
                      {product?.name} · {variant?.name}
                    </strong>
                    <small>
                      {money(item.price_paise)} ·{' '}
                      {item.inventory_mode === 'preorder' ? 'Preorder' : 'Available stock'} ·{' '}
                      {item.listed ? 'Listed' : 'Hidden'}
                    </small>
                  </div>
                </div>
              );
            })}
        </div>
      )}
    </Card>
  );
}

function WeeklySalesPage({
  data,
  run,
  busy,
}: {
  data: Workspace;
  run: NoticeRunner;
  busy: boolean;
}) {
  const [deliveryDate, setDeliveryDate] = useState(nextSaturday);
  const [opensAt, setOpensAt] = useState(() => inputDateTime(addDays(nextSaturday(), -5), '09:00'));
  const [cutoffAt, setCutoffAt] = useState(() =>
    inputDateTime(addDays(nextSaturday(), -1), '19:00'),
  );
  const [deliveryTime, setDeliveryTime] = useState('08:00');
  const [active, setActive] = useState(true);
  const [editing, setEditing] = useState('');
  const [formError, setFormError] = useState('');
  const round = data.rounds.find((item) => item.id === editing);

  function loadRound(id: string) {
    setEditing(id);
    const value = data.rounds.find((item) => item.id === id);
    if (!value) return;
    setDeliveryDate(value.delivery_date);
    const localInput = (iso: string) =>
      new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      })
        .format(new Date(iso))
        .replace(' ', 'T');
    setOpensAt(localInput(value.opens_at));
    setCutoffAt(localInput(value.cutoff_at));
    setDeliveryTime(localInput(value.delivery_starts_at).slice(11));
    setActive(value.active);
  }

  function clearForm() {
    const next = nextSaturday();
    setEditing('');
    setDeliveryDate(next);
    setOpensAt(inputDateTime(addDays(next, -5), '09:00'));
    setCutoffAt(inputDateTime(addDays(next, -1), '19:00'));
    setDeliveryTime('08:00');
    setActive(true);
    setFormError('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');
    try {
      const starts = kolkataDateTime(inputDateTime(deliveryDate, deliveryTime));
      const opens = kolkataDateTime(opensAt);
      const cutoff = kolkataDateTime(cutoffAt);
      const cancelCutoff = new Date(
        new Date(starts).getTime() - data.businessSettings.cancellation_minutes_before * 60_000,
      ).toISOString();
      if (
        new Date(`${deliveryDate}T00:00:00Z`).getUTCDay() !== 6 &&
        new Date(`${deliveryDate}T00:00:00Z`).getUTCDay() !== 0
      )
        throw new Error('Delivery days must be Saturday or Sunday.');
      if (!(new Date(opens) < new Date(cutoff) && new Date(cutoff) <= new Date(starts)))
        throw new Error('Ordering must open before cutoff, and cutoff must be before delivery.');
      const form = new FormData(event.currentTarget);
      const payload = {
        ...(round ? { id: round.id } : {}),
        delivery_date: deliveryDate,
        opens_at: opens,
        cutoff_at: cutoff,
        cancellation_cutoff_at: cancelCutoff,
        delivery_starts_at: starts,
        announcement: String(form.get('announcement') ?? '').trim(),
        active,
      };
      const saved = await run(
        () => configureBusiness('round', payload),
        round ? 'Sales session updated.' : 'Sales session created.',
      );
      if (saved) clearForm();
    } catch (error) {
      setFormError(messageOf(error));
    }
  }

  return (
    <div className="admin-page">
      <div className="admin-section-heading">
        <div>
          <p className="eyebrow">Plan the neighbourhood market</p>
          <h2>Weekly sales sessions</h2>
        </div>
      </div>
      <div className="admin-two-column">
        <Card>
          <h3>{editing ? 'Edit sales session' : 'Create a delivery day'}</h3>
          <p className="muted">
            Times are entered in India Standard Time. The cancellation cutoff follows your business
            setting.
          </p>
          <form className="inline-form" onSubmit={submit}>
            <label className="field">
              <span>Delivery date (Saturday or Sunday)</span>
              <input
                type="date"
                value={deliveryDate}
                onChange={(event) => setDeliveryDate(event.target.value)}
                required
              />
            </label>
            <label className="field">
              <span>Ordering opens (IST)</span>
              <input
                type="datetime-local"
                value={opensAt}
                onChange={(event) => setOpensAt(event.target.value)}
                required
              />
            </label>
            <label className="field">
              <span>Ordering cutoff (IST)</span>
              <input
                type="datetime-local"
                value={cutoffAt}
                onChange={(event) => setCutoffAt(event.target.value)}
                required
              />
            </label>
            <label className="field">
              <span>Delivery starts (IST)</span>
              <input
                type="time"
                value={deliveryTime}
                onChange={(event) => setDeliveryTime(event.target.value)}
                required
              />
            </label>
            <label className="field">
              <span>Announcement</span>
              <textarea
                name="announcement"
                defaultValue={round?.announcement}
                maxLength={500}
                rows={3}
              />
            </label>
            <label className="check-field">
              <input
                type="checkbox"
                checked={active}
                onChange={(event) => setActive(event.target.checked)}
              />
              <span>Make this the active storefront session</span>
            </label>
            <div className="form-actions">
              <Button type="submit" disabled={busy}>
                {editing ? 'Save session' : 'Create session'}
              </Button>
              {editing && (
                <Button type="button" variant="outline" onClick={clearForm}>
                  Cancel edit
                </Button>
              )}
            </div>
          </form>
          {formError && (
            <p className="notice notice-error" role="alert">
              {formError}
            </p>
          )}
        </Card>
        <Card>
          <div className="card-heading">
            <h3>Scheduled sessions</h3>
            <span>{data.rounds.length}</span>
          </div>
          <div className="compact-list">
            {data.rounds.map((item) => (
              <div className="round-list-row" key={item.id}>
                <div>
                  <strong>{displayDate(item.delivery_date)}</strong>
                  <small>
                    Orders close{' '}
                    {new Intl.DateTimeFormat('en-IN', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                      timeZone: 'Asia/Kolkata',
                    }).format(new Date(item.cutoff_at))}
                  </small>
                </div>
                <div>
                  <StatusPill value={item.active ? 'active' : 'inactive'} />
                  <Button type="button" variant="outline" onClick={() => loadRound(item.id)}>
                    Edit
                  </Button>
                </div>
              </div>
            ))}
            {!data.rounds.length && (
              <p className="muted">Create a session to begin accepting weekend orders.</p>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}

function InventoryPage({ data, run, busy }: { data: Workspace; run: NoticeRunner; busy: boolean }) {
  const variants = data.variants.filter((variant) => variant.active);
  const [variantId, setVariantId] = useState(variants[0]?.id ?? '');
  const [adjustmentKind, setAdjustmentKind] = useState<'adjustment' | 'wastage'>('adjustment');
  const [purchaseError, setPurchaseError] = useState('');
  const [adjustmentError, setAdjustmentError] = useState('');
  const shortages = useQuery({
    queryKey: ['inventory-shortages'],
    queryFn: async () => {
      if (!supabase) throw new Error('Supabase is not configured.');
      const { data: result, error } = await supabase.rpc('fc_shortages');
      if (error) throw error;
      return z
        .array(
          z.object({
            variant_id: z.uuid(),
            name: z.string(),
            unit: z.string(),
            on_hand: z.number().int(),
            reserved: z.number().int(),
            shortage: z.number().int(),
          }),
        )
        .parse(result);
    },
    enabled: !!supabase,
  });

  return (
    <div className="admin-page">
      <div className="admin-section-heading">
        <div>
          <p className="eyebrow">Stock ledger</p>
          <h2>Inventory</h2>
        </div>
      </div>
      <Card>
        <div className="card-heading">
          <h3>Current stock</h3>
          <span>Reservations are shared across orders</span>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>On hand</th>
                <th>Reserved</th>
                <th>Available</th>
                <th>Shortage</th>
              </tr>
            </thead>
            <tbody>
              {variants.map((variant) => {
                const balance = data.inventory.find((item) => item.variant_id === variant.id);
                const product = data.products.find((item) => item.id === variant.product_id);
                const onHand = balance?.on_hand ?? 0;
                const reserved = balance?.reserved ?? 0;
                return (
                  <tr key={variant.id}>
                    <td>
                      {product?.name}
                      <small>
                        {variant.name} · {variant.unit_code}
                      </small>
                    </td>
                    <td>{onHand}</td>
                    <td>{reserved}</td>
                    <td>{Math.max(onHand - reserved, 0)}</td>
                    <td>{Math.max(reserved - onHand, 0)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      <div className="admin-two-column">
        <Card>
          <h3>Receive a purchase</h3>
          <p className="muted">Each supplier reference can only be received once.</p>
          <form
            className="inline-form"
            onSubmit={(event) => {
              event.preventDefault();
              setPurchaseError('');
              const form = event.currentTarget;
              const values = new FormData(form);
              try {
                const quantity = Number(values.get('quantity'));
                const costPaise = rupeesToPaise(String(values.get('cost')));
                if (!Number.isInteger(quantity) || quantity <= 0)
                  throw new Error('Enter a positive whole quantity.');
                void run(
                  () =>
                    receivePurchase({
                      reference: String(values.get('reference')).trim(),
                      supplier: String(values.get('supplier')).trim(),
                      items: [{ variant_id: variantId, quantity, cost_paise: costPaise }],
                    }),
                  'Purchase received and stock updated.',
                ).then((saved) => {
                  if (saved) form.reset();
                });
              } catch (error) {
                setPurchaseError(messageOf(error));
              }
            }}
          >
            <label className="field">
              <span>Supplier</span>
              <input name="supplier" maxLength={150} required />
            </label>
            <label className="field">
              <span>Purchase reference</span>
              <input name="reference" maxLength={100} required />
            </label>
            <label className="field">
              <span>Product variant</span>
              <select
                value={variantId}
                onChange={(event) => setVariantId(event.target.value)}
                required
              >
                {variants.map((variant) => (
                  <option key={variant.id} value={variant.id}>
                    {data.products.find((product) => product.id === variant.product_id)?.name} ·{' '}
                    {variant.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Received quantity</span>
              <input name="quantity" type="number" min="1" step="1" required />
            </label>
            <label className="field">
              <span>Full line cost (₹)</span>
              <input
                name="cost"
                inputMode="decimal"
                pattern="[0-9]{1,8}([.][0-9]{1,2})?"
                required
              />
            </label>
            <Button type="submit" disabled={busy || !variantId}>
              Receive stock
            </Button>
          </form>
          {purchaseError && (
            <p className="notice notice-error" role="alert">
              {purchaseError}
            </p>
          )}
        </Card>
        <Card>
          <h3>Adjust stock</h3>
          <p className="muted">Every adjustment or wastage entry needs an audit reason.</p>
          <form
            className="inline-form"
            onSubmit={(event) => {
              event.preventDefault();
              setAdjustmentError('');
              const form = event.currentTarget;
              const values = new FormData(form);
              const entered = Number(values.get('quantity'));
              if (!Number.isInteger(entered) || entered <= 0)
                return setAdjustmentError('Enter a positive whole quantity.');
              const delta =
                adjustmentKind === 'wastage' ? -entered : Number(values.get('direction')) * entered;
              void run(
                () =>
                  adjustStock({
                    variantId,
                    delta,
                    kind: adjustmentKind,
                    reason: String(values.get('reason')).trim(),
                  }),
                'Stock adjustment saved.',
              ).then((saved) => {
                if (saved) form.reset();
              });
            }}
          >
            <label className="field">
              <span>Product variant</span>
              <select
                value={variantId}
                onChange={(event) => setVariantId(event.target.value)}
                required
              >
                {variants.map((variant) => (
                  <option key={variant.id} value={variant.id}>
                    {data.products.find((product) => product.id === variant.product_id)?.name} ·{' '}
                    {variant.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Entry type</span>
              <select
                value={adjustmentKind}
                onChange={(event) => setAdjustmentKind(event.target.value as typeof adjustmentKind)}
              >
                <option value="adjustment">Stock adjustment</option>
                <option value="wastage">Wastage</option>
              </select>
            </label>
            {adjustmentKind === 'adjustment' && (
              <label className="field">
                <span>Adjustment direction</span>
                <select name="direction">
                  <option value="1">Add stock</option>
                  <option value="-1">Remove stock</option>
                </select>
              </label>
            )}
            <label className="field">
              <span>Quantity</span>
              <input name="quantity" type="number" min="1" step="1" required />
            </label>
            <label className="field">
              <span>Reason</span>
              <textarea name="reason" maxLength={500} rows={2} required />
            </label>
            <Button type="submit" disabled={busy || !variantId}>
              Save stock change
            </Button>
          </form>
          {adjustmentError && (
            <p className="notice notice-error" role="alert">
              {adjustmentError}
            </p>
          )}
        </Card>
      </div>
      <Card>
        <div className="card-heading">
          <h3>Preorder shortages</h3>
          <span>Receive stock before packing</span>
        </div>
        {shortages.isError && (
          <p className="notice notice-error" role="alert">
            {messageOf(shortages.error)}
          </p>
        )}
        {shortages.data?.length ? (
          <div className="compact-list">
            {shortages.data.map((item) => (
              <div className="compact-row" key={item.variant_id}>
                <div>
                  <strong>{item.name}</strong>
                  <small>
                    {item.on_hand} on hand · {item.reserved} reserved
                  </small>
                </div>
                <StatusPill value={`${item.shortage} ${item.unit} short`} />
              </div>
            ))}
          </div>
        ) : (
          <p className="muted">No preorder shortages to resolve.</p>
        )}
      </Card>
    </div>
  );
}

function ReportsPage({ data, run, busy }: { data: Workspace; run: NoticeRunner; busy: boolean }) {
  const today = dateInKolkata(new Date());
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [expenseError, setExpenseError] = useState('');
  const report = useMemo(() => {
    const invoicesByOrder = new Map(data.invoices.map((invoice) => [invoice.order_id, invoice]));
    const orders = data.orders.filter((order) => {
      const date = dateInKolkata(new Date(order.created_at));
      return date >= from && date <= to;
    });
    const invoices = orders.flatMap((order) => {
      const invoice = invoicesByOrder.get(order.id);
      return invoice ? [{ order, invoice }] : [];
    });
    const paid = invoices.reduce(
      (sum, { invoice }) =>
        sum +
        data.payments
          .filter((payment) => payment.invoice_id === invoice.id)
          .reduce((paymentSum, payment) => paymentSum + payment.amount_paise, 0),
      0,
    );
    const sales = invoices.reduce((sum, { invoice }) => sum + invoice.total_paise, 0);
    const expenses = data.expenses
      .filter((expense) => expense.spent_on >= from && expense.spent_on <= to)
      .reduce((sum, expense) => sum + expense.amount_paise, 0);
    const daily = new Map<string, number>();
    for (const { order, invoice } of invoices) {
      const day = dateInKolkata(new Date(order.created_at));
      daily.set(day, (daily.get(day) ?? 0) + invoice.total_paise);
    }
    return {
      orders,
      invoices,
      sales,
      paid,
      expenses,
      daily: [...daily.entries()].sort(([a], [b]) => a.localeCompare(b)),
    };
  }, [data, from, to]);
  const maxDaily = Math.max(1, ...report.daily.map(([, total]) => total));

  return (
    <div className="admin-page">
      <div className="admin-section-heading">
        <div>
          <p className="eyebrow">A clear view of your business</p>
          <h2>Sales & reports</h2>
        </div>
        <div className="date-range">
          <label>
            <span>From</span>
            <input
              type="date"
              value={from}
              max={to}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
          <label>
            <span>To</span>
            <input
              type="date"
              value={to}
              min={from}
              onChange={(event) => setTo(event.target.value)}
            />
          </label>
        </div>
      </div>
      <div className="metric-grid">
        <Metric
          label="Invoiced sales"
          value={money(report.sales)}
          detail={`${report.invoices.length} final invoices`}
        />
        <Metric
          label="Payments collected"
          value={money(report.paid)}
          detail="Manual UPI and cash receipts"
        />
        <Metric
          label="Balance due"
          value={money(report.sales - report.paid)}
          detail="Unpaid invoice balance"
        />
        <Metric
          label="Business expenses"
          value={money(report.expenses)}
          detail="Recorded costs in this period"
        />
      </div>
      <Card>
        <div className="card-heading">
          <h3>Sales by day</h3>
          <span>Final invoiced amounts</span>
        </div>
        {report.daily.length ? (
          <div className="daily-report">
            {report.daily.map(([day, amount]) => (
              <div className="daily-row" key={day}>
                <span>{displayDate(day)}</span>
                <progress
                  className="sales-progress"
                  value={amount}
                  max={maxDaily}
                  aria-label={`Sales ${money(amount)} on ${displayDate(day)}`}
                />
                <strong>{money(amount)}</strong>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted">No invoices in this date range.</p>
        )}
      </Card>
      <Card>
        <div className="card-heading">
          <h3>Expenses</h3>
          <span>
            {data.expenses.filter((item) => item.spent_on >= from && item.spent_on <= to).length}{' '}
            entries
          </span>
        </div>
        <form
          className="expense-form"
          onSubmit={(event) => {
            event.preventDefault();
            setExpenseError('');
            const form = event.currentTarget;
            const values = new FormData(form);
            try {
              const amount = rupeesToPaise(String(values.get('amount')));
              if (amount <= 0) throw new Error('Expense amount must be greater than zero.');
              void run(
                () =>
                  recordExpense({
                    category: String(values.get('category')).trim(),
                    description: String(values.get('description')).trim(),
                    amountPaise: amount,
                    date: String(values.get('date')),
                  }),
                'Expense recorded.',
              ).then((saved) => {
                if (saved) form.reset();
              });
            } catch (error) {
              setExpenseError(messageOf(error));
            }
          }}
        >
          <label className="field compact-field">
            <span>Category</span>
            <input name="category" maxLength={80} required />
          </label>
          <label className="field compact-field">
            <span>Description</span>
            <input name="description" maxLength={500} required />
          </label>
          <label className="field compact-field">
            <span>Amount (₹)</span>
            <input
              name="amount"
              inputMode="decimal"
              pattern="[0-9]{1,8}([.][0-9]{1,2})?"
              required
            />
          </label>
          <label className="field compact-field">
            <span>Date</span>
            <input name="date" type="date" defaultValue={today} required />
          </label>
          <Button type="submit" disabled={busy}>
            Add expense
          </Button>
        </form>
        {expenseError && (
          <p className="notice notice-error" role="alert">
            {expenseError}
          </p>
        )}
        <div className="compact-list">
          {data.expenses
            .filter((item) => item.spent_on >= from && item.spent_on <= to)
            .slice(0, 10)
            .map((expense) => (
              <div className="compact-row" key={expense.id}>
                <div>
                  <strong>{expense.category}</strong>
                  <small>
                    {expense.description} · {displayDate(expense.spent_on)}
                  </small>
                </div>
                <strong>{money(expense.amount_paise)}</strong>
              </div>
            ))}
        </div>
      </Card>
    </div>
  );
}

function SettingsPage({ data, run, busy }: { data: Workspace; run: NoticeRunner; busy: boolean }) {
  const [formError, setFormError] = useState('');
  return (
    <div className="admin-page">
      <div className="admin-section-heading">
        <div>
          <p className="eyebrow">Your operating preferences</p>
          <h2>Business settings</h2>
        </div>
      </div>
      <div className="admin-two-column">
        <Card>
          <h3>Order cancellation</h3>
          <p className="muted">
            This default applies to new weekly sessions. Existing session cutoffs stay unchanged.
          </p>
          <form
            className="inline-form"
            onSubmit={(event) => {
              event.preventDefault();
              setFormError('');
              const values = new FormData(event.currentTarget);
              const minutes = Number(values.get('cancellation_minutes_before'));
              if (!Number.isInteger(minutes) || minutes < 0) {
                setFormError('Enter a whole number of zero or more minutes.');
                return;
              }
              void run(
                () => configureBusiness('settings', { cancellation_minutes_before: minutes }),
                'Business settings saved.',
              );
            }}
          >
            <label className="field">
              <span>Cancellation cutoff before delivery (minutes)</span>
              <input
                name="cancellation_minutes_before"
                type="number"
                min="0"
                step="1"
                defaultValue={data.businessSettings.cancellation_minutes_before}
                required
              />
            </label>
            <Button type="submit" disabled={busy}>
              Save settings
            </Button>
          </form>
          {formError && (
            <p className="notice notice-error" role="alert">
              {formError}
            </p>
          )}
        </Card>
        <Card>
          <h3>Service rules</h3>
          <dl className="settings-list">
            <div>
              <dt>Service area</dt>
              <dd>{data.businessSettings.service_area}</dd>
            </div>
            <div>
              <dt>Timezone</dt>
              <dd>{data.businessSettings.timezone}</dd>
            </div>
            <div>
              <dt>Currency</dt>
              <dd>{data.businessSettings.currency}</dd>
            </div>
            <div>
              <dt>Delivery fee</dt>
              <dd>{money(data.businessSettings.delivery_fee_paise)}</dd>
            </div>
            <div>
              <dt>Public sign-up</dt>
              <dd>Disabled · owner-created accounts only</dd>
            </div>
          </dl>
          <p className="small-note">
            Service area, currency and delivery fee are fixed by the approved FreshClub business
            rules.
          </p>
        </Card>
      </div>
    </div>
  );
}

function AdminWorkspace({ session, role }: { session: Session; role: 'owner' | 'staff' }) {
  const workspace = useQuery({ queryKey: ['admin-workspace'], queryFn: getAdminWorkspace });
  const [tab, setTab] = useState<TabId>('overview');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const queryClientForAdmin = useQueryClient();
  const visibleNavigation = navigation.filter(
    (item) => !('owner' in item && item.owner) || role === 'owner',
  );

  async function run(action: () => Promise<unknown>, successMessage: string): Promise<boolean> {
    setNotice('');
    setError('');
    setBusy(true);
    try {
      await action();
      await queryClientForAdmin.invalidateQueries({ queryKey: ['admin-workspace'] });
      await queryClientForAdmin.invalidateQueries({ queryKey: ['admin-order'] });
      await queryClientForAdmin.invalidateQueries({ queryKey: ['catalogue'] });
      await queryClientForAdmin.invalidateQueries({ queryKey: ['inventory-shortages'] });
      setNotice(successMessage);
      return true;
    } catch (cause) {
      console.error('FreshClub admin action failed.', cause);
      setError(messageOf(cause));
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="admin-shell">
      <AdminHeader
        role={role}
        email={session.user.email ?? 'Team member'}
        signOut={() => void supabase?.auth.signOut()}
      />
      <div className="admin-navigation" aria-label="Staff workspace sections">
        {visibleNavigation.map((item) => (
          <button
            type="button"
            className={tab === item.id ? 'admin-tab active' : 'admin-tab'}
            key={item.id}
            onClick={() => setTab(item.id)}
          >
            <span aria-hidden="true">{item.symbol}</span>
            {item.label}
          </button>
        ))}
      </div>
      {notice && (
        <p className="notice notice-success" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
      {workspace.isPending && (
        <div className="loading-state">
          <span className="spinner" /> Loading your workspace…
        </div>
      )}
      {workspace.isError && (
        <div className="notice notice-error" role="alert">
          Could not load the staff workspace: {messageOf(workspace.error)}{' '}
          <button type="button" className="text-button" onClick={() => void workspace.refetch()}>
            Retry
          </button>
        </div>
      )}
      {workspace.data && (
        <>
          {tab === 'overview' && <Overview data={workspace.data} />}
          {tab === 'orders' && <OrdersPage data={workspace.data} run={run} busy={busy} />}
          {tab === 'catalogue' && role === 'owner' && (
            <CataloguePage data={workspace.data} run={run} busy={busy} />
          )}
          {tab === 'rounds' && role === 'owner' && (
            <WeeklySalesPage data={workspace.data} run={run} busy={busy} />
          )}
          {tab === 'inventory' && <InventoryPage data={workspace.data} run={run} busy={busy} />}
          {tab === 'reports' && <ReportsPage data={workspace.data} run={run} busy={busy} />}
          {tab === 'settings' && role === 'owner' && (
            <SettingsPage data={workspace.data} run={run} busy={busy} />
          )}
        </>
      )}
    </section>
  );
}

export function Login() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (!supabase) {
      setError('Staff sign-in is unavailable because Supabase is not configured.');
      return;
    }
    const values = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: String(values.get('email')).trim(),
        password: String(values.get('password')),
      });
      if (signInError) throw signInError;
      await queryClient.invalidateQueries();
      navigate('/admin', { replace: true });
    } catch (cause) {
      setError('Sign-in failed. Check your email and password, then try again.');
      console.error('FreshClub staff sign-in failed.', cause);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="login-page">
      <div className="login-art" aria-hidden="true">
        <span>✳</span>
        <p>
          FreshClub
          <br />
          team
        </p>
      </div>
      <form className="form-card login-form" onSubmit={(event) => void submit(event)}>
        <p className="eyebrow">Staff workspace</p>
        <h1>Welcome back.</h1>
        <p className="muted">Sign in to manage weekend orders and your market.</p>
        <label className="field">
          <span>Email</span>
          <input name="email" type="email" autoComplete="username" required />
        </label>
        <label className="field">
          <span>Password</span>
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        {error && (
          <p className="notice notice-error" role="alert">
            {error}
          </p>
        )}
        <Button className="button-full" type="submit" disabled={busy || !supabase}>
          {busy ? 'Signing in…' : 'Sign in securely'}
        </Button>
        <Link className="subtle-link" to="/">
          Return to the shop
        </Link>
      </form>
    </section>
  );
}

export function Admin() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const access = useQuery({
    queryKey: ['staff-access', session?.user.id],
    queryFn: async () => {
      if (!supabase) throw new Error('Supabase is not configured.');
      const { data, error } = await supabase.rpc('fc_staff_role');
      if (error) throw error;
      return data;
    },
    enabled: !!session,
    retry: false,
  });

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    void supabase.auth.getSession().then(({ data, error }) => {
      if (error) console.error('Unable to restore the FreshClub staff session.', error);
      if (active) setSession(data.session);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, value) => {
      setSession(value);
      queryClient.clear();
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  if (!supabase) return <p className="notice">Staff sign-in is not configured.</p>;
  if (session === undefined)
    return (
      <div className="loading-state">
        <span className="spinner" /> Checking your session…
      </div>
    );
  if (!session) return <Navigate to="/login" replace />;
  if (access.isPending)
    return (
      <div className="loading-state">
        <span className="spinner" /> Verifying staff access…
      </div>
    );
  if (access.isError)
    return (
      <p className="notice notice-error" role="alert">
        Could not verify staff access: {messageOf(access.error)}
      </p>
    );
  if (access.data !== 'owner' && access.data !== 'staff') {
    return (
      <div className="empty-panel content-page">
        <h1>This account has no staff access.</h1>
        <Button onClick={() => void supabase?.auth.signOut()}>Sign out</Button>
      </div>
    );
  }
  return <AdminWorkspace session={session} role={access.data} />;
}
