// A stand-in for the stripe package that records what the code asks Stripe
// to do. Nothing reaches Stripe. Loaded in place of the real package by
// tests/hooks.mjs.
//
// It keeps enough state to test money paths: Checkout Sessions (state.sessions,
// each with an embedded payment_intent object), PaymentIntents (looked up
// through their sessions or state.pis), refunds with Stripe's idempotency
// semantics (one refund per key, however often it's sent), metadata search
// for gift codes, and line items (state.lineItems[sessionId]).
export const calls = [];
export const state = { open: [], sessions: {}, pis: {}, refunds: [], lineItems: {} };
let n = 0;
export function reset() {
  calls.length = 0; state.open = []; state.sessions = {}; state.pis = {}; state.refunds = []; state.lineItems = {}; n = 0;
}

function piById(id) {
  if (state.pis[id]) return state.pis[id];
  for (const s of Object.values(state.sessions)) {
    if (s.payment_intent && typeof s.payment_intent === 'object' && s.payment_intent.id === id) return s.payment_intent;
  }
  return null;
}
const clone = (v) => JSON.parse(JSON.stringify(v));

export default class Stripe {
  constructor(key) { this.key = key; }
  get checkout() {
    return { sessions: {
      // Not async: like Stripe's, the result is both awaitable and (for the
      // completed-sessions listing) async-iterable.
      list: (args) => {
        calls.push(['sessions.list', args]);
        if (args && args.payment_intent) return Promise.resolve({ data: Object.values(state.sessions).filter((s) => s.payment_intent && s.payment_intent.id === args.payment_intent) });
        if (args && args.status === 'complete') {
          const c = args.created || {};
          const data = Object.values(state.sessions)
            .filter((s) => (s.status || 'complete') === 'complete')
            .filter((s) => (c.gte === undefined || s.created >= c.gte) && (c.lt === undefined || s.created < c.lt))
            .map(clone);
          // Like Stripe's list: awaitable for one page, or async-iterable
          // for auto-pagination (for await ... of).
          const page = { data, has_more: false };
          return { then: (ok, no) => Promise.resolve(page).then(ok, no), [Symbol.asyncIterator]: async function* () { yield* data; } };
        }
        return Promise.resolve({ data: state.open });
      },
      create: async (args, opts) => {
        calls.push(['sessions.create', args, opts]);
        n += 1;
        const id = n === 1 ? 'cs_test_fake' : `cs_test_fake${n}`;
        return { id, url: n === 1 ? 'https://checkout.stripe.test/fake' : `https://checkout.stripe.test/fake${n}`, expires_at: args.expires_at };
      },
      expire: async (id) => { calls.push(['sessions.expire', id]); return {}; },
      retrieve: async (id) => { calls.push(['sessions.retrieve', id]); const s = state.sessions[id]; if (!s) throw new Error('No such checkout.session'); return s; },
      listLineItems: async (id) => { calls.push(['sessions.listLineItems', id]); return { data: state.lineItems[id] || [] }; },
    } };
  }
  get webhooks() {
    // Signature checking is Stripe's code; here any event is taken as signed.
    return { constructEvent: (raw) => JSON.parse(Buffer.from(raw).toString('utf8')) };
  }
  get paymentIntents() {
    return {
      retrieve: async (id) => {
        calls.push(['paymentIntents.retrieve', id]);
        const pi = piById(id);
        if (!pi) throw new Error('No such payment_intent');
        return clone(pi);
      },
      update: async (id, args) => {
        calls.push(['paymentIntents.update', id, args]);
        const pi = piById(id);
        if (pi) pi.metadata = { ...(pi.metadata || {}), ...(args.metadata || {}) };
        return { id };
      },
      search: async ({ query }) => {
        calls.push(['paymentIntents.search', query]);
        const m = /metadata\['(\w+)'\]:'([^']+)'/.exec(query);
        const all = [...Object.values(state.pis), ...Object.values(state.sessions).map((s) => s.payment_intent).filter((p) => p && typeof p === 'object')];
        return { data: m ? all.filter((p) => p.metadata && p.metadata[m[1]] === m[2]).map(clone) : [] };
      },
    };
  }
  get refunds() {
    return {
      create: async (args, opts = {}) => {
        calls.push(['refunds.create', args, opts]);
        const key = opts.idempotencyKey;
        const prior = key && state.refunds.find((r) => r.key === key);
        if (prior) return prior.refund; // Stripe returns the first result for a repeated key
        const refund = { id: `re_${state.refunds.length + 1}`, payment_intent: args.payment_intent, amount: args.amount };
        state.refunds.push({ key, refund });
        return refund;
      },
    };
  }
}
