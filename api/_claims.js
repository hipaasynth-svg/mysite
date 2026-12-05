// Durable "exactly one wins" records, kept in the encrypted store and taken
// with a single conditional write (updateSealed), so they hold across
// serverless instances, retries and simultaneous webhook deliveries. An
// in-memory lock would not: every request may run on a different instance.
//
//   claimSale(pieceId, round, payer)  — which payment bought an original in a
//       given listing round. The first to write wins; every later caller
//       (including the winner's own retries) reads back the same winner.
//   releaseSale(pieceId, round, payer) — undo a claim this payer holds (a
//       delayed payment that failed), so the piece can be sold again.
//   beginOnce(key) / finishOnce(key)  — at-least-once, at-most-once-at-a-time
//       side effects (an email): beginOnce returns true for exactly one
//       caller; a caller that never finished is taken over after LEASE_MS.
import { readSealed, updateSealed } from './_sealed.js';

const LEASE_MS = 5 * 60 * 1000;
const fileFor = (pieceId) => `sale-${String(pieceId).replace(/[^\w-]/g, '').slice(0, 64)}`;

/** The current claim for a piece's round, or null. */
export async function saleClaim(pieceId, round = 0) {
  const all = await readSealed(fileFor(pieceId));
  return (all && all[String(round)]) || null;
}

/**
 * Claim an original for `payer` ({ pi, session, manual, pending }).
 * Returns { won, claim } where claim is the winning record.
 */
export async function claimSale(pieceId, round, payer) {
  const k = String(round || 0);
  let claim = null;
  await updateSealed(fileFor(pieceId), (cur) => {
    const all = cur && typeof cur === 'object' ? cur : {};
    if (all[k] && (all[k].pi || all[k].manual)) { claim = all[k]; return undefined; }
    claim = { ...payer, at: new Date().toISOString() };
    return { ...all, [k]: claim };
  }, { tries: 8 });
  const won = Boolean(claim && ((payer.pi && claim.pi === payer.pi) || (payer.manual && claim.manual && !claim.pi)));
  return { won, claim };
}

/** Change fields of the claim `payer` holds (e.g. pending → paid). */
export async function updateSaleClaim(pieceId, round, pi, fields) {
  const k = String(round || 0);
  await updateSealed(fileFor(pieceId), (cur) => {
    if (!cur || !cur[k] || cur[k].pi !== pi) return undefined;
    return { ...cur, [k]: { ...cur[k], ...fields } };
  }, { tries: 8 });
}

/** Release a claim only if `pi` holds it. Returns true when released. */
export async function releaseSale(pieceId, round, pi) {
  const k = String(round || 0);
  let released = false;
  await updateSealed(fileFor(pieceId), (cur) => {
    released = false; // reset on every run: a lost race re-runs this function
    if (!cur || !cur[k] || cur[k].pi !== pi) return undefined;
    const next = { ...cur };
    delete next[k];
    released = true;
    return next;
  }, { tries: 8 });
  return released;
}

/** Release a by-hand (manual) claim, e.g. when the save that took it failed. */
export async function releaseManualSale(pieceId, round) {
  const k = String(round || 0);
  await updateSealed(fileFor(pieceId), (cur) => {
    if (!cur || !cur[k] || !cur[k].manual || cur[k].pi) return undefined;
    const next = { ...cur };
    delete next[k];
    return next;
  }, { tries: 8 });
}

/** True for exactly one caller until finishOnce(key), or until the lease runs out. */
export async function beginOnce(key) {
  let mine = false;
  await updateSealed(`once-${key}`, (cur) => {
    mine = false; // reset on every run: a lost race re-runs this function
    const now = Date.now();
    if (cur && (cur.done || now - (cur.started || 0) < LEASE_MS)) return undefined;
    mine = true;
    return { started: now, done: false };
  }, { tries: 8 });
  return mine;
}

export async function finishOnce(key) {
  await updateSealed(`once-${key}`, (cur) => ({ ...(cur || {}), done: true, finished: Date.now() }), { tries: 8 });
}

/** Let a failed attempt be retried right away instead of after the lease. */
export async function abandonOnce(key) {
  await updateSealed(`once-${key}`, (cur) => (cur && !cur.done ? { ...cur, started: 0 } : undefined), { tries: 8 });
}
