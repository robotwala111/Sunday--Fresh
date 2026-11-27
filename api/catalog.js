const { createHash, timingSafeEqual } = require('node:crypto');
const { get, put, BlobPreconditionFailedError } = require('@vercel/blob');
const defaults = require('../data/default-catalog.json');
const { validateCatalog, publicCatalog } = require('../lib/catalog.cjs');

function authorized(req) {
  const expected = process.env.CATALOG_OWNER_CODE;
  const supplied = (req.headers.authorization || '').replace(/^Bearer /, '');
  if (!expected || !supplied) return false;
  const hash = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(expected), hash(supplied));
}

function createHandler(storage) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vercel-CDN-Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!['GET', 'POST'].includes(req.method)) {
      res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'Method not allowed.' });
    }
    const owner = authorized(req);
    if ((req.method === 'POST' || req.headers.authorization) && !owner) return res.status(401).json({ error: 'Incorrect private edit code.' });
    try {
      const current = await storage.read();
      if (req.method === 'GET') return res.status(200).json({ catalog: owner ? current.catalog : publicCatalog(current.catalog), revision: current.revision });
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      const catalog = validateCatalog(body?.catalog);
      if (!body.revision || body.revision !== current.revision) return res.status(409).json({ error: 'The list changed in another session. Close and reopen the manager before editing again.' });
      const revision = await storage.write(catalog, current.revision);
      return res.status(200).json({ catalog, revision });
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError || error.name === 'BlobPreconditionFailedError') return res.status(409).json({ error: 'Another update was saved first. Close and reopen the manager.' });
      if (error.name === 'CatalogValidationError' || error instanceof SyntaxError) return res.status(400).json({ error: error.name === 'CatalogValidationError' ? error.message : 'Invalid request.' });
      return res.status(503).json({ error: 'The shared list is temporarily unavailable. Please try again.' });
    }
  };
}

const pathname = 'weekly-catalog.json';
const handler = createHandler({
  async read() {
    // Compressed downloads may return a weak ETag, which conditional writes reject.
    const result = await get(pathname, { access: 'private', useCache: false, headers: { 'Accept-Encoding': 'identity' } });
    if (!result) return { catalog: defaults, revision: 'initial' };
    return { catalog: JSON.parse(await new Response(result.stream).text()), revision: result.blob.etag };
  },
  async write(catalog, revision) {
    const result = await put(pathname, JSON.stringify(catalog), {
      access: 'private', addRandomSuffix: false, allowOverwrite: true,
      contentType: 'application/json', ...(revision !== 'initial' ? { ifMatch: revision } : {})
    });
    return result.etag;
  }
});
module.exports = handler;
module.exports.createHandler = createHandler;
