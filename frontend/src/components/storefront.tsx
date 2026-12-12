import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { checkoutSchema } from '../../../shared/checkout';
import { Button } from './ui/button';
import { QuantityForm } from './quantity-form';
import { useCart } from './cart-context';
import {
  getCatalogue,
  guestOperation,
  newTrackingToken,
  saveGuestOrder,
  checkoutFingerprint,
  getPendingCheckout,
  savePendingCheckout,
  type CheckoutAttempt,
  type CatalogueProduct,
} from '../services/commerce';
import type { GuestReceipt, GuestOrderAccess } from '../services/commerce';
import { supabase } from '../lib/supabase';

function formatDeliveryDate(value: string) {
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(`${value}T00:00:00+05:30`));
}

function ProductCard({
  product,
  add,
  acceptingOrders,
}: {
  product: CatalogueProduct;
  add: (value: CatalogueProduct, quantity?: number) => boolean;
  acceptingOrders: boolean;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  const image = product.image_path
    ? supabase?.storage.from('freshclub-products').getPublicUrl(product.image_path).data.publicUrl
    : undefined;
  const unitLabel =
    product.pricing_mode === 'actual_weight' ? 'Choose grams or kilograms' : product.unit;

  return (
    <article className="product-card">
      <div className="product-image">
        {image && !imageFailed ? (
          <img src={image} alt={product.name} loading="lazy" onError={() => setImageFailed(true)} />
        ) : (
          <span aria-hidden="true">🥬</span>
        )}
        {product.inventory_mode === 'preorder' && <span className="product-tag">Preorder</span>}
      </div>
      <div className="product-copy">
        <div>
          <h3>{product.name}</h3>
          <p className="muted">{product.variant}</p>
        </div>
        {product.description && <p className="product-description">{product.description}</p>}
        <div className="product-card-bottom">
          <p className="muted">{unitLabel}</p>
          {product.available && acceptingOrders ? (
            <QuantityForm
              product={product}
              onSave={(quantity) => add(product, quantity)}
              action="Add"
            />
          ) : (
            <span className="sold-out">{acceptingOrders ? 'Unavailable' : 'Ordering closed'}</span>
          )}
        </div>
      </div>
    </article>
  );
}

export function Storefront() {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [roundId, setRoundId] = useState('');
  const catalogue = useQuery({
    queryKey: ['catalogue'],
    queryFn: getCatalogue,
    enabled: !!supabase,
  });
  const cart = useCart();
  const round =
    catalogue.data?.rounds.find((item) => item.id === roundId) ?? catalogue.data?.rounds[0];
  const products = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return (catalogue.data?.products ?? []).filter((product) => {
      const inCategory = category === 'all' || product.category_id === category;
      const matchesQuery =
        !query ||
        `${product.name} ${product.variant} ${product.description}`
          .toLocaleLowerCase()
          .includes(query);
      return inCategory && matchesQuery && product.round_id === round?.id;
    });
  }, [catalogue.data, category, search, round?.id]);

  return (
    <div className="storefront">
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">Good food, closer to home</p>
          <h1>Fresh groceries for your weekend.</h1>
          <p>
            Seasonal produce and everyday favourites, picked for your neighbourhood and delivered
            with care.
          </p>
          <a className="button-link" href="#this-week">
            Shop this week <span aria-hidden="true">↓</span>
          </a>
        </div>
        <div className="hero-art" aria-hidden="true">
          <span className="hero-leaf leaf-one">🥬</span>
          <span className="hero-leaf leaf-two">🍋</span>
          <span className="hero-leaf leaf-three">🥕</span>
          <span className="hero-note">
            Fresh
            <br />
            every weekend
          </span>
        </div>
      </section>

      <section id="this-week" className="shop-section">
        <div className="section-heading">
          <div>
            <p className="eyebrow">The neighbourhood market</p>
            <h2>This weekend’s selection</h2>
          </div>
          {round && <p className="delivery-date">{formatDeliveryDate(round.delivery_date)}</p>}
        </div>

        {catalogue.isError && (
          <div className="notice notice-error" role="alert">
            We couldn’t load the catalogue. Check your connection and{' '}
            <button className="text-button" onClick={() => void catalogue.refetch()}>
              try again
            </button>
            .
          </div>
        )}
        {!supabase && (
          <div className="notice" role="status">
            Store configuration is unavailable. Please try again later.
          </div>
        )}
        {catalogue.isPending && supabase && (
          <div className="loading-state" role="status">
            <span className="spinner" /> Finding this week’s fresh picks…
          </div>
        )}
        {catalogue.data && !round && (
          <div className="empty-panel">
            <span className="empty-icon" aria-hidden="true">
              🌱
            </span>
            <h3>A new weekend selection is on its way.</h3>
            <p>Check back soon for the next neighbourhood market.</p>
          </div>
        )}
        {round && (
          <>
            <div className="round-announcement">
              <span aria-hidden="true">✦</span>
              <p>{round.announcement || 'Order now for weekend delivery.'}</p>
              {round.accepting_orders ? (
                <span className="open-label">Orders open</span>
              ) : (
                <span className="closed-label">Ordering closed</span>
              )}
            </div>
            <label className="field delivery-day-field">
              <span>Preferred delivery day</span>
              <select value={round?.id ?? ''} onChange={(event) => setRoundId(event.target.value)}>
                {catalogue.data?.rounds.map((item) => (
                  <option key={item.id} value={item.id}>
                    {formatDeliveryDate(item.delivery_date)}
                    {item.accepting_orders ? '' : ' — closed'}
                  </option>
                ))}
              </select>
            </label>
            <div className="shop-toolbar">
              <label className="search-field">
                <span className="sr-only">Search products</span>
                <span aria-hidden="true">⌕</span>
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search fresh picks"
                />
              </label>
              <div className="category-list" aria-label="Product categories">
                <button
                  className={`category-chip ${category === 'all' ? 'selected' : ''}`}
                  aria-pressed={category === 'all'}
                  onClick={() => setCategory('all')}
                >
                  All products
                </button>
                {catalogue.data?.categories.map((item) => (
                  <button
                    className={`category-chip ${category === item.id ? 'selected' : ''}`}
                    key={item.id}
                    aria-pressed={category === item.id}
                    onClick={() => setCategory(item.id)}
                  >
                    {item.name}
                  </button>
                ))}
              </div>
            </div>
            {products.length ? (
              <div className="product-grid">
                {products.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    add={cart.add}
                    acceptingOrders={round?.accepting_orders ?? false}
                  />
                ))}
              </div>
            ) : (
              <div className="empty-panel">
                <h3>No matching products</h3>
                <p>Try a different search or category.</p>
              </div>
            )}
          </>
        )}
      </section>

      <section className="service-strip" aria-label="Service details">
        <div>
          <span>01</span>
          <strong>Picked for your weekend</strong>
        </div>
        <div>
          <span>02</span>
          <strong>Free doorstep delivery</strong>
        </div>
        <div>
          <span>03</span>
          <strong>Secure, simple checkout</strong>
        </div>
      </section>
      {cart.count > 0 && (
        <Link className="mobile-cart-bar" to="/cart">
          <span>
            {cart.count} {cart.count === 1 ? 'item' : 'items'} in your bag
          </span>
          <strong>View basket</strong>
        </Link>
      )}
    </div>
  );
}

