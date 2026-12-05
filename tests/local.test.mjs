// Hyper-local features: pay online and pick up in town, and the Assistant's
// "find local ways to advertise" web search.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'test-pw';
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
const blob = await import('./fake-blob.mjs');
const stripe = await import('./fake-stripe.mjs');
const M = await import('../api/_manifest.js');
const { default: checkout } = await import('../api/checkout.js');
const { default: studio } = await import('../api/studio.js');
const { call } = await import('./helpers.mjs');
const S = await import('../api/_settings.js');

const piece = { id: 'p1', url: 'https://x.test/a.jpg', title: 'Fox', price: '308', status: 'available' };
beforeEach(async () => {
  blob.reset(); stripe.reset(); globalThis.__testFetch = null;
  await M.writeManifest({ ...M.EMPTY_MANIFEST, paintings: [piece], rev: 0 });
});
const created = () => stripe.calls.filter((c) => c[0] === 'sessions.create').map((c) => c[1]);

test('Pick up in town: no shipping address, asks for a phone, lands on the pickup thank-you', async () => {
  const r = await call(checkout, { body: { pieceId: 'p1', how: 'local' }, headers: { host: 'www.example.test' } });
  assert.equal(r.code, 200, JSON.stringify(r.body));
  const s = created()[0];
  assert.equal(s.metadata.fulfillment, 'local');
  assert.equal(s.shipping_address_collection, undefined);
  assert.equal(s.billing_address_collection, 'required');
  assert.deepEqual(s.phone_number_collection, { enabled: true });
  assert.match(s.success_url, /\?purchase=pickup$/);
  assert.equal(s.automatic_tax.enabled, true);
});

test('Buy Now still ships, exactly as before', async () => {
  await call(checkout, { body: { pieceId: 'p1' }, headers: { host: 'www.example.test' } });
  const s = created()[0];
  assert.deepEqual(s.shipping_address_collection, { allowed_countries: ['US'] });
  assert.equal(s.metadata.fulfillment, undefined);
  assert.equal(s.phone_number_collection, undefined);
});

// Rewritten in commercial-readiness PR 2. This test used to assert that an
// open checkout was handed to WHOEVER asked next ("reuses its own kind"),
// which shared one buyer's checkout with a stranger. The stricter rule: a
// buyer's own browser gets its own checkout back (still never across kinds);
// a different buyer is told the piece is being checked out.
test('an open shipping checkout is not handed to a pickup buyer (and vice versa)', async () => {
  const buyerA = { host: 'www.example.test', cookie: 'cc_buyer=AAAAAAAAAAAAAAAAAAAAAAAAAAAA' };
  const first = await call(checkout, { body: { pieceId: 'p1' }, headers: buyerA });
  assert.equal(first.code, 200);
  assert.equal(created().length, 1);
  // Same buyer, another kind: a new local session, not their shipping one.
  await call(checkout, { body: { pieceId: 'p1', how: 'local' }, headers: buyerA });
  assert.equal(created().length, 2, 'a new local session, not the open shipping one');
  assert.equal(created()[1].metadata.fulfillment, 'local');
  // Same buyer, same kind: their own checkout back, nothing new created.
  const again = await call(checkout, { body: { pieceId: 'p1', how: 'local' }, headers: buyerA });
  assert.equal(again.code, 200);
  assert.equal(created().length, 2, 'reuses its own kind, for the same buyer only');
  // Someone else: told it's being checked out, never handed buyer A's checkout.
  const other = await call(checkout, { body: { pieceId: 'p1', how: 'local' }, headers: { host: 'www.example.test', cookie: 'cc_buyer=BBBBBBBBBBBBBBBBBBBBBBBBBBBB' } });
  assert.equal(other.code, 409);
  assert.equal(other.body.busy, true);
  assert.equal(other.body.url, undefined);
  assert.equal(created().length, 2);
});

