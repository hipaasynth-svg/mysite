// An in-memory stand-in for @vercel/blob, so the tests can exercise saving,
// conflicts and failures without touching the real store. Loaded in place of
// the real package by tests/register.mjs.
export class BlobError extends Error {}
export class BlobNotFoundError extends BlobError { constructor() { super('The requested blob does not exist'); } }
export class BlobPreconditionFailedError extends BlobError { constructor() { super('Precondition failed: ETag mismatch.'); } }

const HOST = 'https://fake-blob.test/';
export const store = new Map(); // path -> { body: Buffer, etag, prev }
// A second, PRIVATE store (access: 'private', or its own token
// PRIVATE_BLOB_READ_WRITE_TOKEN): its URLs answer 403 unless presigned and
// unexpired, like the real private store.
const PHOST = 'https://fake-private.test/';
export const privateStore = new Map();
const isPrivate = (opts) => Boolean(opts && (opts.access === 'private' || (opts.token && opts.token === (process.env.PRIVATE_BLOB_READ_WRITE_TOKEN || '').trim())));
const pick = (opts) => (isPrivate(opts) ? privateStore : store);
const hostOf = (opts) => (isPrivate(opts) ? PHOST : HOST);
let etagN = 0;
// Test switches: make the next N heads fail with a non-404 error, the next N
// conditional puts lose a race, or the next N reads of a blob's URL be served
// the PREVIOUS version (with its own ETag header), the way the real store's
// CDN can serve a copy up to cacheControlMaxAge old.
// noEtag: the next N URL reads come back WITHOUT an ETag header; headNoEtag:
// the next N heads report no ETag. failHead / failGet: functions (path) that
// return an Error to throw or an HTTP status to answer, for one file.
export const faults = { headErrors: 0, putConflicts: 0, staleReads: 0, noEtag: 0, headNoEtag: 0, failHead: null, failGet: null };
// Deterministic races: `hooks.beforePut` (async, may await a barrier) runs at
// the start of every put, before the store is checked, so a test can line up
// two writers that both read the same version.
export const hooks = { beforePut: null, truncatePut: null, signFails: 0 };
export const ops = { put: 0 }; // writes, for tests that count billed operations
export function reset() {
  store.clear(); privateStore.clear(); faults.headErrors = 0; faults.putConflicts = 0; faults.staleReads = 0; faults.noEtag = 0; faults.headNoEtag = 0;
  faults.failHead = null; faults.failGet = null; hooks.beforePut = null; hooks.truncatePut = null; hooks.signFails = 0; ops.put = 0;
}

/** A barrier for `n` parties: each `await b.wait()` resolves once all n arrive. */
export function barrier(n) {
  let arrived = 0; let open;
  const gate = new Promise((r) => { open = r; });
  return { wait: () => { arrived += 1; if (arrived >= n) open(); return gate; } };
}