export function CartPage() {
  const cart = useCart();
  return (
    <section className="content-page">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Your selection</p>
          <h1>Your basket</h1>
        </div>
        <Link className="subtle-link" to="/">
          Continue shopping
        </Link>
      </div>
      {!cart.items.length ? (
        <div className="empty-panel">
          <span className="empty-icon" aria-hidden="true">
            🧺
          </span>
          <h2>Your basket is ready for something fresh.</h2>
          <Link className="button-link" to="/">
            Browse the market
          </Link>
        </div>
      ) : (
        <div className="cart-layout">
          <div className="cart-lines">
            {cart.items.map((line) => (
              <article className="cart-line" key={line.product.id}>
                <div className="cart-produce-mark" aria-hidden="true">
                  🥬
                </div>
                <div className="cart-line-main">
                  <h2>{line.product.name}</h2>
                  <p className="muted">
                    {line.product.variant} · {line.product.unit}
                  </p>
                </div>
                <QuantityForm
                  key={`${line.product.id}:${line.quantity}`}
                  product={line.product}
                  quantity={line.quantity}
                  onSave={(quantity) => cart.change(line.product.id, quantity)}
                  action="Update"
                />
                <button className="remove-button" onClick={() => cart.remove(line.product.id)}>
                  Remove
                </button>
              </article>
            ))}
          </div>
          <aside className="summary-card">
            <h2>Order summary</h2>
            <p>Delivery: {formatDeliveryDate(cart.items[0].product.delivery_date)}</p>
            <div className="summary-row">
              <span>Delivery</span>
              <strong>Free</strong>
            </div>
            <p className="small-note">
              Your final bill is calculated from actual prices and delivered quantities. Pay by cash
              or UPI at delivery.
            </p>
            <Link className="button-link button-full" to="/checkout">
              Continue to checkout
            </Link>
          </aside>
        </div>
      )}
    </section>
  );
}

