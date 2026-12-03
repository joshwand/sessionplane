#!/usr/bin/env node
// Rerunnable probe of the Copilot API (CAPI) Anthropic Messages endpoint.
// Usage: node probe.mjs [scenario ...]   (no arguments runs all scenarios)
// Uses `gh auth token` in-process; the token is never printed or written.
// Identifies honestly as SessionPlane. Output goes to stdout and results.json.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const USER_AGENT = 'sessionplane-probe/0.2';
const USER_URL = 'https://api.github.com/copilot_internal/user';
const API_VERSION = '2026-01-09';
const ANTHROPIC_VERSION = '2023-06-01';
const CHEAP_MODEL = 'claude-haiku-5.5';
const BUDGET_THINKING_MODEL = 'claude-haiku-4.5';
const BODY_TRIM = 1500;
const SSE_SAMPLE_LIMIT = 4;
const CACHE_FILLER_REPEATS = 420;
const RESULTS_FILE = new URL('./results.json', import.meta.url);
// Response headers worth recording; everything else is dropped.
const HEADER_ALLOWLIST = /^(content-type|anthropic-|x-quota|x-ratelimit|x-request-id|x-github-request-id|copilot-|openai-|retry-after)/i;
// Betas collected from the Claude Code binary (claude-agent-sdk 0.3.283).
const CLAUDE_CODE_BETAS = [
  'claude-code-20250219', 'oauth-2025-04-20', 'interleaved-thinking-2025-05-14',
  'context-management-2025-06-27', 'prompt-caching-scope-2026-01-05', 'effort-2025-11-24',
  'advanced-tool-use-2025-11-20', 'structured-outputs-2025-12-15', 'per-turn-control-2026-07-01',
  'thinking-display-updates-2026-08-18', 'context-1m-2025-08-07', 'redact-thinking-2026-02-12',
  'task-budgets-2026-03-13', 'fast-mode-2026-02-01', 'extended-cache-ttl-2025-04-11',
  'fine-grained-tool-streaming-2025-05-14',
];

const token = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
let requestCount = 0;

async function discoverApi() {
  const r = await fetch(USER_URL, { headers: { Authorization: `Bearer ${token}`, 'User-Agent': USER_AGENT } });
  requestCount++;
  return (await r.json()).endpoints.api;
}
const API = await discoverApi();

async function call(path, { method = 'POST', body, betas, extra = {}, raw = false } = {}) {
  const headers = {
    Authorization: `Bearer ${token}`, 'User-Agent': USER_AGENT, 'Content-Type': 'application/json',
    'X-GitHub-Api-Version': API_VERSION, 'OpenAI-Intent': 'messages-proxy',
    'X-Interaction-Type': 'messages-proxy', 'X-Request-Id': crypto.randomUUID(),
    'anthropic-version': ANTHROPIC_VERSION, ...extra,
  };
  if (betas?.length) headers['anthropic-beta'] = betas.join(',');
  const res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  requestCount++;
  const text = await res.text();
  const kept = {};
  for (const [k, v] of res.headers) if (HEADER_ALLOWLIST.test(k)) kept[k] = v;
  return { status: res.status, headers: kept, text, raw };
}

function summarise(r) {
  let body;
  try { body = JSON.parse(r.text); } catch { body = r.text.slice(0, BODY_TRIM); }
  return { status: r.status, headers: r.headers, body };
}
function parseSse(text) {
  const events = [];
  for (const block of text.split('\n\n')) {
    const ev = /^event: (.*)$/m.exec(block)?.[1];
    const data = /^data: (.*)$/m.exec(block)?.[1];
    if (!ev && !data) continue;
    let json; try { json = JSON.parse(data); } catch { json = data; }
    events.push({ event: ev ?? json?.type, data: json });
  }
  return events;
}
const msg = (extra = {}) => ({ model: CHEAP_MODEL, max_tokens: 32, messages: [{ role: 'user', content: 'Reply with the single word: ok' }], ...extra });

