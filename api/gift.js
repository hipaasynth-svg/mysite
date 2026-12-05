// Gift certificates — one route for everything (Vercel's Hobby plan caps a
// project at 12 serverless functions, so this deliberately isn't split up).
//
//   POST { action: "checkout", amount, to, from, message }   (public)
//        → starts Stripe Checkout for a gift certificate of `amount` dollars
//          and returns { url }. Amount limits come from js/config.js
//          (giftCertificates.min / max) and are enforced HERE, server-side.
//   GET  ?session_id=cs_…                                      (public)
//        → after checkout: verifies payment with Stripe and returns the
//          certificate (code, amount, to/from/message) for /gift to display.
//   POST { action: "lookup", code }                            (admin)
//   POST { action: "redeem", code, amount, note }              (admin)
//        → check a code's balance / record that some of it was used.
//
// Needs STRIPE_SECRET_KEY (same as the art store). Optional GIFT_CODE_SECRET
// keys the code generator; without it the Stripe key is used.
import { refuseLarge, LIMITS } from './_limits.js';
import { trustedOrigin } from './_origin.js';
import { installTags } from './_install.js';
import Stripe from 'stripe';
import { isOwner } from './_auth.js';
import { loadConfig, siteInfo } from './_config.js';
import { giftSettings, stampGift, findByCode, redeem, normalizeCode } from './_gift.js';
import { getSetting } from './_settings.js';

const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

// Never from request headers: see api/_origin.js.
const originOf = (req) => trustedOrigin(req);

async function startCheckout(stripe, req, res, body) {
  // Honeypot: real people never fill the hidden "company" field.
  if (clean(body.company, 100)) { res.status(400).json({ error: 'Could not start checkout.' }); return; }

  const { min, max } = giftSettings(loadConfig());
  const dollars = Number(String(body.amount ?? '').replace(/[^0-9.]/g, ''));
  const cents = Math.round(dollars * 100);
  if (!Number.isFinite(dollars) || cents < min * 100 || cents > max * 100) {
    res.status(400).json({ error: `Please choose an amount between $${min} and $${max.toLocaleString('en-US')}.` });
    return;
  }
  if (cents % 100 !== 0) {
    res.status(400).json({ error: 'Please use a whole-dollar amount.' });
    return;
  }

  const to = clean(body.to, 80);
  const from = clean(body.from, 80);
  const message = clean(body.message, 300);
  const amountLabel = `$${(cents / 100).toLocaleString('en-US')}`;
  // Stripe treats an empty metadata value as "unset", so leave blanks out.
  const metadata = Object.fromEntries(Object.entries({
    ...(await installTags()), kind: 'gift', to, from, message, amount_cents: String(cents),
  }).filter(([, v]) => v));
  const origin = originOf(req);

  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    line_items: [{
      quantity: 1,
      price_data: {
        currency: 'usd',
        unit_amount: cents,
        product_data: {
          name: `Gift Certificate — ${amountLabel}`,
          description: `Toward original art by ${siteInfo().name}${to ? ` · For ${to}` : ''}. Digital certificate shown right after payment; no expiration.`,
        },
      },
    }],
    // Tagged so the webhook (which this Stripe account shares with other
    // sites) knows this is a this site's gift certificate, and so the
    // details show on the payment in the Stripe Dashboard.
    metadata,
    payment_intent_data: {
      description: `Gift certificate ${amountLabel}${to ? ` for ${to}` : ''}`,
      metadata,
    },
    success_url: `${origin}/gift?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/gift?canceled=1`,
  });
  res.status(200).json({ url: session.url });
}

import { refuseDuringRestore } from './_maintenance.js';

export default async function handler(req, res) {
  if (refuseDuringRestore(res)) return;
  if (req.method === 'POST' && refuseLarge(req, res, LIMITS.small)) return;
  const secret = await getSetting('STRIPE_SECRET_KEY');
  if (!secret) {
    res.status(501).json({ error: 'Gift certificates are not set up yet (missing STRIPE_SECRET_KEY).' });
    return;
  }
  const stripe = new Stripe(secret);
  res.setHeader('Cache-Control', 'no-store');

  try {
    if (req.method === 'GET') {
      const sessionId = clean(req.query && req.query.session_id, 255);
      if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)) {
        res.status(400).json({ error: 'Missing or invalid session.' });
        return;
      }
      const cert = await stampGift(stripe, sessionId);
      if (!cert) { res.status(404).json({ error: 'Gift certificate not found.' }); return; }
      // The buyer's email stays private; everything else is on the certificate.
      const { buyerEmail, ...publicCert } = cert;
      res.status(200).json(publicCert);
      return;
    }

    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }

    const body = req.body || {};
    if (body.action === 'checkout') {
      await startCheckout(stripe, req, res, body);
      return;
    }

    if (body.action === 'lookup' || body.action === 'redeem') {
      if (!(await isOwner(req))) { res.status(401).json({ error: 'Unauthorized' }); return; }
      const code = normalizeCode(body.code);
      if (!code) { res.status(400).json({ error: 'That doesn’t look like a gift code (format CC-XXXX-XXXX-XXXX).' }); return; }
      if (body.action === 'lookup') {
        const cert = await findByCode(stripe, code);
        if (!cert) {
          res.status(404).json({ error: 'No gift certificate found with that code. (A certificate bought in the last minute can take a moment to appear.)' });
          return;
        }
        res.status(200).json(cert);
        return;
      }
      const amount = Math.round(Number(String(body.amount ?? '').replace(/[^0-9.]/g, '')) * 100);
      try {
        const updated = await redeem(stripe, code, amount, clean(body.note, 60), clean(body.requestId, 64));
        res.status(200).json(updated);
      } catch (err) {
        res.status(400).json({ error: String((err && err.message) || err) });
      }
      return;
    }

    res.status(400).json({ error: 'Unknown action.' });
  } catch (err) {
    res.status(500).json({ error: 'Something went wrong with Stripe. Please try again.', detail: String((err && err.message) || err) });
  }
}
