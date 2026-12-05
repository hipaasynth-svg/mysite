// Sign-in, the ONE place the admin password is accepted. POST, JSON body:
//
//   { password, code }            sign in
//     → owner:  { ok, role: 'owner', token }  (12-hour session, api/_session.js)
//     → before two-step sign-in is set up: { ok, role: 'enroll', token }, a
//       30-minute session that can only set it up
//     → a helper's key as the password: { ok, role: 'helper', name, prices }
//   { action: 'enroll-start' }    (enroll session) a secret to scan, and an
//                                 8-digit setup code emailed to the owner
//   { action: 'enroll-finish', setupCode, code }  (enroll session) turn it on;
//                                 returns 10 recovery codes, shown once
//   { action: 'check' }           which session this browser holds
//   { action: 'signout-everywhere' }  (owner) end every session on every device
//
// Every wrong password, two-step code, recovery code or setup code counts
// toward the lockout (api/_lockout.js). The answer never says which part was
// wrong.
import { refuseLarge, LIMITS } from './_limits.js';
import { whoIs, enrolmentSession, matchesAdminPassword, passwordTooShort, MIN_PASSWORD_LENGTH } from './_auth.js';
import { lockedFor, lockReason, recordFailure, clearFailures, ipOf, rememberOwnerAddress } from './_lockout.js';
import { logHelper, helperForKey, looksLikeHelperKey } from './_helpers.js';
import { issueSession } from './_session.js';
import { readState, isEnrolled, checkSecondStep, startEnrolment, finishEnrolment, signOutEverywhere } from './_twofactor.js';
import { sendToStudio } from './_email.js';
import { siteInfo } from './_config.js';

const WRONG = 'That password or code isn’t right.';
// Sign-in says which part failed. Every wrong password still counts toward
// the lockout, so knowing the password was right only helps someone who
// already has it, and the app code still stands in their way.
// With two-step sign-in on, a failure never says WHICH part was wrong
// (review 2026-12-05): otherwise a stolen-password guess could be confirmed
// without the phone. Before two-step is set up the password is the only
// factor, so saying it was wrong reveals nothing more.
const WRONG_PASSWORD = 'That password isn’t right. It must match ADMIN_PASSWORD in Vercel exactly (capitals count). Pasting it is safest.';
const NEED_CODE = 'Type your password AND the 6-digit code from your authenticator app (or a recovery code), then press Enter.';
const WRONG_BOTH = 'That password and code don’t match. Check both: the password exactly as in Vercel, and the newest 6-digit code from your app.';
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

async function tellOwner(subject, what, req) {
  return sendToStudio(subject, {
    What_happened: what,
    When: new Date().toISOString(),
    From_address: ipOf(req),
    If_this_wasnt_you: 'Change ADMIN_PASSWORD in Vercel (Settings → Environment Variables), Redeploy, and sign in again.',
  }, { toOwner: true, ownerOnly: true }).catch(() => false);
}

const maskEmail = (e) => {
  const [u, d] = String(e || '').split('@');
  return u && d ? `${u.slice(0, 2)}${'•'.repeat(Math.max(1, u.length - 2))}@${d}` : '';
};