type PaymentPreference = 'upi' | 'cash';

export function CheckoutPage() {
  const cart = useCart();
  const navigate = useNavigate();
  const attempt = useRef<CheckoutAttempt | null>(null);
  const [preference, setPreference] = useState<PaymentPreference>('upi');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const data = new FormData(event.currentTarget);
      const catalogueRound = await getCatalogueForCheckout(cart.items[0].product.round_id);
      if (!catalogueRound)
        throw new Error('This delivery day’s order window is no longer available.');
      const paymentNote = `Payment preference: ${preference === 'upi' ? 'UPI' : 'Cash'}`;
      const basePayload = {
        round_id: catalogueRound,
        customer: data.get('customer'),
        phone: data.get('phone'),
        service_area: 'SJR Parkway Homes',
        fulfilment: 'delivery',
        address: data.get('address'),
        notes: [paymentNote, String(data.get('notes') ?? '').trim()].filter(Boolean).join('\n'),
        items: cart.items.map(({ product, quantity }) => ({
          round_product_id: product.id,
          quantity,
        })),
      };
      const validated = checkoutSchema.safeParse({
        ...basePayload,
        idempotency_key: crypto.randomUUID(),
      });
      if (!validated.success) {
        setError(validated.error.issues[0]?.message ?? 'Check your details and try again.');
        return;
      }
      const requestBase = validated.data;
      const fingerprint = await checkoutFingerprint(requestBase);
      if (!attempt.current || attempt.current.fingerprint !== fingerprint) {
        attempt.current = getPendingCheckout(fingerprint) ?? {
          fingerprint,
          token: newTrackingToken(),
          key: crypto.randomUUID(),
        };
      }
      savePendingCheckout(attempt.current);
      const request = { ...requestBase, idempotency_key: attempt.current.key };
      const receipt = await guestOperation('checkout', attempt.current.token, request);
      const access = {
        orderId: receipt.id,
        token: attempt.current.token,
        reference: receipt.reference,
      };
      try {
        saveGuestOrder(access);
      } catch {
        // Confirmation still provides tracking details if browser storage fails.
      }
      cart.clear();
      navigate('/order-confirmation', { state: { receipt, access, preference } });
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Order could not be submitted. Please retry.',
      );
    } finally {
      setBusy(false);
    }
  }

  if (!cart.items.length) {
    return (
      <div className="empty-panel content-page">
        <h1>Your basket is empty.</h1>
        <Link className="button-link" to="/">
          Browse the market
        </Link>
      </div>
    );
  }

  return (
    <section className="content-page">
      <Link className="subtle-link back-link" to="/cart">
        ← Back to basket
      </Link>
      <div className="checkout-layout">
        <form className="form-card checkout-form" onSubmit={(event) => void submit(event)}>
          <p className="eyebrow">Almost there</p>
          <h1>Delivery details</h1>
          <div className="form-grid">
            <label className="field">
              <span>Your name</span>
              <input name="customer" autoComplete="name" maxLength={80} required />
            </label>
            <label className="field">
              <span>Mobile number</span>
              <input
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                pattern="\+?[0-9]{10,15}"
                required
              />
              <small>We’ll only use this for your order.</small>
            </label>
            <label className="field">
              <span>Flat number / block</span>
              <input
                name="address"
                autoComplete="address-line1"
                maxLength={250}
                placeholder="e.g. B-1203"
                required
              />
              <small>SJR Parkway Homes · doorstep delivery</small>
            </label>
            <p className="notice">
              Delivery: {formatDeliveryDate(cart.items[0].product.delivery_date)}.{' '}
              <Link to="/">Change delivery day</Link>
            </p>
            <fieldset className="field-set">
              <legend>Payment preference</legend>
              <p className="small-note">
                No charge is taken online. Your final amount is confirmed after packing.
              </p>
              <div className="payment-choices">
                <label className={`choice-card ${preference === 'upi' ? 'choice-selected' : ''}`}>
                  <input
                    type="radio"
                    name="payment"
                    checked={preference === 'upi'}
                    onChange={() => setPreference('upi')}
                  />
                  <span>
                    <strong>UPI</strong>
                    <small>Pay after your packed invoice is ready</small>
                  </span>
                </label>
                <label className={`choice-card ${preference === 'cash' ? 'choice-selected' : ''}`}>
                  <input
                    type="radio"
                    name="payment"
                    checked={preference === 'cash'}
                    onChange={() => setPreference('cash')}
                  />
                  <span>
                    <strong>Cash</strong>
                    <small>Pay when your order arrives</small>
                  </span>
                </label>
              </div>
            </fieldset>
            <label className="field">
              <span>
                Order note <small>(optional)</small>
              </span>
              <textarea
                name="notes"
                maxLength={430}
                rows={2}
                placeholder="Anything we should know?"
              />
            </label>
          </div>
          {error && (
            <p className="notice notice-error" role="alert">
              {error}
            </p>
          )}
          <Button className="button-full" type="submit" disabled={busy || !supabase}>
            {busy ? 'Placing your order…' : 'Place order'}
          </Button>
          <p className="small-note centered">
            Prices are confirmed by the team when your order is packed.
          </p>
        </form>
        <aside className="summary-card checkout-summary">
          <h2>Your basket</h2>
          {cart.items.map((line) => (
            <div className="summary-row" key={line.product.id}>
              <span>
                {line.product.name} × {line.quantity}
                {line.product.pricing_mode === 'actual_weight' ? ' g' : ''}
              </span>
            </div>
          ))}
          <div className="summary-row">
            <span>Delivery</span>
            <strong>Free</strong>
          </div>
        </aside>
      </div>
    </section>
  );
}

