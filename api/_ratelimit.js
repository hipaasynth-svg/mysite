// A small per-address and per-day cap for the public forms (inquiry and
// "get updates" signup), so one script can't flood the studio's inbox or sign
// thousands of strangers up to the mailing list (which can get the mail
// account suspended).
//
// Counts live in the owner's encrypted files (api/_sealed.js), shared by every
// server instance; addresses are kept only as a fingerprint. If the counts
// can't be read, the form still works: a storage hiccup must never turn real
// customers away.
import crypto from 'node:crypto';
import { updateSealed } from './_sealed.js';

const ipOf = (req) => {
  const h = (req && req.headers) || {};
  return String(h['x-forwarded-for'] || '').split(',')[0].trim() || String(h['x-real-ip'] || '').trim() || 'unknown';
};

/**
 * True if this request is within the limits (and counts it); false if not.
 *   perIp per perIpMs (one address), and total per totalMs (everyone).
 */
export async function allow(req, bucket, { perIp = 5, perIpMs = 3600e3, total = 100, totalMs = 86400e3 } = {}) {
  const k = crypto.createHash('sha256').update(`${bucket}:${ipOf(req)}`).digest('hex').slice(0, 32);
  let ok = true;
  try {
    // Conditional write (updateSealed): requests at the same moment are all
    // counted, none can be lost to another's write.
    await updateSealed(`rate-${bucket}`, (data) => {
      data = data || {};
      ok = true;
      const now = Date.now();
      const ips = data.ips || {};
      for (const key of Object.keys(ips)) if (now - ips[key].first > perIpMs) delete ips[key];
      let all = data.total;
      if (!all || now - all.first > totalMs) all = { n: 0, first: now };
      const mine = ips[k] || { n: 0, first: now };
      if (mine.n >= perIp || all.n >= total) { ok = false; return undefined; }
      mine.n += 1;
      all.n += 1;
      ips[k] = mine;
      return { ips, total: all };
    }, { tries: 6 });
  } catch { return true; }
  return ok;
}
