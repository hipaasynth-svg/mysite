// What each piece cost and made. Expected values worked out by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
const OPS = await import('../api/_studio-ops.js');
const A = await import('../api/_agent.js');

const vault = {
  budget: { hourlyRate: 20 },
  supplies: [
    { id: 'canvas', name: 'Canvas 16x20', unitCost: 18, onHand: 4 },
    { id: 'paint', name: 'Acrylic tube', unitCost: 9.5, onHand: 10 },
  ],
  pieceCosts: {
    fox: { materials: [{ supply: 'canvas', qty: 1 }, { supply: 'paint', qty: 3 }], hours: 6, other: 12 },
    owl: { materials: [{ supply: 'canvas', qty: 1 }], hours: 2, other: 0 },
    cheap: { materials: [{ supply: 'canvas', qty: 2 }], hours: 0, other: 0 },
    gone: { materials: [{ supply: 'deleted-one', qty: 5 }], hours: 0, other: 0 },
  },
};
const manifest = {
  paintings: [
    { id: 'fox', title: 'Fox', price: '308', status: 'available' },
    { id: 'owl', title: 'Owl', price: '$560', status: 'sold' },
    { id: 'cheap', title: 'Cheap', price: '20', status: 'available' },
    { id: 'blank', title: 'Blank', price: '100', status: 'available' },
    { id: 'gone', title: 'Gone', price: '100', status: 'available' },
  ],
  sculptures: [],
};
// Owl sold for $560 + $39.20 tax = 59920 cents; Stripe kept 2.9% + 30c of the total.
const sales = { sales: [{ pieceId: 'owl', kind: 'original', total: 59920, tax: 3920, net: 59920 - Math.round(59920 * 0.029 + 30) }] };

const e = OPS.pieceEconomics(vault, manifest, sales);
const by = Object.fromEntries(e.pieces.map((p) => [p.id, p]));

test('cost = supplies used × their cost + other costs', () => {
  assert.equal(by.fox.materialsCost, 46.5);   // 18 + 3 × 9.5
  assert.equal(by.fox.cost, 58.5);            // + 12 other
  assert.equal(by.fox.time, 120);             // 6h × $20
});

test('before a sale: price − estimated card fee − cost', () => {
  assert.equal(by.fox.fee, 9.23);             // 308 × 2.9% + 0.30 = 9.232
  assert.equal(by.fox.atPrice, 240.27);       // 308 − 9.23 − 58.5
  assert.equal(by.fox.atPriceAfterTime, 120.27);
  assert.equal(by.fox.marginPct, 78);         // 240.27 / 308 = 78.0%
});

test('after a sale: what Stripe actually paid, less sales tax, less cost', () => {
  // net = 59920 − 1768 = 58152 cents; less 3920 tax = 54232 → $542.32
  assert.equal(by.owl.received, 542.32);
  assert.equal(by.owl.profit, 524.32);        // − 18 canvas
  assert.equal(by.owl.profitAfterTime, 484.32); // − 2h × $20
  assert.equal(e.totals.profit, 524.32);
});

test('priced below cost is caught, and alerts', () => {
  assert.equal(by.cheap.underCost, true);     // 20 − 0.88 − 36 < 0
  const alerts = OPS.buildAlerts({ vault: OPS.cleanVault(vault), checks: [], manifest });
  assert.ok(alerts.some((a) => a.section === 'costs' && /Cheap/.test(a.text)));
  assert.ok(!alerts.some((a) => a.section === 'costs' && /Fox/.test(a.text)));
});

test('untracked pieces are counted, not guessed', () => {
  assert.equal(by.blank.tracked, false);
  assert.equal(e.totals.untracked, 1);
  assert.equal(by.gone.cost, 0);
  assert.deepEqual(by.gone.missing, ['deleted-one']);
});

test('cost tied up in unsold work', () => {
  assert.equal(e.totals.inStock, 94.5);       // fox 58.5 + cheap 36 + blank 0 + gone 0
});

test('costs are private records, cleaned like the rest', () => {
  const c = OPS.cleanVault({ pieceCosts: { ok: { materials: [{ supply: 'a', qty: -3 }], hours: 'x' }, 'bad id!': {} } });
  assert.deepEqual(Object.keys(c.pieceCosts), ['ok']);
  assert.equal(c.pieceCosts.ok.materials[0].qty, 0);
  assert.equal(c.pieceCosts.ok.hours, 0);
});

test('the assistant sees costs and profit', () => {
  const d = A.buildAgentData({ vault: OPS.cleanVault(vault), alerts: [], sales: '', economics: e });
  assert.match(d, /profit \$524\.32, \$484\.32 after paying the owner \$20\/hour/);
  assert.match(d, /Cheap \(available\) cost \$36\.00.*BELOW COST/);
});
