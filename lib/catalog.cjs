function validateCatalog(data) {
  const fail = message => { const error = new Error(message); error.name = 'CatalogValidationError'; throw error; };
  if (!data || !Array.isArray(data.products) || data.products.length > 100) fail('Use up to 100 vegetables.');
  if (typeof data.date !== 'string' || (data.date && (!/^\d{4}-\d{2}-\d{2}$/.test(data.date) || Number.isNaN(Date.parse(data.date)) || new Date(data.date).toISOString().slice(0,10) !== data.date))) fail('Invalid delivery date.');
  if (typeof data.notes !== 'string' || data.notes.length > 500) fail('Keep the announcement under 500 characters.');
  const ids = new Set(); const names = new Set();
  const products = data.products.map(p => {
    if (!p || typeof p.id !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(p.id) || ids.has(p.id)) fail('Invalid or duplicate vegetable.');
    if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 80) fail('Enter a vegetable name of up to 80 characters.');
    const name = p.name.trim();
    if (names.has(name.toLowerCase())) fail('This vegetable already exists.');
    const unit = p.unit || '';
    if (!['', 'piece', 'bunch', 'egg'].includes(unit)) fail('Invalid quantity unit.');
    const stock = p.stock == null ? null : p.stock;
    if (stock !== null && (!Number.isFinite(stock) || stock < 0 || stock > 100000 || Math.abs(Math.round(stock * 1000) - stock * 1000) > 0.00001 || (unit && !Number.isInteger(stock)))) fail('Enter a valid available quantity.');
    ids.add(p.id); names.add(name.toLowerCase());
    const price = p.price == null ? null : p.price;
    if (price !== null && (!Number.isFinite(price) || price < 0 || price > 100000 || Math.abs(Math.round(price * 100) - price * 100) > 0.00001)) fail('Enter a valid price with up to two decimal places.');
    if (p.available != null && typeof p.available !== 'boolean') fail('Invalid listing visibility.');
    return { id: p.id, name, unit, stock, price, available: p.available ?? stock !== 0, icon: typeof p.icon === 'string' && p.icon.length <= 16 ? p.icon : '🥬' };
  });
  return { products, date: data.date, notes: data.notes.trim(), acceptingOrders: data.acceptingOrders !== false };
}
function publicCatalog(catalog) {
  return { ...catalog, products: catalog.products.filter(p => p.available !== false).map(({ stock, ...p }) => ({ ...p, stock: null })) };
}
module.exports = { validateCatalog, publicCatalog };
