// A stand-in for the stripe package that records what the code asks Stripe
// to do. Nothing reaches Stripe. Loaded in place of the real package by
// tests/hooks.mjs.
export const calls = [];
export const state = { open: [], sessions: {} };
export function reset() { calls.length = 0; state.open = []; state.sessions = {}; }
export default class Stripe {
  constructor(key) { this.key = key; }
  get checkout() {
    return { sessions: {
      list: async (args) => {
        calls.push(['sessions.list', args]);
        if (args && args.payment_intent) return { data: Object.values(state.sessions).filter((s) => s.payment_intent && s.payment_intent.id === args.payment_intent) };
        return { data: state.open };
      },
      create: async (args) => { calls.push(['sessions.create', args]); return { id: 'cs_test_fake', url: 'https://checkout.stripe.test/fake' }; },
      expire: async (id) => { calls.push(['sessions.expire', id]); return {}; },
      retrieve: async (id) => { calls.push(['sessions.retrieve', id]); const s = state.sessions[id]; if (!s) throw new Error('No such checkout.session'); return s; },
    } };
  }
  get webhooks() {
    // Signature checking is Stripe's code; here any event is taken as signed.
    return { constructEvent: (raw) => JSON.parse(Buffer.from(raw).toString('utf8')) };
  }
  get paymentIntents() {
    return {
      update: async (id, args) => {
        calls.push(['paymentIntents.update', id, args]);
        for (const s of Object.values(state.sessions)) {
          if (s.payment_intent && s.payment_intent.id === id) s.payment_intent.metadata = { ...(s.payment_intent.metadata || {}), ...(args.metadata || {}) };
        }
        return { id };
      },
    };
  }
}