async function getCatalogueForCheckout(roundId: string) {
  const catalogue = await getCatalogue();
  const round = catalogue.rounds.find((item) => item.id === roundId);
  if (!round?.accepting_orders) return null;
  return round.id;
}

type ConfirmationState = {
  receipt: GuestReceipt;
  access: GuestOrderAccess;
  preference: PaymentPreference;
};

export function ConfirmationPage() {
  const location = useLocation();
  const state = location.state as ConfirmationState | null;
  if (!state?.receipt || !state.access) {
    return (
      <div className="empty-panel content-page">
        <h1>Order details aren’t available in this tab.</h1>
        <p>Please keep your order reference after checkout.</p>
        <Link className="button-link" to="/">
          Back to the shop
        </Link>
      </div>
    );
  }
  const { receipt, preference } = state;
  return (
    <section className="confirmation-card">
      <div className="success-mark" aria-hidden="true">
        ✓
      </div>
      <p className="eyebrow">Order received</p>
      <h1>Thank you. Your order is confirmed.</h1>
      <p className="muted">We’ve received your order and the team will prepare it for you.</p>
      <div className="confirmation-reference">
        <span>Order reference</span>
        <strong>{receipt.reference}</strong>
      </div>
      <p>
        Delivery: {formatDeliveryDate(receipt.delivery.delivery_date)} · {receipt.delivery.address}
      </p>
      <div className="summary-row">
        <span>Payment preference</span>
        <strong>{preference === 'upi' ? 'UPI' : 'Cash'}</strong>
      </div>
      <p className="small-note">
        Payment is not collected now. Your final amount is confirmed after packing.
      </p>
      <Link className="button-link button-full" to="/track" state={{ access: state.access }}>
        Track your order
      </Link>
      <details className="tracking-backup">
        <summary>Save your private tracking details</summary>
        <p className="small-note">
          Keep these details to track from another device. Do not share your tracking code.
        </p>
        <label className="field">
          <span>Order ID</span>
          <input readOnly value={state.access.orderId} onFocus={(event) => event.target.select()} />
        </label>
        <label className="field">
          <span>Tracking code</span>
          <input readOnly value={state.access.token} onFocus={(event) => event.target.select()} />
        </label>
      </details>
      <Link className="button-link button-full" to="/">
        Continue shopping
      </Link>
    </section>
  );
}
