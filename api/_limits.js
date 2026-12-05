// Request-size limits per route, checked before any work is done. Vercel
// itself refuses bodies over 4.5 MB; these are far smaller for routes that
// only ever take a few fields, so an oversized or junk body is refused at
// once (413) instead of being parsed, stored or passed on.
export const LIMITS = {
  small: 16 * 1024, // sign-in, gift, forms, checkout
  listings: 2 * 1024 * 1024, // the admin's full listings save
  records: 4 * 1024 * 1024, // the private records (vault) and studio actions
};

/** True (and answers 413) when the request body is larger than `max` bytes. */
export function refuseLarge(req, res, max) {
  const declared = Number((req && req.headers && req.headers['content-length']) || 0);
  let size = declared;
  if (!size && req && req.body != null) {
    try {
      size = Buffer.isBuffer(req.body) ? req.body.length : Buffer.byteLength(typeof req.body === 'string' ? req.body : JSON.stringify(req.body));
    } catch { size = 0; }
  }
  if (size > max) {
    res.status(413).json({ error: `That request is too large (the most this page accepts is ${Math.round(max / 1024)} KB).` });
    return true;
  }
  return false;
}
