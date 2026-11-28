// One way to ask the writing assistant something, whichever AI service the
// owner picked on the Connections screen: Grok (xAI), Claude (Anthropic) or
// ChatGPT (OpenAI). Callers pass a system prompt, the text, and optionally a
// photo URL; they get back { text, model, label }.
import { getSetting, AI_DEFAULT_MODEL } from './_settings.js';

const LABEL = { grok: 'Grok', claude: 'Claude', openai: 'ChatGPT' };

function fail(label, status, data) {
  const msg = (data && data.error && (data.error.message || data.error)) || `HTTP ${status}`;
  return new Error(`${label} said: ${String(msg).slice(0, 300)}`);
}

export async function aiComplete({ system, text, imageUrl = '', maxTokens = 700, temperature = 0.4 }) {
  const provider = (await getSetting('AI_PROVIDER')) || 'grok';
  const key = await getSetting('AI_API_KEY');
  const label = LABEL[provider] || 'The writing assistant';
  if (!key) throw new Error('The writing assistant isn’t connected: add it on the Connections screen.');
  const model = (await getSetting('AI_MODEL')) || AI_DEFAULT_MODEL[provider] || '';
  if (!model) throw new Error(`Type the ${label} model name on the Connections screen.`);

  if (provider === 'claude') {
    const content = [];
    if (imageUrl) content.push({ type: 'image', source: { type: 'url', url: imageUrl } });
    content.push({ type: 'text', text });
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: maxTokens, temperature, system, messages: [{ role: 'user', content }] }),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) throw fail(label, r.status, data);
    const out = (data && Array.isArray(data.content) ? data.content : []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    return { text: out, model, label };
  }

  // Grok and ChatGPT share the OpenAI-style chat API.
  const url = provider === 'openai' ? 'https://api.openai.com/v1/chat/completions' : 'https://api.x.ai/v1/chat/completions';
  const userContent = imageUrl
    ? [{ type: 'image_url', image_url: { url: imageUrl, detail: 'high' } }, { type: 'text', text }]
    : text;
  const r = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model, temperature,
      ...(provider === 'openai' ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }),
      messages: [{ role: 'system', content: system }, { role: 'user', content: userContent }],
    }),
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw fail(label, r.status, data);
  const out = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  return { text: typeof out === 'string' ? out : '', model, label };
}

// The same, but the AI may search the web first, for questions about what's
// happening now (local events, markets, groups). Returns { text, sources:
// [{ title, url }], model, label }. Each service has its own search switch:
//   Claude  — the web_search server tool on the Messages API;
//   ChatGPT — the web_search tool on the Responses API;
//   Grok    — the web_search tool on xAI's Responses API.
// Search results are web pages, so they are data: the system prompt must say
// so, and nothing here acts on them.
export async function aiSearch({ system, text, place = {}, maxTokens = 2000, maxSearches = 5 }) {
  const provider = (await getSetting('AI_PROVIDER')) || 'grok';
  const key = await getSetting('AI_API_KEY');
  const label = LABEL[provider] || 'The writing assistant';
  if (!key) throw new Error('The writing assistant isn’t connected: add it on the Connections screen.');
  const model = (await getSetting('AI_MODEL')) || AI_DEFAULT_MODEL[provider] || '';
  if (!model) throw new Error(`Type the ${label} model name on the Connections screen.`);
  const loc = { type: 'approximate',
    ...(place.city ? { city: place.city } : {}), ...(place.region ? { region: place.region } : {}),
    ...(/^[A-Z]{2}$/.test(place.country || '') ? { country: place.country } : {}) };
  const hasLoc = Object.keys(loc).length > 1;

  if (provider === 'claude') {
    const tools = [{ type: 'web_search_20260209', name: 'web_search', max_uses: maxSearches, ...(hasLoc ? { user_location: loc } : {}) }];
    const messages = [{ role: 'user', content: text }];
    let data;
    // The server runs the searches; a long one can pause and is resumed by
    // sending the conversation back as is.
    for (let i = 0; i < 3; i += 1) {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model, max_tokens: maxTokens, system, tools, messages }),
      });
      data = await r.json().catch(() => null);
      if (!r.ok) throw fail(label, r.status, data);
      if (data.stop_reason !== 'pause_turn') break;
      messages.push({ role: 'assistant', content: data.content });
    }
    const blocks = (data && Array.isArray(data.content)) ? data.content : [];
    const out = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const sources = [];
    blocks.forEach((b) => (b.citations || []).forEach((c) => { if (c.url) sources.push({ title: c.title || c.url, url: c.url }); }));
    return { text: out, sources: dedupe(sources), model, label };
  }

  // ChatGPT and Grok: the Responses API with its web_search tool.
  const url = provider === 'openai' ? 'https://api.openai.com/v1/responses' : 'https://api.x.ai/v1/responses';
  const r = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model, instructions: system, input: text, max_output_tokens: maxTokens,
      tools: [{ type: 'web_search', ...(provider === 'openai' && hasLoc ? { user_location: loc } : {}) }],
    }),
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw fail(label, r.status, data);
  const parts = [];
  const sources = [];
  (Array.isArray(data && data.output) ? data.output : []).forEach((item) => {
    (Array.isArray(item.content) ? item.content : []).forEach((c) => {
      if (typeof c.text === 'string') parts.push(c.text);
      (c.annotations || []).forEach((a) => { if (a.url) sources.push({ title: a.title || a.url, url: a.url }); });
    });
  });
  (Array.isArray(data && data.citations) ? data.citations : []).forEach((u) => { if (typeof u === 'string') sources.push({ title: u, url: u }); });
  const text2 = parts.join('') || (typeof (data && data.output_text) === 'string' ? data.output_text : '');
  return { text: text2, sources: dedupe(sources), model, label };
}

function dedupe(list) {
  const seen = new Set();
  return list.filter((s) => /^https?:\/\//.test(s.url) && !seen.has(s.url) && seen.add(s.url)).slice(0, 20);
}
