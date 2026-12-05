// Read a blob's CURRENT content, matching the version a head() just reported.
//
// A blob's public URL is served through a CDN (cacheControlMaxAge, up to a
// minute here). A read-modify-write that takes its version (ETag) from head()
// but its content from a cached copy would write old content back under a
// current version check, and undo whatever changed in between (a Sold mark,
// a saved expense). So:
//   • the URL gets a one-off query string, so the CDN can't answer from cache;
//   • if the response carries an ETag that isn't the one head() reported,
//     the read is refused with err.stale = true (callers re-read).
// A response with no ETag header is accepted (the query string still
// bypasses the cache); the stores this runs on send one.
export class StaleReadError extends Error {
  constructor() {
    super('The stored copy changed while it was being read. Try again.');
    this.stale = true;
  }
}

const norm = (e) => String(e || '').replace(/^W\//, '').replace(/"/g, '').trim();

export async function fetchExact(meta, init = {}) {
  const sep = String(meta.url).includes('?') ? '&' : '?';
  const res = await fetch(`${meta.url}${sep}v=${Date.now()}-${Math.random().toString(36).slice(2, 10)}`, { cache: 'no-store', ...init });
  if (res.ok && meta.etag) {
    const got = res.headers && typeof res.headers.get === 'function' ? res.headers.get('etag') : null;
    if (got && norm(got) !== norm(meta.etag)) throw new StaleReadError();
  }
  return res;
}
