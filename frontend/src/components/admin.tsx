import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';
import type { Json, Tables } from '../types/database.generated';
import { money } from '../../../shared/catalogue';
import { getAdminWorkspace, getStaffOrder, setOrderStatus } from '../services/admin';
import { WeeklyCatalogue } from './weekly-catalogue';
import { Billing } from './billing';
import { guestReceiptSchema } from '../services/commerce';
import { queryClient } from '../lib/query-client';
import { supabase } from '../lib/supabase';
import { Button } from './ui/button';

type Workspace = Awaited<ReturnType<typeof getAdminWorkspace>>;
type NoticeRunner = (action: () => Promise<unknown>, message: string) => Promise<boolean>;
type Order = Tables<'fc_orders'>;

const navigation = [
  { id: 'orders', label: 'Orders', symbol: '▤' },
  { id: 'catalogue', label: 'Weekly catalogue', symbol: '✳', owner: true },
  { id: 'billing', label: 'Billing & sales', symbol: '₹' },
] as const;
type TabId = (typeof navigation)[number]['id'];

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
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

function StatusPill({ value }: { value: string }) {
  return (
    <span className={`status-pill status-${value}`}>
      {['received', 'confirmed', 'packed'].includes(value) ? 'pending' : value.replace('_', ' ')}
    </span>
  );
}

function OrdersPage({
  data,
  run,
  busy,
  onBill,
}: {
  data: Workspace;
  run: NoticeRunner;
  busy: boolean;
  onBill: (id: string) => void;
}) {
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
            {['pending', 'delivered', 'cancelled'].map((status) => (
              <option key={status}>{status}</option>
            ))}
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
            onBill={onBill}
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
  onBill,
  run,
  busy,
  close,
}: {
  order: Order;
  workspace: Workspace;
  onBill: (id: string) => void;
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
  const sale = workspace.sales.find((item) => item.order_id === order.id);
  const invoice = detail.data?.invoice;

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
          <h4>Requested items</h4>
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
                    ? 'Not weighed'
                    : `Sold ${item.fulfilled_quantity}`}
                </span>
              </li>
            ))}
          </ul>
          {['received', 'confirmed', 'packed'].includes(detail.data.status) &&
            !invoice &&
            !sale && (
              <Button className="button-full" onClick={() => onBill(order.id)}>
                Calculate & record sale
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
            <span>
              {sale
                ? sale.method === 'pending'
                  ? 'Payment pending'
                  : `Paid by ${sale.method.toUpperCase()}`
                : invoice
                  ? 'Previously billed'
                  : 'Not billed yet'}
            </span>
            <strong>
              {sale ? money(sale.total_paise) : invoice ? money(invoice.total_paise) : ''}
            </strong>
          </div>
        </>
      )}
    </Card>
  );
}

function AdminWorkspace({ session, role }: { session: Session; role: 'owner' | 'staff' }) {
  const workspace = useQuery({ queryKey: ['admin-workspace'], queryFn: getAdminWorkspace });
  const [tab, setTab] = useState<TabId>('orders');
  const [billingOrder, setBillingOrder] = useState('');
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
          {tab === 'orders' && (
            <OrdersPage
              data={workspace.data}
              run={run}
              busy={busy}
              onBill={(id) => {
                setBillingOrder(id);
                setTab('billing');
              }}
            />
          )}
          {tab === 'catalogue' && role === 'owner' && (
            <WeeklyCatalogue data={workspace.data} run={run} busy={busy} />
          )}
          {tab === 'billing' && (
            <Billing
              key={billingOrder}
              data={workspace.data}
              orderId={billingOrder}
              onNew={() => setBillingOrder('')}
              run={run}
              busy={busy}
            />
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
