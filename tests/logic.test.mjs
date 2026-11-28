// Money and alert logic the owner relies on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
const A = await import('../api/_agent.js');
const OPS = await import('../api/_studio-ops.js');

test('sales summary adds up and keeps buyers out', () => {
  const s = A.summarizeSales({ year: 2026, sales: [
    { date: '2026-11-02T00:00:00Z', kind: 'original', item: 'Fox', total: 30800, shipping: 0, tax: 2156, fee: 923, net: 29877, refunded: 0, buyer: 'Jane Buyer' },
    { date: '2026-11-03T00:00:00Z', kind: 'print', item: 'Cat', total: 7900, shipping: 0, tax: 0, fee: 259, net: 7641, refunded: 0, buyer: 'x@y.z' },
  ] }, new Date('2026-11-20T00:00:00Z'));
  assert.match(s, /2 orders, \$387\.00 charged/);
  assert.match(s, /reached the bank \$375\.18/);
  assert.doesNotMatch(s, /Jane|x@y\.z/);
});

test('agent data never includes login names', () => {
  const d = A.buildAgentData({ vault: { accounts: [{ name: 'Bank', login: 'me@secret.test', twoFactor: false, keptIn: 'Apple Passwords' }] }, alerts: [], sales: '' });
  assert.doesNotMatch(d, /me@secret\.test/);
  assert.match(d, /Bank two-step OFF/);
});

test('owner instructions sit under the fixed rules; empty leaves the rules', () => {
  assert.ok(A.agentSystem().startsWith(A.AGENT_RULES));
  assert.match(A.agentSystem(), /Cut waste/);
  assert.equal(A.agentSystem(''), A.AGENT_RULES);
});

test('alerts: overdue bill is critical, unpriced piece is flagged', () => {
  const now = Date.parse('2026-11-28T12:00:00Z');
  const a = OPS.buildAlerts({ now, checks: [], vault: { ...OPS.EMPTY_VAULT, bills: [{ name: 'Rent', amount: 600, due: '2026-11-25', paid: false }] },
    manifest: { paintings: [{ title: 'Fox', price: '', status: 'available' }], sculptures: [] } });
  assert.equal(a[0].level, 'critical');
  assert.ok(a.some((x) => /Fox/.test(x.text)));
});
