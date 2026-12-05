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
import crypto from 'node:crypto';
import { readSealed, updateSealed } from './_sealed.js';

const LEASE_MS = 5 * 60 * 1000;
const fileFor = (pieceId) => `sale-${String(pieceId).replace(/[^\w-]/g, '').slice(0, 64)}`;

/** The current claim for a piece's round, or null. */
export async function saleClaim(pieceId, round = 0) {
  const all = await readSealed(fileFor(pieceId));
  return (all && all[String(round)]) || null;
}

// A payment that failed for good (async_payment_failed, or a PaymentIntent
// canceled / requires_payment_method) is remembered per piece, so an event
// arriving late or out of order (a "completed" after the "failed") can never
// reserve the piece again for it.
const FAILED = '_failed';
const MAX_FAILED = 100;

/**
 * Claim an original for `payer`:
 *   { pi, session, pending }       an online payment, or
 *   { manual: true, token, by }    a by-hand Sold mark; `token` is unique to
 *                                  the operation that took it (releaseManualSale).
 * opts.legacySold: the piece is ALREADY Sold in this round but has no claim
 *   (sold before claims existed). Then only the historical winner
 *   (opts.historicWinner: its PaymentIntent was stamped original_sale=won by
 *   the old code) gets the claim; anyone else finds a 'legacy' claim and loses.
 * Returns { won, claim }.
 */
export async function claimSale(pieceId, round, payer, { legacySold = false, historicWinner = false } = {}) {
  const k = String(round || 0);
  if (payer.manual && !payer.token) throw new Error('A by-hand sale claim needs its own token.');
  let claim = null;
  await updateSealed(fileFor(pieceId), (cur) => {
    claim = null; // reset on every run: a lost race re-runs this function
    const all = cur && typeof cur === 'object' ? cur : {};
    if (payer.pi && Array.isArray(all[FAILED]) && all[FAILED].includes(payer.pi)) { claim = { failed: true }; return undefined; }
    if (all[k] && (all[k].pi || all[k].manual || all[k].legacy)) { claim = all[k]; return undefined; }
    if (legacySold && !historicWinner) {
      claim = { legacy: true, at: new Date().toISOString() };
    } else {
      claim = { ...payer, at: new Date().toISOString() };
    }
    return { ...all, [k]: claim };
  }, { tries: 8 });
  const won = Boolean(claim && (payer.pi ? claim.pi === payer.pi : (payer.manual && claim.manual && claim.token === payer.token)));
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

/**
 * Release a claim only if `pi` holds it. With { failed: true } the payment is
 * also remembered as failed for good (even if it held nothing), so a late
 * event can't claim for it again. Returns true when a claim was released.
 */
export async function releaseSale(pieceId, round, pi, { failed = false } = {}) {
  const k = String(round || 0);
  let released = false;
  await updateSealed(fileFor(pieceId), (cur) => {
    released = false; // reset on every run: a lost race re-runs this function
    const all = cur && typeof cur === 'object' ? cur : {};
    const holds = all[k] && all[k].pi === pi;
    const known = Array.isArray(all[FAILED]) && all[FAILED].includes(pi);
    if (!holds && (!failed || known)) return undefined;
    const next = { ...all };
    if (holds) { delete next[k]; released = true; }
    if (failed && !known) next[FAILED] = [...(all[FAILED] || []), pi].slice(-MAX_FAILED);
    return next;
  }, { tries: 8 });
  return released;
}

/** Release a by-hand claim, only the one this operation took (its token). */
export async function releaseManualSale(pieceId, round, token) {
  const k = String(round || 0);
  if (!token) return false;
  let released = false;
  await updateSealed(fileFor(pieceId), (cur) => {
    released = false;
    if (!cur || !cur[k] || !cur[k].manual || cur[k].pi || cur[k].token !== token) return undefined;
    const next = { ...cur };
    delete next[k];
    released = true;
    return next;
  }, { tries: 8 });
  return released;
}

// Leases are FENCED: beginOnce returns a token unique to that caller, and
// finishOnce / abandonOnce act only for the caller still holding it. A worker
// that stalled past LEASE_MS and was taken over can't then mark the new
// worker's job done, or free its lease for a third.

/** A token for exactly one caller until finishOnce(key, token), or until the lease runs out; else false. */
export async function beginOnce(key) {
  let mine = false;
  const token = crypto.randomBytes(12).toString('hex');
  await updateSealed(`once-${key}`, (cur) => {
    mine = false; // reset on every run: a lost race re-runs this function
    const now = Date.now();
    if (cur && (cur.done || now - (cur.started || 0) < LEASE_MS)) return undefined;
    mine = true;
    return { started: now, done: false, token };
  }, { tries: 8 });
  return mine ? token : false;
}

/** Mark the job done; only the lease holder can. Returns true when it did. */
export async function finishOnce(key, token) {
  let ok = false;
  await updateSealed(`once-${key}`, (cur) => {
    ok = false;
    if (!cur || cur.done || !token || cur.token !== token) return undefined;
    ok = true;
    return { ...cur, done: true, finished: Date.now() };
  }, { tries: 8 });
  return ok;
}

/** Let a failed attempt be retried right away; only the lease holder can. */
export async function abandonOnce(key, token) {
  await updateSealed(`once-${key}`, (cur) => (cur && !cur.done && token && cur.token === token ? { ...cur, started: 0, token: '' } : undefined), { tries: 8 });
}
