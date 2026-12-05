// Every email the site sends goes through here: sale and gift notices to the
// studio, commission inquiries, and mailing-list signups.
//
// Two jobs, each with a provider that can be swapped:
//
//   sendToStudio(subject, fields, { replyTo })
//     Zoho Mail over SMTP when ZOHO_SMTP_USER + ZOHO_SMTP_PASSWORD are set,
//     otherwise FormSubmit (how the site sent everything before). FormSubmit
//     delivers nothing until its one-time activation email has been clicked,
//     which is why Zoho is preferred once it's set up.
//
//   addToList(email, { name, source })
//     Zoho Campaigns when its four settings are set: the contact is added to
//     your list and Zoho sends its own confirm-your-subscription email and
//     handles unsubscribes. Without them, the signup is only emailed to the
//     studio, as before (no list is kept).
//
// Settings (Vercel → Settings → Environment Variables; the v2 Connections
// screen will fill these in for you):
//   ZOHO_SMTP_USER       the Zoho account that signs in to send. This is
//                        the site's contact email if that's its own mailbox,
//                        or the main account (e.g. you@yourmail.com) if
//                        the site's contact email is an alias on it.
//   ZOHO_SMTP_PASSWORD   a Zoho app password for that account (not your login)
//   ZOHO_SMTP_HOST       optional; smtppro.zoho.com for a domain address,
//                        smtp.zoho.com for a personal one (default: smtppro)
//   MAIL_FROM            optional; the address emails come from
//                        (default: the site's contact email). Zoho only allows an
//                        address the signed-in account owns or has as an alias.
//   STUDIO_EMAIL         optional; where notices go (default: the site's contact email)
//   ZOHO_CAMPAIGNS_CLIENT_ID, ZOHO_CAMPAIGNS_CLIENT_SECRET,
//   ZOHO_CAMPAIGNS_REFRESH_TOKEN, ZOHO_CAMPAIGNS_LIST_KEY
//   ZOHO_DC              optional data centre: com (default), eu, in, com.au…

// The studio's public address (owner's choice, 2026-11-27): emails come from
// it and notices land in it.
const STUDIO_ADDRESS = (() => { try { return siteInfo().email; } catch { return ''; } })();
const FORMSUBMIT = `https://formsubmit.co/ajax/${STUDIO_ADDRESS}`;
import { siteInfo } from './_config.js';
import { getSetting, zohoDc, isPreviewEnv } from './_settings.js';
// Settings come from Vercel or the admin's Connections screen (_settings.js).
const env = (k) => getSetting(k);

export async function mailProvider() {
  return (await env('ZOHO_SMTP_USER')) && (await env('ZOHO_SMTP_PASSWORD')) ? 'zoho' : 'formsubmit';
}
export async function listProvider() {
  const keys = ['ZOHO_CAMPAIGNS_CLIENT_ID', 'ZOHO_CAMPAIGNS_CLIENT_SECRET', 'ZOHO_CAMPAIGNS_REFRESH_TOKEN', 'ZOHO_CAMPAIGNS_LIST_KEY'];
  const vals = await Promise.all(keys.map(env));
  return vals.every(Boolean) ? 'zoho-campaigns' : 'none';
}

