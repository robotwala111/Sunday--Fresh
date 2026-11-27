const { createHash } = require('node:crypto');
const { fail } = require('./http.cjs');
const statuses = ['received', 'confirmed', 'packed', 'delivered', 'cancelled'];
function text(value, max, label, required = false) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail(400, `Please check ${label}.`);
  return value.trim();
}
function parseOrder(data) {
  if (!data || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(data.id || '') || typeof data.weekId !== 'string') fail(400, 'Invalid order reference. Refresh and try again.');
  const customer = text(data.customer, 80, 'your name', true);
  const flat = text(data.flat, 60, 'your flat number', true);
  const phone = text(data.phone ?? '', 20, 'your mobile number').replace(/[\s()-]/g, '');
  if (phone && !/^\+?\d{10,15}$/.test(phone)) fail(400, 'Enter a valid mobile number, or leave it blank.');
  const notes = text(data.notes || '', 500, 'your note');
  if (!Array.isArray(data.items) || data.items.length > 100 || (!data.items.length && !notes)) fail(400, 'Choose a vegetable or enter your requirements.');
  const ids = new Set();
  const items = data.items.map(item => {
    if (!item || typeof item.id !== 'string' || ids.has(item.id) || !Number.isFinite(item.amount) || item.amount <= 0 || item.amount > 10000 || Math.abs(Math.round(item.amount * 1000) - item.amount * 1000) > 0.00001) fail(400, 'Please check your quantities.');
    ids.add(item.id); return { id: item.id, amount: item.amount };
  });
  const request = { id: data.id, weekId: data.weekId, customer, flat, phone, notes, items };
  return { ...request, fingerprint: createHash('sha256').update(JSON.stringify(request)).digest('hex') };
}
function receipt(order) {
  return { id: order.id, reference: order.reference, status: order.status, createdAt: order.createdAt, items: order.items, total: order.total, fullyPriced: order.fullyPriced, date: order.date };
}
function placeOrder(state, request) {
  const existing = state.orders.find(order => order.id === request.id);
  if (existing) {
    if (existing.fingerprint !== request.fingerprint) fail(409, 'This order reference has already been used. Start a new order.');
    return { noChange: true, value: receipt(existing) };
  }
  if (request.weekId !== state.weekId) fail(409, 'A new delivery week has started. Refresh the page and review your basket.');
  if (state.catalog.acceptingOrders === false) fail(409, 'Orders are currently closed. Please check back for the next delivery.');
  if (state.orders.length >= 10000) fail(503, 'Online ordering needs attention. Please contact Sunday Fresh.');
  const items = request.items.map(item => {
    const product = state.catalog.products.find(p => p.id === item.id && p.available !== false);
    if (!product) fail(409, 'A vegetable in your basket is no longer listed. Refresh and review your basket.');
    if (product.unit && !Number.isInteger(item.amount)) fail(400, `Enter a whole number for ${product.name}.`);
    return { productId: product.id, name: product.name, unit: product.unit || '', amount: item.amount, price: product.price ?? null };
  });
  const order = { ...request, items, reference: 'SF-' + request.id.slice(0, 8).toUpperCase(), status: 'received', createdAt: new Date().toISOString(), date: state.catalog.date, total: Math.round(items.reduce((sum, item) => sum + item.amount * (item.price || 0), 0) * 100) / 100, fullyPriced: items.length > 0 && items.every(i => i.price != null) && !request.notes };
  state.orders.push(order);
  return { value: receipt(order) };
}
function dashboard(state) {
  const orders = state.orders.filter(o => o.weekId === state.weekId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const active = orders.filter(o => o.status !== 'cancelled');
  const allProducts = new Map(state.catalog.products.map(p => [p.id, p]));
  // Keep demand visible even when an old ordered product was removed from the catalog.
  for (const order of active) for (const item of order.items) if (!allProducts.has(item.productId)) allProducts.set(item.productId, { id: item.productId, name: item.name, unit: item.unit, stock: null, available: false });
  const inventory = [...allProducts.values()].map(p => {
    const booked = active.reduce((sum, o) => sum + o.items.filter(i => i.productId === p.id).reduce((s, i) => s + i.amount, 0), 0);
    const pending = active.filter(o => o.status !== 'delivered').reduce((sum, o) => sum + o.items.filter(i => i.productId === p.id).reduce((s, i) => s + i.amount, 0), 0);
    const clean = n => Math.round(n * 1000) / 1000;
    return { ...p, booked: clean(booked), pending: clean(pending), remaining: p.stock == null ? null : clean(Math.max(0, p.stock - booked)), shortage: p.stock == null ? null : clean(Math.max(0, booked - p.stock)) };
  });
  return { catalog: state.catalog, revision: state.catalogRevision, weekId: state.weekId, orders, inventory, metrics: { orders: active.length, pending: active.filter(o => o.status !== 'delivered').length, delivered: active.filter(o => o.status === 'delivered').length, shortages: inventory.filter(p => p.shortage > 0).length } };
}
module.exports = { statuses, parseOrder, placeOrder, dashboard };
