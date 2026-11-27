const { createHash, timingSafeEqual } = require('node:crypto');
function authorized(req) {
  const expected = process.env.CATALOG_OWNER_CODE;
  const supplied = (req.headers.authorization || '').replace(/^Bearer /, '');
  if (!expected || !supplied) return false;
  const hash = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(expected), hash(supplied));
}
function fail(status, message) { const error = new Error(message); error.status = status; throw error; }
function body(req) { try { return typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch { fail(400, 'Invalid request.'); } }
function headers(res) { res.setHeader('Cache-Control', 'no-store'); res.setHeader('Vercel-CDN-Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); }
function errorResponse(res, error) { return res.status(error.status || (error.name === 'CatalogValidationError' ? 400 : 503)).json({ error: error.status || error.name === 'CatalogValidationError' ? error.message : 'Could not connect. Please try again; your order will not be duplicated.' }); }
module.exports = { authorized, fail, body, headers, errorResponse };
