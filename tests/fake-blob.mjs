// An in-memory stand-in for @vercel/blob, so the tests can exercise saving,
// conflicts and failures without touching the real store. Loaded in place of
// the real package by tests/register.mjs.
export class BlobError extends Error {}
export class BlobNotFoundError extends BlobError { constructor() { super('The requested blob does not exist'); } }
export class BlobPreconditionFailedError extends BlobError { constructor() { super('Precondition failed: ETag mismatch.'); } }

const HOST = 'https://fake-blob.test/';
export const store = new Map(); // path -> { body: Buffer, etag }
let etagN = 0;
// Test switches: make the next N heads fail with a non-404 error, or the next
// N conditional puts lose a race.
export const faults = { headErrors: 0, putConflicts: 0 };
export function reset() { store.clear(); faults.headErrors = 0; faults.putConflicts = 0; }

export async function head(path) {
  if (faults.headErrors > 0) { faults.headErrors -= 1; throw new BlobError('Service unavailable'); }
  const b = store.get(path);
  if (!b) throw new BlobNotFoundError();
  return { url: HOST + path, pathname: path, etag: b.etag, size: b.body.length, downloadUrl: HOST + path + '?download=1', uploadedAt: b.at };
}
export async function put(path, body, opts = {}) {
  const cur = store.get(path);
  // Like the real store: allowOverwrite false refuses a path that exists.
  if (opts.allowOverwrite === false && cur) throw new BlobError('This blob already exists, use `allowOverwrite: true` if you want to overwrite it.');
  if (opts.ifMatch) {
    if (faults.putConflicts > 0) { faults.putConflicts -= 1; throw new BlobPreconditionFailedError(); }
    if (!cur || cur.etag !== opts.ifMatch) throw new BlobPreconditionFailedError();
  }
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : String(body));
  etagN += 1;
  store.set(path, { body: buf, etag: `"e${etagN}"`, at: opts.uploadedAt || new Date() });
  return { url: HOST + path, pathname: path, downloadUrl: HOST + path + '?download=1' };
}
const info = (path) => ({ url: HOST + path, pathname: path, downloadUrl: HOST + path + '?download=1', uploadedAt: store.get(path).at, size: store.get(path).body.length });
export async function list({ prefix = '' } = {}) {
  return { blobs: [...store.keys()].filter((p) => p.startsWith(prefix)).map(info), hasMore: false };
}
export async function del(urls) {
  for (const u of [].concat(urls || [])) store.delete(String(u).startsWith(HOST) ? String(u).slice(HOST.length).split('?')[0] : String(u));
}
export async function copy(fromUrl, toPath) {
  const from = String(fromUrl).slice(HOST.length).split('?')[0];
  const b = store.get(from);
  if (!b) throw new BlobNotFoundError();
  store.set(toPath, { ...b, at: new Date() });
  return info(toPath);
}
export async function issueSignedToken() { return ''; }

// Serve the fake host through fetch, so code that reads a blob's URL works.
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith(HOST)) {
    const path = decodeURIComponent(u.slice(HOST.length).split('?')[0]);
    const b = store.get(path);
    return b ? new Response(b.body, { status: 200 }) : new Response('not found', { status: 404 });
  }
  if (globalThis.__testFetch) return globalThis.__testFetch(url, init);
  throw new Error(`Tests don't reach the network: ${u}`);
};
export { realFetch };