// One line per field, the way FormSubmit's "table" template read.
function asText(fields) {
  return Object.entries(fields || {})
    .filter(([, v]) => v !== undefined && v !== null && String(v) !== '')
    .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${String(v)}`)
    .join('\n');
}
// No line breaks in header values (subject, reply-to).
const oneLine = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 300);
const EMAIL_RE = /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/;

// A fresh transport each time: settings can change on the Connections screen.
export async function zohoTransport() {
  const { default: nodemailer } = await import('nodemailer');
  return nodemailer.createTransport({
    host: (await env('ZOHO_SMTP_HOST')) || 'smtppro.zoho.com',
    port: 465,
    secure: true,
    auth: { user: await env('ZOHO_SMTP_USER'), pass: await env('ZOHO_SMTP_PASSWORD') },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
}

/** Email the studio. Returns true when the provider accepted the message. */
export async function sendToStudio(subject, fields, { replyTo, toOwner = false, ownerOnly = false } = {}) {
  // From a preview copy, say so, so a test is never mistaken for a sale.
  if (isPreviewEnv()) subject = `[Preview] ${subject}`;
  if ((await mailProvider()) === 'zoho') {
    try {
      const t = await zohoTransport();
      const from = (await env('MAIL_FROM')) || STUDIO_ADDRESS;
      await t.sendMail({
        from: `"Studio website" <${from}>`,
        // toOwner: security notices also go to the address in js/config.js,
        // which can't be changed from the admin.
        // ownerOnly: sign-in codes and alerts go ONLY there, never to an
        // address that was typed into the admin.
        to: ownerOnly ? STUDIO_ADDRESS : [...new Set([(await env('STUDIO_EMAIL')) || STUDIO_ADDRESS, toOwner ? STUDIO_ADDRESS : ''].filter(Boolean))].join(', '),
        subject: oneLine(subject),
        text: asText(fields),
        ...(replyTo && EMAIL_RE.test(replyTo) ? { replyTo: oneLine(replyTo) } : {}),
      });
      return true;
    } catch (err) {
      console.error('Zoho SMTP send failed:', err && err.message);
      // Fall through to FormSubmit so a notice isn't lost while Zoho is misconfigured.
    }
  }
  try {
    // FormSubmit ties a form to the site it's sent from, and this request comes
    // from the server rather than a browser on the site, so say which site.
    const site = siteInfo().url;
    const res = await fetch(FORMSUBMIT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Origin: site, Referer: `${site}/` },
      body: JSON.stringify({ _subject: oneLine(subject), _template: 'table', ...(replyTo ? { _replyto: replyTo } : {}), ...fields }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// Zoho OAuth: trade the long-lived refresh token for a one-hour access token.
let cachedToken = { value: '', until: 0, for: '' };
export async function zohoAccessToken() {
  const refresh = await env('ZOHO_CAMPAIGNS_REFRESH_TOKEN');
  if (cachedToken.value && cachedToken.for === refresh && Date.now() < cachedToken.until) return cachedToken.value;
  const dc = zohoDc(await env('ZOHO_DC'));
  const params = new URLSearchParams({
    refresh_token: refresh,
    client_id: await env('ZOHO_CAMPAIGNS_CLIENT_ID'),
    client_secret: await env('ZOHO_CAMPAIGNS_CLIENT_SECRET'),
    grant_type: 'refresh_token',
  });
  const res = await fetch(`https://accounts.zoho.${dc}/oauth/v2/token?${params}`, { method: 'POST' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error(`Zoho sign-in failed: ${data.error || res.status}`);
  cachedToken = { value: data.access_token, for: refresh, until: Date.now() + Math.max(60, (Number(data.expires_in) || 3600) - 120) * 1000 };
  return cachedToken.value;
}

/**
 * Add someone to the mailing list. Returns { listed: boolean, provider }.
 * Zoho Campaigns sends the confirmation email itself (double opt-in), so a
 * person is only mailed after they confirm.
 */
export async function addToList(email, { name = '', source = 'website' } = {}) {
  // A preview never adds a real person to the real mailing list.
  if (isPreviewEnv()) return { listed: false, provider: 'preview' };
  if ((await listProvider()) !== 'zoho-campaigns') return { listed: false, provider: 'none' };
  const dc = zohoDc(await env('ZOHO_DC'));
  const token = await zohoAccessToken();
  const contact = { 'Contact Email': email };
  if (name) contact['First Name'] = oneLine(name).slice(0, 100);
  const params = new URLSearchParams({
    resfmt: 'JSON',
    listkey: await env('ZOHO_CAMPAIGNS_LIST_KEY'),
    contactinfo: JSON.stringify(contact),
    source: oneLine(source).slice(0, 50),
  });
  const res = await fetch(`https://campaigns.zoho.${dc}/api/v1.1/json/listsubscribe?${params}`, {
    method: 'POST',
    headers: { Authorization: `Zoho-oauthtoken ${token}` },
  });
  const data = await res.json().catch(() => ({}));
  const ok = res.ok && String(data.status || '').toLowerCase() === 'success';
  if (!ok) throw new Error(`Zoho Campaigns: ${data.message || data.status || res.status}`);
  return { listed: true, provider: 'zoho-campaigns' };
}
