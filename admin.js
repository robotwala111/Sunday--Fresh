const $ = id => document.getElementById(id);
let code = '';
let data = null;
let editingId = null;
let editingRevision = null;
let busy = false;
let settingsDirty = false;
const names = { received: 'Received', confirmed: 'Confirmed', packed: 'Packed', delivered: 'Delivered', cancelled: 'Cancelled' };
const money = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value);
const unit = p => p.unit === 'bunch' ? 'bunches' : p.unit ? p.unit + 's' : 'kg';
const quantity = (value, p) => value == null ? 'Not set' : `${Number(value.toFixed(3))} ${unit(p)}`;
function element(tag, className, text) { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node; }
function message(text, error = false) { $('admin-status').textContent = text; $('admin-status').parentElement.classList.toggle('error', error); }
async function request(path, method = 'GET', body) {
  const response = await fetch(path, { method, cache: 'no-store', headers: { Authorization: 'Bearer ' + code, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(25000) });
  const result = await response.json();
  if (!response.ok) { const error = new Error(result.error || 'Could not connect. Please try again.'); error.status = response.status; throw error; }
  return result;
}
function handleError(error) { if (error.status === 401) lock(); message(error.message, true); $('unlock-status').textContent = error.message; }
async function unlock(event) {
  event?.preventDefault();
  code = $('owner-code').value.trim() || code;
  if (!code) return;
  const button = $('unlock-form').querySelector('button'); button.disabled = true;
  $('unlock-status').textContent = 'Opening your workspace…';
  try {
    data = await request('/api/admin');
    try { sessionStorage.setItem('sunday-fresh-owner-code', code); } catch {}
    $('unlock').hidden = true; $('workspace').hidden = false; $('owner-code').value = '';
    render(); message('All orders and stock are up to date.');
  } catch (error) { $('unlock-status').textContent = error.message; code = ''; try { sessionStorage.removeItem('sunday-fresh-owner-code'); } catch {} }
  finally { button.disabled = false; }
}
function lock() {
  code = ''; data = null; settingsDirty = false;
  try { sessionStorage.removeItem('sunday-fresh-owner-code'); } catch {}
  $('workspace').hidden = true; $('unlock').hidden = false; $('unlock-status').textContent = '';
  $('inventory-body').replaceChildren(); $('orders-list').replaceChildren();
  $('product-form').reset();
  for (const key of ['orders', 'pending', 'delivered', 'shortages']) $('metric-' + key).textContent = '0';
  if ($('product-dialog').open) $('product-dialog').close();
  $('owner-code').focus();
}
async function refresh(manual = false) {
  if (!code || busy || $('product-dialog').open) return;
  const active = document.activeElement;
  if (!manual && (settingsDirty || active?.classList.contains('stock-input'))) return;
  try { data = await request('/api/admin'); if (!code) return; render(); message('All orders and stock are up to date.'); }
  catch (error) { handleError(error); }
}
function render() {
  for (const key of ['orders', 'pending', 'delivered', 'shortages']) $('metric-' + key).textContent = data.metrics[key];
  $('nav-order-count').textContent = data.metrics.pending;
  $('delivery-label').textContent = data.catalog.date ? 'Delivery · ' + new Date(data.catalog.date + 'T12:00:00').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }) : 'This week · Set your delivery date';
  $('orders-open').textContent = data.catalog.acceptingOrders === false ? 'Orders paused' : 'Orders open';
  $('orders-open').classList.toggle('closed', data.catalog.acceptingOrders === false);
  $('last-updated').textContent = 'Updated ' + new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  if (!settingsDirty) { $('admin-date').value = data.catalog.date; $('admin-notes').value = data.catalog.notes; $('admin-accepting').checked = data.catalog.acceptingOrders !== false; }
  renderInventory(); renderOrders();
}
function action(label, handler, danger = false) { const button = element('button', 'text-button' + (danger ? ' danger' : ''), label); button.type = 'button'; button.onclick = handler; return button; }
function renderInventory() {
  const tbody = $('inventory-body'); tbody.replaceChildren();
  const query = $('inventory-search').value.trim().toLowerCase();
  const inventory = data.inventory.filter(p => p.name.toLowerCase().includes(query));
  $('inventory-empty').hidden = inventory.length !== 0;
  $('inventory-empty').textContent = data.inventory.length ? 'No vegetables match your search.' : 'Add your first vegetable to get this week started.';
  for (const product of inventory) {
    const row = document.createElement('tr');
    const productCell = document.createElement('td'); const info = element('div', 'product-name-cell');
    info.append(element('span', 'vegetable-icon', product.icon || '🥬'));
    const title = element('div', '', product.name); title.append(element('small', '', product.available !== false ? '● Listed this week' : 'Hidden from customers')); info.append(title); productCell.append(info); row.append(productCell);
    const stockCell = document.createElement('td'); stockCell.dataset.label = 'In stock'; const input = document.createElement('input');
    input.className = 'stock-input'; input.type = 'number'; input.min = '0'; input.max = '100000'; input.step = product.unit ? '1' : '0.001'; input.placeholder = 'Not set'; input.value = product.stock ?? ''; input.setAttribute('aria-label', `Total stock for ${product.name} in ${unit(product)}`);
    input.onchange = async () => {
      if (!input.reportValidity()) return;
      const catalog = structuredClone(data.catalog); const p = catalog.products.find(p => p.id === product.id);
      if (!p) return;
      p.stock = input.value === '' ? null : Number(input.value); input.disabled = true;
      try { await saveCatalog(catalog); } catch (error) { input.value = product.stock ?? ''; handleError(error); } finally { input.disabled = false; }
    };
    stockCell.append(input, element('small', '', ' ' + unit(product))); row.append(stockCell);
    for (const key of ['booked', 'remaining', 'pending', 'shortage']) {
      const cell = document.createElement('td'); const value = product[key];
      cell.dataset.label = { booked: 'Booked', remaining: 'Remaining', pending: 'To deliver', shortage: 'Buy more' }[key];
      cell.append(element('span', key === 'shortage' && value > 0 ? 'shortage' : key === 'remaining' && value > 0 ? 'balanced' : '', quantity(value, product))); row.append(cell);
    }
    const priceCell = element('td', '', product.price == null ? 'Not set' : `${money(product.price)} / ${product.unit || 'kg'}`); priceCell.dataset.label = 'Price / unit'; row.append(priceCell);
    const actions = element('td', ''); const group = element('div', 'row-actions');
    group.append(action('Edit', () => openProduct(product.id)));
    group.append(action(product.available !== false ? 'Hide' : 'Show', async () => {
      const catalog = structuredClone(data.catalog); const p = catalog.products.find(p => p.id === product.id); if (!p) return; p.available = p.available === false;
      try { await saveCatalog(catalog); } catch (error) { handleError(error); }
    }));
    group.append(action('Remove', async () => {
      if (!confirm(`Remove ${product.name}? You can hide it instead to keep existing orders visible.`)) return;
      const catalog = structuredClone(data.catalog); catalog.products = catalog.products.filter(p => p.id !== product.id);
      try { await saveCatalog(catalog); } catch (error) { handleError(error); }
    }, true)); actions.append(group); row.append(actions); tbody.append(row);
  }
}
async function saveCatalog(catalog, revision = data.revision) {
  if (busy) throw new Error('Another change is saving. Please try again in a moment.');
  busy = true; message('Saving changes…');
  try { await request('/api/catalog', 'POST', { catalog, revision }); data = await request('/api/admin'); render(); message('Saved for everyone. Stock totals are up to date.'); }
  finally { busy = false; }
}
function openProduct(id = null) {
  editingId = id; editingRevision = data.revision;
  const p = data.catalog.products.find(p => p.id === id);
  $('product-form').reset(); $('product-dialog-title').textContent = p ? 'Edit vegetable' : 'Add vegetable';
  $('product-name').value = p?.name || ''; $('product-unit').value = p?.unit || ''; $('product-stock').value = p?.stock ?? ''; $('product-price').value = p?.price ?? ''; $('product-available').checked = p?.available !== false;
  $('product-status').textContent = ''; updateUnits(); $('product-dialog').showModal(); $('product-name').focus();
}
function updateUnits() {
  const u = $('product-unit').value; $('stock-label').textContent = `Total stock (${unit({ unit: u })})`;
  $('price-label').textContent = `Price per ${u || 'kg'} (₹)`; $('product-stock').step = u ? '1' : '0.001';
}
$('product-form').onsubmit = async event => {
  event.preventDefault(); const catalog = structuredClone(data.catalog); const index = catalog.products.findIndex(p => p.id === editingId);
  const product = { ...(index >= 0 ? catalog.products[index] : {}), id: editingId || 'veg-' + crypto.randomUUID(), name: $('product-name').value.trim(), unit: $('product-unit').value, stock: $('product-stock').value === '' ? null : Number($('product-stock').value), price: $('product-price').value === '' ? null : Number($('product-price').value), available: $('product-available').checked };
  if (index >= 0) catalog.products[index] = product; else catalog.products.push(product);
  $('save-product').disabled = true; $('product-status').textContent = 'Saving…';
  try { await saveCatalog(catalog, editingRevision); $('product-dialog').close(); }
  catch (error) { $('product-status').textContent = error.message; }
  finally { $('save-product').disabled = false; }
};
function renderOrders() {
  const query = $('order-search').value.trim().toLowerCase(); const filter = $('order-filter').value;
  const orders = data.orders.filter(o => (filter === 'all' || (filter === 'active' ? !['cancelled', 'delivered'].includes(o.status) : o.status === filter)) && `${o.customer} ${o.flat} ${o.reference} ${o.phone}`.toLowerCase().includes(query));
  const list = $('orders-list'); list.replaceChildren();
  if (!orders.length) { list.append(element('p', 'empty', filter === 'active' ? 'No pending orders. New customer orders appear here automatically.' : 'No orders match this view.')); return; }
  for (const order of orders) {
    const card = element('article', 'order-card'); const header = element('div', 'order-card-header'); const info = element('div');
    info.append(element('span', 'order-reference', order.reference), element('h3', '', `${order.customer} · ${order.flat}`), element('div', 'order-meta', [order.phone,new Date(order.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · ')));
    header.append(info, element('span', 'status-badge ' + order.status, names[order.status])); card.append(header);
    const items = element('div', 'order-items');
    for (const item of order.items) { const line = element('div', 'order-item'); line.append(element('span', '', item.name), element('strong', '', quantity(item.amount, item))); items.append(line); }
    if (!order.items.length) items.append(element('span', 'muted small', 'Custom requirement — see note below.'));
    card.append(items);
    if (order.notes) card.append(element('p', 'order-note', order.notes));
    card.append(element('p', 'order-meta', order.fullyPriced ? `Estimated total ${money(order.total)}` : order.total > 0 ? `Priced items ${money(order.total)} · other items to confirm` : 'Price to be confirmed'));
    const footer = element('div', 'order-card-footer'); const select = document.createElement('select'); select.setAttribute('aria-label', `Status for ${order.reference}`);
    for (const [value, label] of Object.entries(names)) { const option = document.createElement('option'); option.value = value; option.textContent = label; select.append(option); } select.value = order.status;
    select.onchange = async () => {
      const status = select.value;
      if (status === 'cancelled' && !confirm(`Cancel ${order.reference}? Its quantities will be removed from stock bookings.`)) { select.value = order.status; return; }
      select.disabled = true;
      try { data = await request('/api/admin', 'POST', { action: 'status', id: order.id, status, weekId: data.weekId }); render(); message(`${order.reference} updated to ${names[status].toLowerCase()}.`); }
      catch (error) { select.value = order.status; handleError(error); }
      finally { select.disabled = false; }
    };
    const contact = element('a', '', 'Contact on WhatsApp ↗');
    const phone = (order.phone || '').replace(/\D/g, '');
    footer.append(select);
    if (phone) { contact.href = `https://wa.me/${phone.length === 10 ? '91' + phone : phone}?text=${encodeURIComponent(`Hello ${order.customer}, regarding your Sunday Fresh order ${order.reference}…`)}`; contact.target = '_blank'; contact.rel = 'noopener noreferrer'; footer.append(contact); }
    card.append(footer); list.append(card);
  }
}
$('settings-form').oninput = () => { settingsDirty = true; };
$('settings-form').onsubmit = async event => {
  event.preventDefault(); const catalog = { ...data.catalog, date: $('admin-date').value, notes: $('admin-notes').value.trim(), acceptingOrders: $('admin-accepting').checked };
  const button = event.submitter || $('settings-form').querySelector('button'); button.disabled = true;
  try { await saveCatalog(catalog); settingsDirty = false; render(); } catch (error) { handleError(error); } finally { button.disabled = false; }
};
$('new-week').onclick = async () => {
  if (!confirm('Start a new delivery week? Completed and cancelled orders will be archived. Stock stays unchanged and customer ordering will pause until you reopen it.')) return;
  try { data = await request('/api/admin', 'POST', { action: 'new_week', weekId: data.weekId }); settingsDirty = false; render(); message('New week started. Update stock and delivery date, then reopen orders in settings.'); }
  catch (error) { handleError(error); }
};
$('copy-shortages').onclick = async () => {
  const products = data.inventory.filter(p => p.shortage > 0 || (p.stock == null && p.booked > 0));
  const text = products.length ? 'Sunday Fresh — buying list\n' + products.map(p => `${p.name}: ${p.stock == null ? quantity(p.booked, p) + ' booked; stock not set' : quantity(p.shortage, p) + ' more needed'}`).join('\n') : 'All booked quantities are covered by current stock.';
  try { await navigator.clipboard.writeText(text); message('Buying list copied.'); } catch { message('Could not copy. Your buying quantities are in the Buy more column.', true); }
};
$('export-orders').onclick = () => {
  const cell = v => '"' + String(v ?? '').replace(/^[=+@-]/, "'$&").replaceAll('"', '""') + '"';
  const rows = [['Reference', 'Name', 'Flat', 'Mobile', 'Status', 'Vegetable', 'Quantity', 'Unit', 'Notes']];
  for (const order of data.orders) for (const item of order.items.length ? order.items : [{}]) rows.push([order.reference, order.customer, order.flat, order.phone, order.status, item.name, item.amount, item.unit || 'kg', order.notes]);
  const url = URL.createObjectURL(new Blob(['\uFEFF' + rows.map(row => row.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a'); link.href = url; link.download = `sunday-fresh-orders-${data.catalog.date || 'this-week'}.csv`; link.click(); URL.revokeObjectURL(url);
};
for (const button of document.querySelectorAll('[data-tab]')) button.onclick = () => {
  for (const tab of document.querySelectorAll('.tab-panel')) tab.hidden = tab.id !== 'tab-' + button.dataset.tab;
  for (const item of document.querySelectorAll('[data-tab]')) item.classList.toggle('active', item === button);
  $('page-title').textContent = { inventory: 'Stock & catalog', orders: 'Customer orders', settings: 'Delivery settings' }[button.dataset.tab];
  $('page-description').textContent = { inventory: 'Know what’s booked, what’s left, and what to buy.', orders: 'From customer requirements to doorstep delivery.', settings: 'Set up this week and keep customers informed.' }[button.dataset.tab];
  $('add-product').hidden = button.dataset.tab !== 'inventory';
};
$('unlock-form').onsubmit = unlock; $('lock-admin').onclick = $('mobile-lock').onclick = lock; $('refresh-admin').onclick = () => refresh(true); $('add-product').onclick = () => openProduct();
$('product-unit').onchange = updateUnits; $('close-product').onclick = $('cancel-product').onclick = () => { if (!busy) $('product-dialog').close(); };
$('order-search').oninput = $('order-filter').onchange = renderOrders;
$('inventory-search').oninput = renderInventory;
try { code = sessionStorage.getItem('sunday-fresh-owner-code') || ''; } catch {}
if (code) unlock();
setInterval(() => { if (!document.hidden) refresh(); }, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