function tinyPng() {
  const size = 16; const rows = [];
  for (let y = 0; y < size; y++) { const row = Buffer.alloc(1 + size * 3); for (let x = 0; x < size; x++) { row[1 + x * 3] = 255; } rows.push(row); }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

const scenarios = {
  async models() {
    const r = await call('/models', { method: 'GET' });
    const data = JSON.parse(r.text).data ?? [];
    return { status: r.status, claude: data.filter((m) => /claude/i.test(m.id)).map((m) => ({ id: m.id, endpoints: m.supported_endpoints, policy: m.policy?.state, supports: m.capabilities?.supports, billing: m.billing })) };
  },
  async streaming() {
    const r = await call('/v1/messages', { body: msg({ stream: true }) });
    const events = parseSse(r.text);
    return { status: r.status, headers: r.headers, eventTypes: events.map((e) => e.event), sample: events.slice(0, SSE_SAMPLE_LIMIT), last: events.slice(-3), usageEvents: events.filter((e) => JSON.stringify(e.data).includes('usage')).map((e) => ({ event: e.event, data: e.data })) };
  },
  async tools() {
    const tools = [{ name: 'get_weather', description: 'Get weather for a city', input_schema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } }];
    const first = await call('/v1/messages', { body: msg({ max_tokens: 200, tools, tool_choice: { type: 'tool', name: 'get_weather' }, messages: [{ role: 'user', content: 'Weather in Paris?' }] }) });
    const body1 = JSON.parse(first.text);
    const use = body1.content?.find((b) => b.type === 'tool_use');
    if (!use) return { turn1: summarise(first) };
    const second = await call('/v1/messages', { body: msg({ max_tokens: 100, tools, messages: [{ role: 'user', content: 'Weather in Paris?' }, { role: 'assistant', content: body1.content }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: use.id, content: '18C and sunny' }] }] }) });
    return { turn1: summarise(first), turn2: summarise(second) };
  },
  async thinking() {
    const budget = { type: 'enabled', budget_tokens: 1024 };
    const a = await call('/v1/messages', { body: msg({ model: BUDGET_THINKING_MODEL, max_tokens: 1500, thinking: budget, messages: [{ role: 'user', content: 'What is 17*23?' }] }) });
    const b = await call('/v1/messages', { body: msg({ max_tokens: 1500, thinking: budget, messages: [{ role: 'user', content: 'What is 17*23?' }] }) });
    const c = await call('/v1/messages', { body: msg({ max_tokens: 1500, thinking: { type: 'adaptive' }, messages: [{ role: 'user', content: 'What is 17*23?' }] }) });
    return { budgetOnHaiku45: summarise(a), budgetOnHaiku55: summarise(b), adaptiveOnHaiku55: summarise(c) };
  },
  async caching() {
    const nonce = crypto.randomUUID();
    const filler = `Reference notes ${nonce}. ` + 'The quick brown fox jumps over the lazy dog near the riverbank at dawn. '.repeat(CACHE_FILLER_REPEATS);
    const body = () => msg({ system: [{ type: 'text', text: filler, cache_control: { type: 'ephemeral' } }] });
    const one = await call('/v1/messages', { body: body() });
    const two = await call('/v1/messages', { body: body() });
    const pick = (r) => { const j = JSON.parse(r.text); return { status: r.status, usage: j.usage, copilot_usage: j.copilot_usage }; };
    return { first: pick(one), second: pick(two) };
  },
  async image() {
    const r = await call('/v1/messages', { body: msg({ messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: tinyPng() } }, { type: 'text', text: 'Name the dominant colour in one word.' }] }] }) });
    return summarise(r);
  },
  async modelIds() {
    const out = {};
    for (const model of ['claude-haiku-5-5', 'claude-haiku-4-5', 'claude-haiku-4-5-20251001', 'claude-haiku-4.5', 'claude-haiku-5.5']) {
      const r = await call('/v1/messages', { body: msg({ model, max_tokens: 8 }) });
      const s = summarise(r);
      out[model] = { status: s.status, model: s.body?.model, error: s.body?.error ?? (s.status === 200 ? undefined : s.body) };
    }
    return out;
  },
  async betas() {
    const probe = async (betas) => { const r = await call('/v1/messages', { body: msg({ max_tokens: 4 }), betas }); const s = summarise(r); return { status: s.status, error: s.status === 200 ? undefined : s.body }; };
    const out = { all: await probe(CLAUDE_CODE_BETAS), individual: {} };
    for (const b of CLAUDE_CODE_BETAS) out.individual[b] = await probe([b]);
    return out;
  },
  async betaExtras() {
    const probe = async (body, betas) => { const r = await call('/v1/messages', { body, betas }); const s = summarise(r); return { status: s.status, error: s.status === 200 ? undefined : s.body }; };
    const ctxMgmt = { edits: [{ type: 'clear_tool_uses_20250919' }] };
    return {
      bogusBeta: await probe(msg({ max_tokens: 4 }), ['not-a-real-beta-2099-01-01']),
      allBetasHaiku45: await probe(msg({ model: BUDGET_THINKING_MODEL, max_tokens: 4 }), CLAUDE_CODE_BETAS),
      contextManagementWithBeta: await probe(msg({ max_tokens: 4, context_management: ctxMgmt }), ['context-management-2025-06-27']),
      contextManagementNoBeta: await probe(msg({ max_tokens: 4, context_management: ctxMgmt })),
    };
  },
  async systemForms() {
    const out = {};
    for (const [name, system] of [['string', 'You are terse.'], ['blocks', [{ type: 'text', text: 'You are terse.' }]]]) {
      const s = summarise(await call('/v1/messages', { body: msg({ max_tokens: 8, system }) }));
      out[name] = { status: s.status, error: s.status === 200 ? undefined : s.body };
    }
    return out;
  },
  async noIntentHeaders() {
    // Each default header is overridden with undefined so fetch omits it; one request per header, then all three.
    const names = ['OpenAI-Intent', 'X-Interaction-Type', 'X-GitHub-Api-Version'];
    const out = {};
    for (const group of [...names.map((n) => [n]), names]) {
      const s = summarise(await call('/v1/messages', { body: msg({ max_tokens: 8 }), extra: Object.fromEntries(group.map((n) => [n, undefined])) }));
      out[`without ${group.join(' + ')}`] = { status: s.status, error: s.status === 200 ? undefined : s.body };
    }
    return out;
  },
  async smallFastModels() {
    // Model IDs found in the Claude Code binary that are not in the CAPI catalog, plus a policy-disabled catalog model.
    const out = {};
    for (const model of ['claude-sonnet-4-5', 'claude-opus-4-5', 'claude-sonnet-4-6', 'claude-opus-5-5', 'claude-opus-5']) {
      const s = summarise(await call('/v1/messages', { body: msg({ model, max_tokens: 1 }) }));
      out[model] = { status: s.status, error: s.status === 200 ? undefined : s.body, served: s.body?.model };
    }
    return out;
  },
  async countTokens() {
    const r = await call('/v1/messages/count_tokens', { body: { model: CHEAP_MODEL, messages: [{ role: 'user', content: 'hello' }] } });
    return summarise(r);
  },
  async usage() {
    const r = await call('/v1/messages', { body: msg({ max_tokens: 16 }) });
    const s = summarise(r);
    return { status: s.status, headers: s.headers, usage: s.body.usage, copilot_usage: s.body.copilot_usage };
  },
};

const wanted = process.argv.slice(2);
const names = wanted.length ? wanted : Object.keys(scenarios);
const results = {};
for (const name of names) {
  if (!scenarios[name]) { console.error(`unknown scenario ${name}`); process.exit(2); }
  try { results[name] = await scenarios[name](); } catch (e) { results[name] = { error: String(e) }; }
  console.log(`== ${name}\n${JSON.stringify(results[name], null, 2)}`);
}
results._requestCount = requestCount;
writeFileSync(RESULTS_FILE, JSON.stringify(results, null, 2));
console.log(`requests sent: ${requestCount}`);
