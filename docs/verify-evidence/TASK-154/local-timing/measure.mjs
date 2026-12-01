// usage: node measure.mjs <daemon.js> <turns>
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, realpathSync, readFileSync, rmSync, readdirSync, existsSync, statSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire('<worktrees>/task-154-int/packages/daemon/package.json');
const { WebSocket } = require('ws');

const [bundle, turnsArg] = process.argv.slice(2);
const turns = Number(turnsArg ?? 5);
const PROMPT = 'Write three short sentences about rivers.';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const workDir = realpathSync(mkdtempSync(join(tmpdir(), 'tm154-work-')));
const home = mkdtempSync(join(tmpdir(), 'tm154-home-'));
execFileSync('git', ['init', '-q'], { cwd: workDir });
const sessionId = randomUUID();
execFileSync('claude', ['-p', 'Reply with exactly: SEEDED', '--session-id', sessionId, '--model', 'haiku'],
  { cwd: workDir, timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] });
const daemon = spawn(process.execPath, [bundle], {
  env: { ...process.env, SESSIONPLANE_HOME: home, SESSIONPLANE_TRACE_LATENCY: '1' },
  stdio: ['ignore', 'inherit', 'inherit'],
});
console.error('daemon pid', daemon.pid);
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
function findTranscript() {
  const root = join(homedir(), '.claude', 'projects');
  for (const d of readdirSync(root)) { const p = join(root, d, `${sessionId}.jsonl`); if (existsSync(p)) return p; }
}
try {
  let info;
  for (let i = 0; i < 50 && !info; i++) { try { info = JSON.parse(readFileSync(join(home, 'daemon.json'), 'utf8')); } catch { await sleep(200); } }
  if (!info) throw new Error('daemon did not start');
  const socket = new WebSocket(`ws://127.0.0.1:${info.port}/rpc?token=${info.token}`);
  await new Promise((res, rej) => { socket.once('open', res); socket.once('error', rej); });
  let cur = null;
  let nextId = 1; const pending = new Map();
  socket.on('message', (data) => {
    const t = performance.now();
    const m = JSON.parse(String(data));
    if (m.id !== undefined) { pending.get(m.id)?.(m); return; }
    if (!cur) return;
    const p = m.params ?? {};
    if (m.method === 'chat.delta' && p.channel === 'text') { cur.firstDelta ??= t; cur.lastDelta = t; }
    else if (m.method === 'session.updated' && p.session?.status === 'idle' && cur.sent && cur.firstDelta) cur.idle ??= t;
    else if (m.method === 'chat.append' && p.item?.kind === 'assistant-text') { cur.append = t; cur.appendText = p.item.text?.slice(0, 30); }
    else if (m.method === 'chat.replace' && p.item?.kind === 'assistant-text') cur.replace = t;
  });
  const call = async (method, params) => {
    const id = nextId++;
    socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    const r = await new Promise((res) => pending.set(id, res));
    if (r.error) throw new Error(r.error.message);
    return r.result;
  };
  await call('sessions.subscribe', { sessionId });
  await call('sessions.resume', { sessionId });
  const tpath = findTranscript();
  const rows = [];
  for (let n = 1; n <= turns; n++) {
    cur = { sent: false };
    // independent poll of the transcript file: when does the final assistant text line hit disk
    let diskT; const baseSize = statSync(tpath).size;
    const poller = setInterval(() => {
      if (diskT) return;
      const s = readFileSync(tpath, 'utf8').slice(baseSize);
      if (s.includes('"end_turn"') || /"role":"assistant"[^\n]*"stop_reason":"(end_turn)"/.test(s)) diskT = performance.now();
    }, 5);
    await call('sessions.send', { sessionId, text: PROMPT });
    cur.sent = true;
    const dl = Date.now() + 90000;
    while (Date.now() < dl && !(cur.idle && cur.append)) await sleep(20);
    await sleep(1500);
    clearInterval(poller);
    const r = { turn: n, deltas: undefined, firstDelta: cur.firstDelta, lastDelta: cur.lastDelta, idle: cur.idle, append: cur.append, disk: diskT };
    rows.push(r);
    // settle before next turn
    await sleep(6000);
  }
  const f = (x) => (x === undefined ? 'n/a' : x.toFixed(0).padStart(6));
  console.log(`bundle ${bundle}\nprompt: ${PROMPT}`);
  console.log('turn | idle-lastDelta | append-idle | append-lastDelta | disk-idle | append-disk   (ms)');
  const d = (a, b) => (a !== undefined && b !== undefined ? a - b : undefined);
  const out = rows.map((r) => ({ n: r.turn, il: d(r.idle, r.lastDelta), ai: d(r.append, r.idle), al: d(r.append, r.lastDelta), di: d(r.disk, r.idle), ad: d(r.append, r.disk) }));
  for (const o of out) console.log(`${String(o.n).padStart(4)} | ${f(o.il)} | ${f(o.ai)} | ${f(o.al)} | ${f(o.di)} | ${f(o.ad)}`);
  const med = (k) => median(out.map((o) => o[k]).filter((x) => x !== undefined));
  console.log(`median append-idle ${med('ai').toFixed(0)} ms; median append-lastDelta ${med('al').toFixed(0)} ms; median append-disk ${med('ad').toFixed(0)} ms`);
  socket.close();
  try { console.log('--- daemon log lines mentioning latency-trace/drain ---'); console.log(readFileSync(join(home, 'daemon.log'), 'utf8').split('\n').filter((l) => /latency-trace|drain/.test(l)).slice(-12).join('\n')); } catch (e) { console.log('no daemon.log at home root:', readdirSync(home).join(',')); }
} finally {
  console.error('stopping pid', daemon.pid);
  daemon.kill('SIGTERM');
  await sleep(500);
  rmSync(workDir, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
}
