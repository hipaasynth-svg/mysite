// The site's two public forms, one route (keeps the function count down):
//
//   POST /api/subscribe                 { email, company? }
//     "Get updates" signup. With Zoho Campaigns set up, the address goes on
//     your mailing list and Zoho sends the confirm email; the studio is also
//     told. Without it, the address is only emailed to the studio (no list).
//
//   POST /api/subscribe?kind=inquiry    { name, email, phone?, message?, company? }
//     The commission / booking form. Emailed to the studio with Reply-To set
//     to the visitor, so hitting Reply in your inbox answers them.
//
// Subscriber emails are personal data, so they are never written to the
// site's public Blob store. Sending is done by api/_email.js (Zoho Mail, or
// FormSubmit until Zoho is set up).
import { refuseLarge, LIMITS as SIZE_LIMITS } from './_limits.js';
import { sendToStudio, addToList } from './_email.js';
import { allow } from './_ratelimit.js';
import { siteInfo } from './_config.js';

// Caps per internet address and per day (api/_ratelimit.js).
const LIMITS = {
  inquiry: { perIp: 5, perIpMs: 3600e3, total: 60, totalMs: 86400e3 },
  signup: { perIp: 3, perIpMs: 3600e3, total: 100, totalMs: 86400e3 },
};

// Same permissive shape the client checks: something@something.tld.
const EMAIL_RE = /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/;
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

import { refuseDuringRestore } from './_maintenance.js';

export default async function handler(req, res) {
  if (refuseDuringRestore(res)) return;
  if (req.method === 'POST' && refuseLarge(req, res, SIZE_LIMITS.small)) return;
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const body = req.body || {};
  const email = str(body.email, 254);
  // Honeypot: the form's hidden `company` field is empty for real people. A
  // filled one is almost certainly a bot — accept it silently (so the bot sees
  // success) without forwarding anything.
  const honeypot = str(body.company, 200);

  if (!EMAIL_RE.test(email)) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }
  if (honeypot) {
    res.status(200).json({ ok: true });
    return;
  }
  const kind = req.query && req.query.kind === 'inquiry' ? 'inquiry' : 'signup';
  if (!(await allow(req, kind, LIMITS[kind]))) {
    const email = (() => { try { return siteInfo().email; } catch { return ''; } })();
    res.status(429).json({ error: `We’ve had a lot of messages just now. Please try again later${email ? `, or email ${email}` : ''}.` });
    return;
  }

  if (req.query && req.query.kind === 'inquiry') {
    const name = str(body.name, 200);
    if (!name) {
      res.status(400).json({ error: 'Please fill in your name.' });
      return;
    }
    const sent = await sendToStudio(`Commission inquiry from ${name}`, {
      name,
      email,
      phone: str(body.phone, 60),
      message: str(body.message, 5000) || '(no message)',
    }, { replyTo: email });
    if (!sent) {
      res.status(502).json({ error: 'Could not send right now. Please email or call instead.' });
      return;
    }
    res.status(200).json({ ok: true });
    return;
  }

  // Mailing-list signup.
  let listed = false;
  try {
    ({ listed } = await addToList(email, { source: 'website signup' }));
  } catch (err) {
    console.error('Mailing list add failed:', err && err.message);
  }
  const told = await sendToStudio('New mailing-list signup', {
    email,
    list: listed ? 'Added to Zoho Campaigns (they confirm by email)' : 'Not on a list yet: add them by hand',
  });
  if (!listed && !told) {
    // Don't leak upstream detail to the visitor; the client shows a retry hint.
    res.status(502).json({ error: 'Could not add you right now. Please try again shortly.' });
    return;
  }
  res.status(200).json({ ok: true, confirm: listed });
}