export async function head(path, opts = {}) {
  if (faults.headErrors > 0) { faults.headErrors -= 1; throw new BlobError('Service unavailable'); }
  const injected = faults.failHead && faults.failHead(path);
  if (injected) throw injected;
  const st = pick(opts);
  const b = st.get(path);
  if (!b) throw new BlobNotFoundError();
  let etag = b.etag;
  if (faults.headNoEtag > 0) { faults.headNoEtag -= 1; etag = undefined; }
  const h = hostOf(opts);
  return { url: h + path, pathname: path, etag, size: b.body.length, downloadUrl: h + path + '?download=1', uploadedAt: b.at, contentType: b.type || '' };
}
export async function put(path, body, opts = {}) {
  ops.put += 1;
  if (hooks.beforePut) await hooks.beforePut(path, opts);
  const st = pick(opts);
  const cur = st.get(path);
  // Like the real store: allowOverwrite false refuses a path that exists.
  if (opts.allowOverwrite === false && cur) throw new BlobError('This blob already exists, use `allowOverwrite: true` if you want to overwrite it.');
  if (opts.ifMatch) {
    if (faults.putConflicts > 0) { faults.putConflicts -= 1; throw new BlobPreconditionFailedError(); }
    if (!cur || cur.etag !== opts.ifMatch) throw new BlobPreconditionFailedError();
  }
  let buf;
  if (Buffer.isBuffer(body)) buf = body;
  else if (body && typeof body.getReader === 'function') buf = Buffer.from(await new Response(body).arrayBuffer());
  else if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) buf = Buffer.from(body);
  else buf = Buffer.from(typeof body === 'string' ? body : String(body));
  if (hooks.truncatePut) buf = hooks.truncatePut(path, buf);
  etagN += 1;
  st.set(path, { body: buf, etag: `"e${etagN}"`, at: opts.uploadedAt || new Date(), type: opts.contentType || '', prev: cur ? { body: cur.body, etag: cur.etag } : null });
  const h = hostOf(opts);
  return { url: h + path, pathname: path, downloadUrl: h + path + '?download=1', etag: `"e${etagN}"` };
}
const info = (st, h, path) => ({ url: h + path, pathname: path, downloadUrl: h + path + '?download=1', uploadedAt: st.get(path).at, size: st.get(path).body.length });
export async function list({ prefix = '', ...opts } = {}) {
  const st = pick(opts); const h = hostOf(opts);
  return { blobs: [...st.keys()].filter((p) => p.startsWith(prefix)).map((p) => info(st, h, p)), hasMore: false };
}
export async function del(urls, opts = {}) {
  for (const u of [].concat(urls || [])) {
    const s0 = String(u);
    if (s0.startsWith(PHOST)) privateStore.delete(s0.slice(PHOST.length).split('?')[0]);
    else if (s0.startsWith(HOST)) store.delete(s0.slice(HOST.length).split('?')[0]);
    else pick(opts).delete(s0);
  }
}
export async function copy(fromUrl, toPath) {
  const from = String(fromUrl).slice(HOST.length).split('?')[0];
  const b = store.get(from);
  if (!b) throw new BlobNotFoundError();
  store.set(toPath, { ...b, at: new Date() });
  return info(store, HOST, toPath);
}
export async function get(path, opts = {}) {
  const st = pick(opts);
  const p = String(path).replace(PHOST, '').replace(HOST, '').split('?')[0];
  const status = faults.failGet && faults.failGet(p);
  if (status) throw Object.assign(new BlobError('injected'), { status });
  const b = st.get(p);
  if (!b) return null;
  return { statusCode: 200, stream: new Response(b.body).body, headers: new Headers({ etag: b.etag }), blob: { pathname: p, etag: b.etag, size: b.body.length, contentType: b.type || '' } };
}
export async function issueSignedToken(o = {}) {
  if (hooks.signFails > 0) { hooks.signFails -= 1; throw new BlobError('signing service unavailable'); }
  return { pathname: o.pathname, validUntil: o.validUntil, ops: o.operations }; }
export async function presignUrl(t, o) {
  const until = Math.min(o.validUntil || t.validUntil, t.validUntil || Infinity);
  return { presignedUrl: `${PHOST}${o.pathname}?sig=fake&exp=${until}` };
}

// Serve the fake host through fetch, so code that reads a blob's URL works.
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith(PHOST)) {
    const path = decodeURIComponent(u.slice(PHOST.length).split('?')[0]);
    const q = new URL(u).searchParams;
    if (q.get('sig') !== 'fake' || !(Number(q.get('exp')) > Date.now())) return new Response('Forbidden', { status: 403 });
    const b = privateStore.get(path);
    return b ? new Response(b.body, { status: 200, headers: { etag: b.etag } }) : new Response('not found', { status: 404 });
  }
  if (u.startsWith(HOST)) {
    const path = decodeURIComponent(u.slice(HOST.length).split('?')[0]);
    const status = faults.failGet && faults.failGet(path);
    if (status) return new Response('injected', { status });
    const b = store.get(path);
    if (!b) return new Response('not found', { status: 404 });
    if (faults.noEtag > 0) { faults.noEtag -= 1; return new Response(b.body, { status: 200 }); }
    if (faults.staleReads > 0 && b.prev) {
      faults.staleReads -= 1;
      return new Response(b.prev.body, { status: 200, headers: { etag: b.prev.etag } });
    }
    return new Response(b.body, { status: 200, headers: { etag: b.etag } });
  }
  if (globalThis.__testFetch) return globalThis.__testFetch(url, init);
  throw new Error(`Tests don't reach the network: ${u}`);
};
export { realFetch };
