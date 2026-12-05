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
// Both versions must be PRESENT: a head() or a response without an ETag
// proves nothing, so the read is refused with err.unverified = true and no
// read-modify-write happens (Vercel's own SDK reads the ETag from this same
// response header; a store that stopped sending it fails loudly, not
// silently).
export class StaleReadError extends Error {
  constructor() {
    super('The stored copy changed while it was being read. Try again.');
    this.stale = true;
  }
}

const norm = (e) => String(e || '').replace(/^W\//, '').replace(/"/g, '').trim();

export class UnverifiedReadError extends Error {
  constructor(why) {
    super(`The stored copy's version couldn't be confirmed (${why}), so nothing was changed. Try again; if it keeps happening, storage isn't reporting versions.`);
    this.unverified = true;
    this.kind = 'unverified';
  }
}

export async function fetchExact(meta, init = {}) {
  if (!norm(meta.etag)) throw new UnverifiedReadError('no version from head');
  const sep = String(meta.url).includes('?') ? '&' : '?';
  const res = await fetch(`${meta.url}${sep}v=${Date.now()}-${Math.random().toString(36).slice(2, 10)}`, { cache: 'no-store', ...init });
  if (res.ok) {
    const got = res.headers && typeof res.headers.get === 'function' ? res.headers.get('etag') : null;
    if (!norm(got)) throw new UnverifiedReadError('no version on the copy read');
    if (norm(got) !== norm(meta.etag)) throw new StaleReadError();
  }
  return res;
}