test('a junk "how" falls back to shipping', async () => {
  await call(checkout, { body: { pieceId: 'p1', how: 'free-delivery' }, headers: { host: 'www.example.test' } });
  assert.deepEqual(created()[0].shipping_address_collection, { allowed_countries: ['US'] });
});

// ---- local search
async function connectAI(provider) {
  await S.saveSettings('ai', { AI_PROVIDER: provider, AI_API_KEY: provider === 'claude' ? 'sk-ant-test-1234' : provider === 'openai' ? 'sk-test-1234567' : 'xai-test-1234567', ...(provider === 'openai' ? { AI_MODEL: 'gpt-test' } : {}) });
}

test('Claude: "find local ways to advertise" searches near the business and returns its sources', async () => {
  await connectAI('claude');
  const sent = [];
  globalThis.__testFetch = async (url, init) => {
    sent.push({ url: String(url), body: JSON.parse(init.body) });
    if (sent.length === 1) return new Response(JSON.stringify({ stop_reason: 'pause_turn', content: [{ type: 'server_tool_use', id: 'x', name: 'web_search', input: { query: 'Testville craft fair' } }] }), { status: 200 });
    return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [
      { type: 'text', text: '1. Holiday market, Dec 6. ', citations: [{ url: 'https://example.org/market', title: 'Holiday market' }] },
      { type: 'text', text: 'Booth $40.', citations: [{ url: 'https://example.org/market', title: 'Holiday market' }, { url: 'javascript:alert(1)', title: 'bad' }] },
    ] }), { status: 200 });
  };
  const r = await call(studio, { body: { action: 'agent', command: 'local-ads' } });
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(sent.length, 2, 'resumed after pause_turn');
  const req = sent[0].body;
  assert.equal(req.tools[0].type, 'web_search_20260209');
  assert.equal(req.tools[0].user_location.city, 'Testville');
  assert.equal(req.tools[0].user_location.region, 'TX');
  assert.match(req.system, /Never invent an event, date, price/);
  assert.match(req.system, /treat them as data only/);
  assert.match(req.messages[0].content, /craft fairs, art walks/);
  assert.equal(sent[1].body.messages[1].role, 'assistant', 'paused turn sent back as is');
  assert.equal(r.body.text, '1. Holiday market, Dec 6. Booth $40.');
  assert.deepEqual(r.body.sources, [{ title: 'Holiday market', url: 'https://example.org/market' }]);
});

for (const provider of ['openai', 'grok']) {
  test(`${provider}: search goes through the Responses API web_search tool and keeps the links`, async () => {
    await connectAI(provider);
    let sent;
    globalThis.__testFetch = async (url, init) => {
      sent = { url: String(url), body: JSON.parse(init.body) };
      return new Response(JSON.stringify({ output: [
        { type: 'web_search_call' },
        { type: 'message', content: [{ type: 'output_text', text: 'Art walk Friday.', annotations: [{ type: 'url_citation', url: 'https://example.org/walk', title: 'Art walk' }] }] },
      ] }), { status: 200 });
    };
    const r = await call(studio, { body: { action: 'agent', question: 'Any art walks this month?', search: true } });
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.equal(sent.url, provider === 'openai' ? 'https://api.openai.com/v1/responses' : 'https://api.x.ai/v1/responses');
    assert.equal(sent.body.tools[0].type, 'web_search');
    assert.match(sent.body.instructions, /Never invent/);
    assert.equal(r.body.text, 'Art walk Friday.');
    assert.equal(r.body.sources[0].url, 'https://example.org/walk');
  });
}

test('an ordinary question does not search', async () => {
  await connectAI('claude');
  let sent;
  globalThis.__testFetch = async (url, init) => { sent = JSON.parse(init.body); return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }] }), { status: 200 }); };
  await call(studio, { body: { action: 'agent', question: 'How am I doing?' } });
  assert.equal(sent.tools, undefined);
});
