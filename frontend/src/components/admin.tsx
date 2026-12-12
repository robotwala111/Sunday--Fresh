import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';
import type { Json, Tables } from '../types/database.generated';
import { money } from '../../../shared/catalogue';
import {
  uploadProductImage,
  removeUnusedProductImage,
  configureBusiness,
  getAdminWorkspace,
  getStaffOrder,
  setOrderStatus,
} from '../services/admin';
import { Billing } from './billing';
import { guestReceiptSchema } from '../services/commerce';
import { queryClient } from '../lib/query-client';
import { supabase } from '../lib/supabase';
import { Button } from './ui/button';
import { validateProductImage } from '../lib/product-images';

type Workspace = Awaited<ReturnType<typeof getAdminWorkspace>>;
type NoticeRunner = (action: () => Promise<unknown>, message: string) => Promise<boolean>;
type Order = Tables<'fc_orders'>;
type Product = Tables<'fc_products'>;

const navigation = [
  { id: 'orders', label: 'Orders', symbol: '▤' },
  { id: 'catalogue', label: 'Weekly catalogue', symbol: '✳', owner: true },
  { id: 'billing', label: 'Billing & sales', symbol: '₹' },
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
          <span>Default sale price (₹)</span>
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
            Choose what is available each weekend and configure sale prices for billing.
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
            price_paise: rupeesToPaise(String(values.get('sale_price'))),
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
          <span>Delivery day</span>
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
            <option value="">Choose delivery day</option>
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
          <span>
            Sale price (₹ per{' '}
            {data.variants.find((item) => item.id === variantId)?.pricing_mode === 'actual_weight'
              ? `${data.variants.find((item) => item.id === variantId)?.pricing_quantity ?? 1000} g`
              : 'unit'}
            )
          </span>
          <input
            name="sale_price"
            inputMode="decimal"
            pattern="[0-9]{1,8}([.][0-9]{1,2})?"
            defaultValue={paiseToRupees(
              existing?.price_paise ??
                data.variants.find((item) => item.id === variantId)?.price_paise ??
                null,
            )}
            required
          />
        </label>
        <label className="field">
          <span>Availability</span>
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
          Save availability & price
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
            <CataloguePage data={workspace.data} run={run} busy={busy} />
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
