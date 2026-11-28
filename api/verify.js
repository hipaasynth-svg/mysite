// Lets the admin page check a password before showing the dashboard,
// without exposing whether ADMIN_PASSWORD is set at all to the public.
// Says who signed in: the owner, or a helper (api/_helpers.js) and what
// they're allowed to change, so the page shows them only their screens.
import { whoIs } from './_auth.js';
import { lockedFor } from './_lockout.js';
import { logHelper } from './_helpers.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'private, no-store');
  const who = await whoIs(req);
  if (!who) {
    const left = await lockedFor(req);
    if (left) {
      res.status(429).json({ ok: false, locked: true, minutes: Math.ceil(left / 60000) });
      return;
    }
    res.status(401).json({ ok: false });
    return;
  }
  if (who.role === 'helper') {
    await logHelper(who, 'Signed in', { signIn: true });
    res.status(200).json({ ok: true, role: 'helper', name: who.name, prices: who.prices });
    return;
  }
  res.status(200).json({ ok: true, role: 'owner' });
}
