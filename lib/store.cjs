const { get, put, BlobPreconditionFailedError } = require('@vercel/blob');
const defaults = require('../data/default-catalog.json');
const { validateCatalog } = require('./catalog.cjs');
const { fail } = require('./http.cjs');
function normalize(data, revision) {
  if (data.version === 2) return data;
  return { version: 2, weekId: '10000000-0000-4000-8000-000000000001', catalogRevision: revision, catalog: validateCatalog(data), orders: [] };
}
const storage = {
  async read() {
    const blob = await get('weekly-catalog.json', { access: 'private', useCache: false, headers: { 'Accept-Encoding': 'identity' } });
    if (!blob) return { state: normalize(defaults, 'initial'), revision: 'initial' };
    const data = JSON.parse(await new Response(blob.stream).text());
    return { state: normalize(data, blob.blob.etag), revision: blob.blob.etag };
  },
  async write(state, revision) {
    const saved = await put('weekly-catalog.json', JSON.stringify(state), { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json', ...(revision !== 'initial' ? { ifMatch: revision } : {}) });
    return saved.etag;
  }
};
async function mutate(store, operation) {
  for (let attempt = 0; attempt < 7; attempt++) {
    const current = await store.read();
    const state = structuredClone(current.state);
    const result = operation(state);
    if (result.noChange) return result.value;
    try { await store.write(state, current.revision); return result.value; }
    catch (error) {
      if (!(error instanceof BlobPreconditionFailedError) && error.name !== 'BlobPreconditionFailedError') throw error;
      if (attempt < 6) await new Promise(resolve => setTimeout(resolve, 40 * (attempt + 1) + Math.random() * 80));
    }
  }
  fail(409, 'The shop is busy. Please retry; the same order will only be recorded once.');
}
module.exports = { storage, mutate, normalize };
