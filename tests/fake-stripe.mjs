// A stand-in for the stripe package that records what the code asks Stripe
// to do. Nothing reaches Stripe. Loaded in place of the real package by
// tests/hooks.mjs.
export const calls = [];
export const state = { open: [] };
export function reset() { calls.length = 0; state.open = []; }
export default class Stripe {
  constructor(key) { this.key = key; }
  get checkout() {
    return { sessions: {
      list: async (args) => { calls.push(['sessions.list', args]); return { data: state.open }; },
      create: async (args) => { calls.push(['sessions.create', args]); return { id: 'cs_test_fake', url: 'https://checkout.stripe.test/fake' }; },
      expire: async (id) => { calls.push(['sessions.expire', id]); return {}; },
    } };
  }
}
