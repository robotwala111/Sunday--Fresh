import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { money } from '../../../shared/catalogue';
import { Button } from './ui/button';
import {
  getSavedOrders,
  guestOperation,
  saveGuestOrder,
  type GuestOrderAccess,
  type GuestReceipt,
} from '../services/commerce';

type TrackingLocation = { access?: GuestOrderAccess } | null;

const steps = ['received', 'confirmed', 'packed', 'delivered'];
const labels: Record<string, string> = {
  received: 'Order received',
  confirmed: 'Confirmed',
  packed: 'Packed',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

function OrderStatus({ status }: { status: string }) {
  const active = steps.indexOf(status);
  return (
    <ol className="status-steps" aria-label={`Order status: ${labels[status] ?? status}`}>
      {status === 'cancelled' ? (
        <li className="status-cancelled">
          <span>×</span>
          <strong>Cancelled</strong>
        </li>
      ) : (
        steps.map((step, index) => (
          <li className={index <= active ? 'step-done' : ''} key={step}>
            <span>{index < active ? '✓' : index + 1}</span>
            <strong>{labels[step]}</strong>
          </li>
        ))
      )}
    </ol>
  );
}

export function TrackingPage() {
  const location = useLocation();
  const initialAccess = (location.state as TrackingLocation)?.access ?? getSavedOrders()[0] ?? null;
  const [access, setAccess] = useState<GuestOrderAccess | null>(initialAccess);
  const [orderId, setOrderId] = useState(initialAccess?.orderId ?? '');
  const [token, setToken] = useState(initialAccess?.token ?? '');
  const [formError, setFormError] = useState('');
  const [savedOrders, setSavedOrders] = useState(() => getSavedOrders());
  const queryClient = useQueryClient();
  const validAccess =
    !!access && /^[0-9a-f-]{36}$/i.test(access.orderId) && /^[0-9a-f]{64}$/.test(access.token);
  const orderQuery = useQuery({
    queryKey: ['guest-order', access?.orderId, access?.token],
    queryFn: () => guestOperation('track', access!.token, { order_id: access!.orderId }),
    enabled: validAccess,
    staleTime: 0,
    refetchInterval: 60_000,
    gcTime: 0,
  });
  const cancelOrder = useMutation({
    mutationFn: () => guestOperation('cancel', access!.token, { order_id: access!.orderId }),
    onSuccess(receipt) {
      queryClient.setQueryData(['guest-order', access?.orderId, access?.token], receipt);
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');
    if (!/^[0-9a-f-]{36}$/i.test(orderId) || !/^[0-9a-f]{64}$/.test(token)) {
      setFormError('Enter the order ID and tracking code from your confirmation.');
      return;
    }
    const nextAccess = { orderId, token };
    try {
      saveGuestOrder(nextAccess);
      setSavedOrders(getSavedOrders());
    } catch (error) {
      console.error('Unable to save guest tracking access.', error);
      setFormError('Could not save this order in the browser. You can still track it now.');
    }
    setAccess(nextAccess);
  }

  function chooseSaved(order: GuestOrderAccess) {
    setOrderId(order.orderId);
    setToken(order.token);
    setAccess(order);
    setFormError('');
  }

  const receipt = orderQuery.data as GuestReceipt | undefined;
  const canCancel = receipt && ['received', 'confirmed'].includes(receipt.status);

  return (
    <section className="content-page tracking-page">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Right where you left it</p>
          <h1>Track your order</h1>
        </div>
        <Link className="subtle-link" to="/">
          Back to the market
        </Link>
      </div>
      <div className="tracking-layout">
        <form className="form-card tracking-form" onSubmit={submit}>
          <h2>Find an order</h2>
          <p className="muted">
            Use the order ID and private tracking code from your confirmation.
          </p>
          <label className="field">
            <span>Order ID</span>
            <input
              value={orderId}
              onChange={(event) => setOrderId(event.target.value.trim())}
              autoComplete="off"
              required
            />
          </label>
          <label className="field">
            <span>Tracking code</span>
            <input
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value.trim())}
              autoComplete="off"
              required
            />
          </label>
          {formError && (
            <p className="notice notice-error" role="alert">
              {formError}
            </p>
          )}
          <Button className="button-full" type="submit">
            Track order
          </Button>
          {savedOrders.length > 0 && (
            <div className="saved-order-list">
              <p className="eyebrow">Saved on this device</p>
              {savedOrders.map((order) => (
                <button
                  type="button"
                  className="saved-order"
                  onClick={() => chooseSaved(order)}
                  key={order.orderId}
                >
                  {order.reference ?? order.orderId}
                  <span aria-hidden="true">→</span>
                </button>
              ))}
            </div>
          )}
        </form>

        <div className="tracking-result">
          {!access && (
            <div className="empty-panel">
              <span className="empty-icon" aria-hidden="true">
                📦
              </span>
              <h2>Your order updates will appear here.</h2>
            </div>
          )}
          {access && orderQuery.isPending && (
            <div className="loading-state">
              <span className="spinner" /> Looking up your order…
            </div>
          )}
          {orderQuery.isError && (
            <div className="notice notice-error" role="alert">
              We couldn’t find this order with those details. Check the ID and tracking code, then
              try again.
            </div>
          )}
          {receipt && (
            <article className="order-card">
              <div className="order-card-heading">
                <div>
                  <p className="eyebrow">Order {receipt.reference}</p>
                  <h2>{labels[receipt.status] ?? receipt.status}</h2>
                </div>
              </div>
              <OrderStatus status={receipt.status} />
              <div className="order-details">
                <p>
                  <span>Delivery</span>
                  <strong>
                    {receipt.delivery.fulfilment === 'pickup'
                      ? 'Stall pickup'
                      : receipt.delivery.address}
                  </strong>
                </p>
                <p>
                  <span>Delivery day</span>
                  <strong>
                    {new Intl.DateTimeFormat('en-IN', {
                      dateStyle: 'medium',
                      timeZone: 'Asia/Kolkata',
                    }).format(new Date(`${receipt.delivery.delivery_date}T00:00:00+05:30`))}
                  </strong>
                </p>
              </div>
              <h3>Items</h3>
              <ul className="order-item-list">
                {receipt.items.map((item) => (
                  <li key={item.id}>
                    <span>
                      {item.name} · {item.variant}
                      <small>
                        {item.requested_quantity}
                        {item.pricing_mode === 'actual_weight' ? ' g' : ` ${item.unit}`}
                      </small>
                    </span>
                    <strong>
                      {item.fulfilled_quantity === null
                        ? 'Requested'
                        : `Packed: ${item.fulfilled_quantity}`}
                    </strong>
                  </li>
                ))}
              </ul>
              {receipt.invoice && (
                <div className="payment-summary">
                  <span>Paid so far</span>
                  <strong>
                    {money(receipt.invoice.paid_paise)} of {money(receipt.invoice.total_paise)}
                  </strong>
                </div>
              )}
              {canCancel && (
                <div className="cancel-order-area">
                  <p className="small-note">Cancellation is subject to the round’s cutoff time.</p>
                  <Button
                    variant="outline"
                    disabled={cancelOrder.isPending}
                    onClick={() => {
                      if (
                        window.confirm(
                          'Cancel this order? This will release its stock reservation.',
                        )
                      ) {
                        cancelOrder.mutate();
                      }
                    }}
                  >
                    {cancelOrder.isPending ? 'Cancelling…' : 'Cancel order'}
                  </Button>
                </div>
              )}
              {cancelOrder.isError && (
                <p className="notice notice-error" role="alert">
                  {cancelOrder.error instanceof Error
                    ? cancelOrder.error.message
                    : 'This order could not be cancelled.'}
                </p>
              )}
            </article>
          )}
        </div>
      </div>
    </section>
  );
}