export default async function handler(req, res) {
  if (req.method === 'POST' && refuseLarge(req, res, LIMITS.small)) return;
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'private, no-store');
  const body = req.body || {};
  const action = str(body.action, 40) || 'signin';

  const locked = await lockedFor(req);
  if (locked && lockReason() === 'storage') {
    res.status(503).json({ ok: false, locked: true, error: 'Sign-in is paused for a minute: the site can’t reach its storage to check sign-in attempts. Try again shortly.' });
    return;
  }
  if (locked) {
    const minutes = Math.ceil(locked / 60000);
    res.status(429).json({ ok: false, locked: true, minutes, error: `Too many wrong tries. Sign-in is paused for about ${minutes} minutes.` });
    return;
  }

  if (action === 'check') {
    const who = await whoIs(req);
    if (who && who.role === 'owner') { res.status(200).json({ ok: true, role: 'owner' }); return; }
    if (who && who.role === 'helper') { res.status(200).json({ ok: true, role: 'helper', name: who.name, prices: who.prices }); return; }
    if (enrolmentSession(req)) { res.status(200).json({ ok: true, role: 'enroll' }); return; }
    res.status(401).json({ ok: false });
    return;
  }

  if (action === 'signout-everywhere') {
    const who = await whoIs(req);
    if (!who || who.role !== 'owner') { res.status(401).json({ ok: false }); return; }
    await signOutEverywhere();
    res.status(200).json({ ok: true });
    return;
  }

  if (action === 'enroll-start' || action === 'enroll-finish') {
    if (!enrolmentSession(req)) { res.status(401).json({ ok: false, error: 'Your sign-in ran out. Sign in again with your password.' }); return; }
    const site = siteInfo();
    if (action === 'enroll-start') {
      const r = await startEnrolment({ issuer: site.name || 'My site', account: site.email || 'owner' });
      let emailed = false;
      if (r.codeIsNew && site.email) {
        emailed = await sendToStudio('Your setup code for two-step sign-in', {
          Setup_code: r.code,
          Works_for: '15 minutes',
          Where: 'Type it on your site’s admin page, under “Turn on two-step sign-in”.',
          If_this_wasnt_you: 'Someone has your admin password. Change ADMIN_PASSWORD in Vercel now and Redeploy.',
        }, { toOwner: true, ownerOnly: true }).catch(() => false);
      }
      res.status(200).json({
        ok: true, secret: r.secret, uri: r.uri,
        emailedTo: site.email && (emailed || !r.codeIsNew) ? maskEmail(site.email) : '',
        envCode: Boolean(String(process.env.TOTP_SETUP_CODE || '').trim()),
      });
      return;
    }
    const r = await finishEnrolment(str(body.setupCode, 64), str(body.code, 20));
    if (!r.ok) {
      await recordFailure(req);
      const msg = r.why === 'setup' ? 'That setup code isn’t right, or it has run out. Check the newest email, or start again for a new code.'
        : r.why === 'app' ? 'That 6-digit code from the app didn’t match. Wait for the next one and type it quickly.'
          : 'This setup took too long. Start again.';
      res.status(400).json({ ok: false, why: r.why, error: msg });
      return;
    }
    await clearFailures(req);
    await rememberOwnerAddress(req);
    await tellOwner('Two-step sign-in is now on for your site', 'Two-step sign-in was turned on. From now on, signing in needs your password and a code from your authenticator app.', req);
    const s = issueSession('owner');
    res.status(200).json({ ok: true, role: 'owner', token: s.token, recoveryCodes: r.recoveryCodes });
    return;
  }

  // ---- sign in
  const password = str(body.password, 500) || str(req.headers && req.headers['x-admin-password'], 500);
  if (!password) { res.status(401).json({ ok: false, error: WRONG }); return; }

  // A helper's key goes in the password box.
  if (looksLikeHelperKey(password)) {
    const helper = await helperForKey(password);
    if (!helper) { await recordFailure(req); res.status(401).json({ ok: false, error: WRONG }); return; }
    await clearFailures(req);
    await logHelper(helper, 'Signed in', { signIn: true });
    res.status(200).json({ ok: true, role: 'helper', name: helper.name, prices: helper.prices });
    return;
  }

  if (!process.env.ADMIN_PASSWORD) { res.status(401).json({ ok: false, error: WRONG }); return; }
  if (passwordTooShort()) {
    res.status(403).json({
      ok: false, weakPassword: true,
      error: `Your admin password is too short to keep the site safe. In Vercel, open Settings → Environment Variables, change ADMIN_PASSWORD to at least ${MIN_PASSWORD_LENGTH} characters (a few unrelated words in a row works well), then Redeploy and sign in with the new one.`,
    });
    return;
  }
  let state;
  try { state = await readState(); } catch {
    // Can't tell whether two-step is on: never fall back to password-only.
    res.status(503).json({ ok: false, error: 'Sign-in can’t check your two-step setting right now. Try again in a minute.' });
    return;
  }
  const enrolled = isEnrolled(state);
  const code = str(body.code, 40).trim();
  if (enrolled && !code) {
    // Asked for both, whatever the password was: the answer is the same for
    // a right and a wrong password, so it reveals nothing and isn't counted.
    res.status(401).json({ ok: false, needCode: true, error: NEED_CODE });
    return;
  }
  if (!matchesAdminPassword(password)) {
    await recordFailure(req);
    res.status(401).json(enrolled ? { ok: false, needCode: true, error: WRONG_BOTH } : { ok: false, error: WRONG_PASSWORD });
    return;
  }

  if (!enrolled) {
    // Right password, no two-step yet: a session that can ONLY set it up.
    const s = issueSession('enroll');
    res.status(200).json({ ok: true, role: 'enroll', token: s.token });
    return;
  }

  const step = await checkSecondStep(code);
  if (!step.ok) {
    await recordFailure(req);
    res.status(401).json({ ok: false, needCode: true, error: WRONG_BOTH });
    return;
  }
  await clearFailures(req);
  await rememberOwnerAddress(req);
  if (step.via === 'recovery') {
    await tellOwner('A recovery code was used to sign in', `Someone signed in to your site with one of your recovery codes. ${step.left} left. If you've lost your phone, set up the app again from the Setup screen.`, req);
  }
  const s = issueSession('owner');
  res.status(200).json({ ok: true, role: 'owner', token: s.token, ...(step.via === 'recovery' ? { recoveryLeft: step.left } : {}) });
}
