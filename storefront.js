const $ = id => document.getElementById(id);
let products = [];
const quantities = {};
const quantityModes = {};
const productGrid = $('product-grid');
const basketList = $('basket-list');
const status = $('form-status');
let catalogLoaded = false;
let catalogRevision = null;
let weekId = null;
let acceptingOrders = true;
let submitting = false;
let pending = null;
let completed = null;
const money = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value);
async function api(path, method = 'GET', body) {
  const response = await fetch(path, { method, cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : {}, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(25000) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Could not connect. Please try again.');
  return data;
}
let taps = 0, lastTap = 0;
document.querySelector('.brand').onclick = event => {
  event.preventDefault(); const now = Date.now(); taps = now - lastTap < 1200 ? taps + 1 : 1; lastTap = now;
  if (taps === 5) { location.href = '/admin.html'; taps = 0; }
  else if (taps === 1) $('top').scrollIntoView({ behavior: 'smooth' });
};
    const quantityPresets = [
      { grams: 100, label: '100 g' },
      { grams: 250, label: '250 g' },
      { grams: 500, label: '500 g' },
      { grams: 1000, label: '1 kg' }
    ];

    function formatQuantity(product, grams) {
      if (product.unit) return `${grams} ${product.unit === 'bunch' && grams !== 1 ? 'bunches' : product.unit + (grams === 1 ? '' : 's')}`;
      return grams < 1000 ? `${grams} g` : `${Number((grams / 1000).toFixed(3))} kg`;
    }

    function renderProducts() {
      productGrid.replaceChildren();
      for (const product of products.filter(p => p.available !== false)) {
        const card = document.createElement('article');
        card.className = 'product-card';
        card.dataset.product = product.id;

        const icon = document.createElement('span');
        icon.className = 'product-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = product.icon;

        const info = document.createElement('span');
        info.className = 'product-info';
        const name = document.createElement('span');
        name.className = 'product-name';
        name.textContent = product.name;
        const unit = document.createElement('span');
        unit.className = 'product-unit';
        unit.textContent = product.price == null ? (product.unit ? `By ${product.unit === 'bunch' ? 'bunches' : product.unit + 's'}` : 'By weight') : `${money(product.price)} / ${product.unit || 'kg'}`;
        info.append(name, unit);

        const quantityControl = document.createElement('div');
        quantityControl.className = 'quantity-control';
        const customQuantity = document.createElement('label');
        customQuantity.className = 'custom-quantity';
        customQuantity.hidden = !product.unit && quantityModes[product.id] !== 'custom';
        const customInput = document.createElement('input');
        customInput.type = 'number';
        customInput.min = '1';
        customInput.step = '1';
        customInput.max = product.unit ? '10000' : '10000000';
        customInput.inputMode = 'numeric';
        if (quantities[product.id] > 0 && (product.unit || quantityModes[product.id] === 'custom')) customInput.value = quantities[product.id];
        customInput.required = quantityModes[product.id] === 'custom';
        customInput.placeholder = product.unit ? '0' : 'Custom grams';
        customInput.setAttribute('aria-label', product.unit === 'egg'
          ? 'Number of free-range country eggs'
          : product.unit === 'piece'
            ? `Number of ${product.name.toLowerCase()} pieces`
            : `Custom quantity in grams for ${product.name}`);
        const unitLabel = document.createElement('span');
        unitLabel.setAttribute('aria-hidden', 'true');
        unitLabel.textContent = product.unit ? `${product.unit}s` : 'g';
        customQuantity.append(customInput, unitLabel);

        if (product.unit) {
          quantityControl.append(customQuantity);
        } else {
          const options = document.createElement('div');
          options.className = 'quantity-options';
          for (const preset of quantityPresets) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'quantity-option';
            button.dataset.quantityOption = String(preset.grams);
            button.setAttribute('aria-pressed', 'false');
            button.textContent = preset.label;
            button.addEventListener('click', () => {
              const nextMode = String(preset.grams);
              quantityModes[product.id] = quantityModes[product.id] === nextMode ? '' : nextMode;
              quantities[product.id] = quantityModes[product.id] ? preset.grams : 0;
              customQuantity.hidden = true;
              customInput.required = false;
              customInput.value = '';
              status.textContent = '';
              updateOrder();
            });
            options.append(button);
          }

          const customButton = document.createElement('button');
          customButton.type = 'button';
          customButton.className = 'quantity-option';
          customButton.dataset.customAmount = 'true';
          customButton.setAttribute('aria-pressed', 'false');
          customButton.textContent = 'Custom';
          customButton.addEventListener('click', () => {
            if (quantityModes[product.id] === 'custom') {
              quantityModes[product.id] = '';
              quantities[product.id] = 0;
              customQuantity.hidden = true;
              customInput.required = false;
              customInput.value = '';
            } else {
              quantityModes[product.id] = 'custom';
              quantities[product.id] = 0;
              customQuantity.hidden = false;
              customInput.required = true;
              customInput.value = '';
              customInput.focus();
            }
            status.textContent = '';
            updateOrder();
          });
          options.append(customButton);
          quantityControl.append(options, customQuantity);
        }

        customInput.addEventListener('input', () => {
          const amount = Number(customInput.value);
          quantities[product.id] = Number.isInteger(amount) && amount > 0 ? amount : 0;
          status.textContent = '';
          updateOrder();
        });

        card.append(icon, info, quantityControl);
        productGrid.append(card);
      }
    }

    function selectedProducts() {
      return products.filter(product => quantities[product.id] > 0);
    }

    function updateOrder() {
      const selected = selectedProducts();
      updateEstimate();
      const countText = `${selected.length} item${selected.length === 1 ? '' : 's'} selected`;
      document.getElementById('selection-count').textContent = countText;
      document.getElementById('mobile-selection-count').textContent = countText;

      basketList.replaceChildren();
      if (selected.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'basket-empty';
        empty.textContent = 'Your basket is empty. Add a few fresh favourites to get started.';
        basketList.append(empty);
      } else {
        for (const product of selected) {
          const row = document.createElement('div');
          row.className = 'basket-row';
          const name = document.createElement('span');
          name.textContent = product.name;
          const quantity = document.createElement('span');
          quantity.textContent = formatQuantity(product, quantities[product.id]);
          row.append(name, quantity);
          basketList.append(row);
        }
      }

      for (const product of products) {
        const card = productGrid.querySelector(`[data-product="${product.id}"]`);
        if (!card) continue;
        card.classList.toggle('is-selected', quantities[product.id] > 0);
        for (const button of card.querySelectorAll('.quantity-option')) {
          const isSelected = button.dataset.customAmount === 'true'
            ? quantityModes[product.id] === 'custom'
            : quantityModes[product.id] === button.dataset.quantityOption;
          button.setAttribute('aria-pressed', String(isSelected));
        }
      }
    }

    document.getElementById('product-search').addEventListener('input', event => {
      const query = event.target.value.trim().toLocaleLowerCase();
      let visibleProducts = 0;
      for (const product of products) {
        const card = productGrid.querySelector(`[data-product="${product.id}"]`);
        if (!card) continue;
        card.hidden = !product.name.toLocaleLowerCase().includes(query);
        if (!card.hidden) visibleProducts += 1;
      }

      let empty = productGrid.querySelector('.no-results');
      if (visibleProducts === 0) {
        if (!empty) {
          empty = document.createElement('p');
          empty.className = 'no-results';
          empty.textContent = 'No vegetables found. Try another search.';
          productGrid.append(empty);
        }
      } else {
        empty?.remove();
      }
    });


function updateEstimate() {
  const selected = selectedProducts(); const priced = selected.filter(p => p.price != null);
  const estimate = $('basket-estimate'); estimate.replaceChildren(); estimate.hidden = !priced.length;
  if (priced.length) {
    const label = document.createElement('span'); label.textContent = priced.length === selected.length && !$('order-notes').value.trim() ? 'Estimated total' : 'Priced items subtotal';
    const value = document.createElement('strong'); value.textContent = money(priced.reduce((sum,p) => sum + p.price * quantities[p.id] / (p.unit ? 1 : 1000), 0)); estimate.append(label,value);
  }
}
function setCheckoutState() {
  const button = $('order-form').querySelector('[type="submit"]');
  button.disabled = submitting || !catalogLoaded || !acceptingOrders;
  button.textContent = submitting ? 'Sending your requirements…' : !acceptingOrders ? 'Orders are currently paused' : 'Submit requirements';
}
async function loadCatalog() {
  if (submitting) return;
  try {
    const data = await api('/api/catalog');
    if (!data.catalog || !Array.isArray(data.catalog.products) || !data.weekId) throw new Error('Could not load the current list.');
    if (data.revision !== catalogRevision || data.weekId !== weekId) {
      const old = new Map(products.map(p => [p.id,p]));
      products = data.catalog.products;
      for (const p of products) {
        if (!old.has(p.id) || (old.get(p.id).unit || '') !== (p.unit || '') || p.available === false) { quantities[p.id] = 0; quantityModes[p.id] = ''; }
        quantities[p.id] ??= 0; quantityModes[p.id] ??= '';
      }
      catalogRevision = data.revision; weekId = data.weekId;
      acceptingOrders = data.catalog.acceptingOrders !== false;
      const summary = $('weekly-summary');
      const date = data.catalog.date ? 'Delivery: ' + new Date(data.catalog.date + 'T12:00:00').toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long'}) : '';
      summary.textContent = [date,data.catalog.notes,!acceptingOrders ? 'Orders are currently paused.' : ''].filter(Boolean).join(' · '); summary.hidden = !summary.textContent;
      renderProducts(); updateOrder(); $('product-search').dispatchEvent(new Event('input'));
    }
    catalogLoaded = true; $('retry-catalog').hidden = true; setCheckoutState();
  } catch (error) { status.textContent = error.message; $('retry-catalog').hidden = false; }
}
$('order-form').onsubmit = async event => {
  event.preventDefault(); if (submitting) return;
  if (!catalogLoaded || !acceptingOrders) { status.textContent = 'Ordering is not available right now. Please try again later.'; return; }
  const selected = selectedProducts();
  const customer = $('customer-name').value.trim(), flat = $('flat-number').value.trim(), phone = $('customer-phone').value.trim(), notes = $('order-notes').value.trim();
  if (!selected.length && !notes) { status.textContent = 'Choose a vegetable or tell us your requirements in the note.'; return; }
  if (!customer || !flat) { status.textContent = 'Please enter your name and flat number.'; return; }
  if (phone && !/^\+?\d{10,15}$/.test(phone.replace(/[\s()-]/g,''))) { status.textContent = 'Enter a valid mobile number, or leave it blank.'; $('customer-phone').focus(); return; }
  const request = {weekId,customer,flat,phone,notes,items:selected.map(p => ({ id:p.id, amount:quantities[p.id] / (p.unit ? 1 : 1000) }))};
  const fingerprint = JSON.stringify(request);
  if (!pending || pending.fingerprint !== fingerprint) pending = { id:crypto.randomUUID(),fingerprint };
  try { sessionStorage.setItem('sunday-fresh-pending',JSON.stringify(pending)); } catch {}
  submitting = true; setCheckoutState(); status.textContent = 'Saving your requirements…';
  $('order-form').querySelectorAll('input,textarea,button').forEach(control => control.disabled = true);
  try {
    const receipt = await api('/api/orders','POST',{...request,id:pending.id});
    completed = {receipt,request};
    try { sessionStorage.setItem('sunday-fresh-receipt',JSON.stringify(completed)); } catch {}
    try { if ($('remember-details').checked) localStorage.setItem('sunday-fresh-delivery',JSON.stringify({customer,flat,phone})); else localStorage.removeItem('sunday-fresh-delivery'); } catch {}
    showReceipt();
  } catch(error) { status.textContent = 'Not confirmed: ' + error.message + ' Retry the same request to avoid duplicates.'; }
  finally { submitting = false; $('order-form').querySelectorAll('input,textarea,button').forEach(control => control.disabled = false); setCheckoutState(); }
};
function showReceipt() {
  const {receipt,request} = completed;
  $('order-form').hidden = true; $('order-confirmation').hidden = false; document.querySelector('.mobile-order-bar').hidden = true;
  document.querySelector('.hero').hidden = true; document.querySelector('#order > .section-heading').hidden = true;
  $('receipt-reference').textContent = receipt.reference;
  const list = $('receipt-items'); list.replaceChildren();
  for (const item of receipt.items) { const row = document.createElement('div'); row.className = 'basket-row'; const name = document.createElement('span'), amount = document.createElement('span'); name.textContent = item.name; amount.textContent = formatQuantity(item,item.amount * (item.unit ? 1 : 1000)); row.append(name,amount); list.append(row); }
  if (request.notes) { const note = document.createElement('p'); note.className = 'basket-empty'; note.textContent = 'Other requirements: ' + request.notes; list.append(note); }
  $('receipt-total').textContent = receipt.fullyPriced ? 'Estimated total: ' + money(receipt.total) : receipt.total > 0 ? 'Priced items: ' + money(receipt.total) + '. We’ll confirm the rest.' : 'We’ll confirm pricing and availability before delivery.';
  const lines = ['Sunday Fresh · ' + receipt.reference,`Name: ${request.customer}`,`Flat: ${request.flat}`,...(request.phone?[`Mobile: ${request.phone}`]:[]),'',...receipt.items.map(i => `${i.name}: ${formatQuantity(i,i.amount * (i.unit ? 1 : 1000))}`),...(request.notes?['',request.notes]:[])];
  $('receipt-whatsapp').href = 'https://wa.me/919108350290?text=' + encodeURIComponent(lines.join('\n'));
  $('order-confirmation').scrollIntoView({behavior:'smooth'}); $('order-confirmation').focus({preventScroll:true});
}
$('new-order').onclick = () => {
  completed = null; pending = null; try { sessionStorage.removeItem('sunday-fresh-pending'); sessionStorage.removeItem('sunday-fresh-receipt'); } catch {}
  for(const p of products) { quantities[p.id] = 0; quantityModes[p.id] = ''; }
  $('order-notes').value = ''; status.textContent = ''; $('order-form').hidden = false; $('order-confirmation').hidden = true; document.querySelector('.mobile-order-bar').hidden = false;
  document.querySelector('.hero').hidden = false; document.querySelector('#order > .section-heading').hidden = false;
  renderProducts();updateOrder();loadCatalog();$('order').scrollIntoView({behavior:'smooth'});
};
$('mobile-review').onclick = () => { document.querySelector('.checkout-panel').scrollIntoView({behavior:'smooth'}); $('customer-name').focus({preventScroll:true}); };
$('order-notes').oninput = updateEstimate;
$('remember-details').onchange = () => { if (!$('remember-details').checked) { try { localStorage.removeItem('sunday-fresh-delivery'); } catch {} } };
$('retry-catalog').onclick = loadCatalog;
try { pending = JSON.parse(sessionStorage.getItem('sunday-fresh-pending')); completed = JSON.parse(sessionStorage.getItem('sunday-fresh-receipt')); } catch {}
try { const details = JSON.parse(localStorage.getItem('sunday-fresh-delivery')); if (details) { $('customer-name').value = details.customer || ''; $('flat-number').value = details.flat || ''; $('customer-phone').value = details.phone || ''; } } catch {}
if (completed?.receipt?.reference && Array.isArray(completed.receipt.items) && completed.request) showReceipt(); else completed = null;
setCheckoutState();loadCatalog();
setInterval(() => { if (!document.hidden) loadCatalog(); },30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) loadCatalog(); });
