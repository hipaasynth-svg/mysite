// Margin check for prints and digital downloads (js/config.js → prints).
//
//   npm run print-margins
//
// The rule: at least 40% gross
// margin after the supplier's cost and Stripe's card fee, with shipping
// charged to the buyer at Printful's real cost. The fee is taken on the whole
// charge, shipping included, because Stripe takes it on the whole charge.
//
// It also prints the margin at a buy-now-pay-later fee (Klarna is on in the
// Stripe account and costs roughly double a card) so the worst case is
// visible. Exits 1 if any product is under the floor at the card fee.
import fs from 'node:fs';

const FLOOR = 0.40;
const CARD = { pct: 0.029, fixed: 0.30 };
const BNPL = { pct: 0.0599, fixed: 0.30 };

const src = fs.readFileSync(new URL('../js/config.js', import.meta.url), 'utf8');
const win = {};
new Function('window', src)(win);
const prints = (win.SITE_CONFIG && win.SITE_CONFIG.prints) || {};

function margin(price, cost, shipping, fee) {
  const charge = price + shipping;
  const net = charge - (charge * fee.pct + fee.fixed) - cost - shipping;
  return net / price;
}

// Smallest whole-dollar price that clears the floor at the card fee.
function needs(cost, shipping) {
  for (let p = 1; p < 10000; p += 1) if (margin(p, cost, shipping, CARD) >= FLOOR) return p;
  return null;
}

const rows = [
  ...(prints.products || []).map((p) => ({ name: p.label, price: p.price, cost: p.costUsd, ship: p.shippingUsd })),
  ...(prints.download ? [{ name: prints.download.label, price: prints.download.price, cost: 0, ship: 0 }] : []),
];

let failed = false;
console.log(`Margin floor ${FLOOR * 100}% after card fees (${(CARD.pct * 100).toFixed(1)}% + $${CARD.fixed.toFixed(2)}), shipping charged at cost.\n`);
console.log('  product                          price    cost   ship    card    BNPL   needs');
console.log('  ' + '-'.repeat(78));
for (const r of rows) {
  const card = margin(r.price, r.cost, r.ship, CARD);
  const bnpl = margin(r.price, r.cost, r.ship, BNPL);
  if (!(card >= FLOOR)) failed = true;
  console.log(
    `  ${r.name.padEnd(30)} $${String(r.price).padStart(5)} $${r.cost.toFixed(2).padStart(6)} $${r.ship.toFixed(2).padStart(5)}`
    + `  ${(card * 100).toFixed(1).padStart(5)}%  ${(bnpl * 100).toFixed(1).padStart(5)}%   $${needs(r.cost, r.ship)}${card >= FLOOR ? '' : '  UNDER FLOOR'}`,
  );
}
console.log(failed ? '\nSome products are under the floor.' : '\nAll products clear the floor.');
process.exit(failed ? 1 : 0);
