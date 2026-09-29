#!/usr/bin/env node
// Deliberately small, disk-backed Codex app-server for isolated daemon tests.
// It never reads CODEX_HOME or credentials: VSAGENT_FAKE_CODEX_ROOT is mandatory.
// Write the exact active turn id plus a newline to <root>/complete/<threadId>.
// The child that last resumed that thread owns the turn and emits turn/completed.
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import readline from 'node:readline';

const root = process.env.VSAGENT_FAKE_CODEX_ROOT;
if (!root) {
  process.stderr.write('VSAGENT_FAKE_CODEX_ROOT is required for the fake Codex app-server\n');
  process.exitCode = 2;
  process.exit();
}
mkdirSync(root, { recursive: true });
const statePath = join(root, 'threads.json');
const lockPath = join(root, '.threads.lock');
const lockOwnerPath = join(lockPath, 'owner');
const completionPath = join(root, 'complete');
const sleepCell = new Int32Array(new SharedArrayBuffer(4));
// mkdirSync(lockPath) + writeFileSync(lockOwnerPath) below are two syscalls, so a
// reader can observe the lock directory before the owner file exists. Treat a missing
// owner file as "still being created" for a few attempts (LOCK_OWNER_GRACE_ATTEMPTS);
// only past that grace period is a missing owner file itself treated as abandoned.
const LOCK_ACQUIRE_ATTEMPTS = 100;
const LOCK_ACQUIRE_INTERVAL_MS = 10;
const LOCK_OWNER_GRACE_ATTEMPTS = 3;

function load() {
  try {
    const parsed = JSON.parse(readFileSync(statePath, 'utf8'));
    return Array.isArray(parsed.threads) ? parsed : { threads: [], sequence: 0 };
  } catch (error) {
    if (error && error.code === 'ENOENT') return { threads: [], sequence: 0 };
    throw error;
  }
}
let state = { threads: [], sequence: 0 };
function pidAlive(pid) {
  if (!Number.isInteger(pid)) return false;
  try { process.kill(pid, 0); return true; }
  catch (cause) { return cause?.code !== 'ESRCH'; }
}
// A holder that is SIGKILLed/SIGTERMed between mkdirSync(lockPath) and the matching
// rmdirSync in its finally block (for example a daemon that tears a runner child down
// right after reading its response) leaves .threads.lock behind forever. Detect that
// by reading the owner pid recorded in the lock directory and breaking the lock once
// that pid is no longer alive, rather than only ever timing out.
function staleLockOwnerPid(attemptsSinceEexist) {
  let raw;
  try { raw = readFileSync(lockOwnerPath, 'utf8'); }
  catch (cause) {
    if (cause && cause.code === 'ENOENT') {
      // No owner file yet: either the holder is mid-acquire (give it grace) or it died
      // before ever writing one, which the grace-period cutoff below also catches.
      return attemptsSinceEexist >= LOCK_OWNER_GRACE_ATTEMPTS ? -1 : undefined;
    }
    throw cause;
  }
  const pid = Number(raw);
  return pidAlive(pid) ? undefined : pid;
}
function breakStaleLock() {
  try { rmSync(lockPath, { recursive: true, force: true }); }
  catch (cause) { if (!cause || cause.code !== 'ENOENT') throw cause; }
}
function acquireLock() {
  let attemptsSinceEexist = 0;
  for (let attempt = 0; attempt < LOCK_ACQUIRE_ATTEMPTS; attempt++) {
    try {
      mkdirSync(lockPath);
      writeFileSync(lockOwnerPath, String(process.pid));
      return;
    } catch (cause) {
      if (!cause || cause.code !== 'EEXIST') throw cause;
      attemptsSinceEexist += 1;
      const stalePid = staleLockOwnerPid(attemptsSinceEexist);
      if (stalePid !== undefined) {
        breakStaleLock();
        attemptsSinceEexist = 0;
        continue; // retry immediately; a stale lock should not cost a sleep.
      }
      Atomics.wait(sleepCell, 0, 0, LOCK_ACQUIRE_INTERVAL_MS);
    }
  }
  throw new Error('timed out acquiring fake Codex fixture lock');
}
function releaseLock() { rmSync(lockPath, { recursive: true, force: true }); }
function save() {
  const temporary = `${statePath}.${process.pid}.${state.sequence}.tmp`;
  writeFileSync(temporary, JSON.stringify(state));
  renameSync(temporary, statePath);
}
function now() { return Math.floor(Date.now() / 1000); }
// Populated with pending outgoing messages while the fixture lock is held so stdout
// writes (which can block on a slow reader) happen after releaseLock(), shrinking the
// window during which other fixture children contend for the lock. undefined outside
// of a locked section, when send() writes straight through.
let outgoing;
function send(message) {
  if (outgoing !== undefined) outgoing.push(message);
  else process.stdout.write(`${JSON.stringify(message)}\n`);
}
function flushOutgoing() {
  if (outgoing === undefined) return;
  const messages = outgoing;
  outgoing = undefined;
  for (const message of messages) process.stdout.write(`${JSON.stringify(message)}\n`);
}
function response(id, result) { send({ id, result }); }
function error(id, code, message) { send({ id, error: { code, message } }); }
function notification(method, params) { send({ method, params }); }
function findThread(threadId) { return state.threads.find((thread) => thread.id === threadId); }
function threadView(thread, includeTurns = false) {
  return {
    id: thread.id, sessionId: thread.id, forkedFromId: null, parentThreadId: null,
    preview: thread.preview, ephemeral: false, section: null, sectionEnteredAt: null,
    projectId: null, historyMode: 'saveAll', modelProvider: 'fake', model: thread.model,
    reasoningEffort: null, createdAt: thread.createdAt, updatedAt: thread.updatedAt,
    recencyAt: thread.updatedAt, status: thread.activeTurnId
      ? { type: 'active', activeFlags: [] } : { type: 'idle' },
    path: join(root, `${thread.id}.json`), cwd: thread.cwd, cliVersion: 'fake',
    source: 'appServer', canAcceptDirectInput: true, threadSource: null,
    agentNickname: null, agentRole: null, gitInfo: null, name: null,
    turns: includeTurns ? thread.turns : [],
  };
}
function textFromInput(input) {
  if (typeof input === 'string') return input;
  if (!Array.isArray(input)) return '';
  return input.filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text).join('\n');
}
function complete(thread, turn, status = 'completed') {
  if (thread.activeTurnId !== turn.id) return false;
  thread.activeTurnId = undefined;
  turn.status = status;
  thread.updatedAt = now();
  save();
  notification('turn/completed', { threadId: thread.id, turn: { id: turn.id, status } });
  return true;
}
function startThread(params) {
  const createdAt = now();
  const thread = {
    id: `fake-thread-${++state.sequence}-${randomUUID()}`, cwd: typeof params.cwd === 'string' ? params.cwd : process.cwd(),
    model: typeof params.model === 'string' ? params.model : 'fake-model', preview: '', createdAt, updatedAt: createdAt,
    turns: [], activeTurnId: undefined,
  };
  state.threads.push(thread); save();
  return thread;
}
function itemsPage(thread, params) {
  const entries = thread.turns.flatMap((turn) => turn.items.map((item) => ({ turnId: turn.id, item })));
  const newest = [...entries].reverse();
  const limit = Number.isInteger(params.limit) && params.limit > 0 ? params.limit : 200;
  const offset = typeof params.cursor === 'string' && /^fake:(\d+)$/.test(params.cursor)
    ? Number(/^fake:(\d+)$/.exec(params.cursor)[1]) : 0;
  const data = newest.slice(offset, offset + limit);
  const nextOffset = offset + data.length;
  return { data, nextCursor: nextOffset < newest.length ? `fake:${nextOffset}` : null };
}
function handleLocked(message) {
  if (!message || typeof message !== 'object' || typeof message.method !== 'string') return;
  if (!Object.hasOwn(message, 'id')) return; // initialized is a client notification.
  const { id, method } = message;
  const params = message.params && typeof message.params === 'object' ? message.params : {};
  if (method === 'initialize') return response(id, { userAgent: 'codex/0.153.3' });
  if (method === 'account/read') return response(id, { account: { type: 'chatgpt', email: 'user@example.invalid' }, requiresOpenaiAuth: false });
  if (method === 'model/list') return response(id, { data: [{ id: 'fake-model', displayName: 'Fake model', description: 'Isolated acceptance fixture' }] });
  if (method === 'thread/list') {
    const limit = Number.isInteger(params.limit) && params.limit > 0 ? params.limit : 100;
    const offset = typeof params.cursor === 'string' && /^fake-thread-page:(\d+)$/.test(params.cursor)
      ? Number(/^fake-thread-page:(\d+)$/.exec(params.cursor)[1]) : 0;
    const threads = [...state.threads].sort((a, b) => b.updatedAt - a.updatedAt);
    const data = threads.slice(offset, offset + limit).map((thread) => threadView(thread));
    const next = offset + data.length;
    return response(id, { data, nextCursor: next < threads.length ? `fake-thread-page:${next}` : null });
  }
  if (method === 'thread/start') return response(id, { thread: threadView(startThread(params)) });
  if (method === 'thread/read' || method === 'thread/resume') {
    const thread = findThread(params.threadId);
    if (!thread) return error(id, -32600, `unknown fake thread ${String(params.threadId)}`);
    if (method === 'thread/resume' && thread.activeTurnId) {
      const turn = thread.turns.find((candidate) => candidate.id === thread.activeTurnId);
      if (turn) { turn.ownerPid = process.pid; save(); }
    }
    return response(id, { thread: threadView(thread, method === 'thread/read' && params.includeTurns === true) });
  }
  if (method === 'thread/items/list') {
    const thread = findThread(params.threadId);
    if (!thread) return error(id, -32600, `unknown fake thread ${String(params.threadId)}`);
    return response(id, itemsPage(thread, params));
  }
  if (method === 'turn/start') {
    const thread = findThread(params.threadId);
    if (!thread) return error(id, -32600, `unknown fake thread ${String(params.threadId)}`);
    if (thread.activeTurnId) return error(id, -32000, 'fake thread already has an active turn');
    const turn = { id: `fake-turn-${++state.sequence}-${randomUUID()}`, status: 'inProgress', ownerPid: process.pid, items: [] };
    const item = { id: `fake-user-${++state.sequence}-${randomUUID()}`, type: 'userMessage', content: [{ type: 'text', text: textFromInput(params.input) }] };
    turn.items.push(item); thread.turns.push(turn); thread.activeTurnId = turn.id;
    thread.preview ||= textFromInput(params.input); thread.updatedAt = now(); save();
    response(id, { turn: { id: turn.id, status: turn.status } });
    notification('turn/started', { threadId: thread.id, turn: { id: turn.id } });
    notification('item/started', { threadId: thread.id, turnId: turn.id, item });
    if (process.env.VSAGENT_FAKE_CODEX_TURN_MODE === 'auto') complete(thread, turn);
    return;
  }
  if (method === 'turn/interrupt') {
    const thread = findThread(params.threadId);
    const turn = thread?.turns.find((candidate) => candidate.id === params.turnId);
    if (!thread || !turn) return error(id, -32600, 'no matching fake turn');
    complete(thread, turn, 'interrupted'); return response(id, {});
  }
  if (method === 'thread/settings/update' || method === 'turn/settings/update') return response(id, {});
  return error(id, -32601, `method not found: ${method}`);
}

function handle(message) {
  if (!message || typeof message !== 'object' || typeof message.method !== 'string') return;
  if (!Object.hasOwn(message, 'id')) return; // initialized is a client notification.
  let locked = false;
  outgoing = [];
  try {
    acquireLock(); locked = true;
    state = load(); // Separate runner, feed, and catalog children share this fixture root.
    handleLocked(message);
  } catch (cause) {
    error(message.id, -32603, String(cause));
  } finally {
    if (locked) {
      try { releaseLock(); } catch { /* a competing fixture owner must not hang */ }
    }
    flushOutgoing();
  }
}

function processCompletionSignals() {
  let signals;
  try { signals = readdirSync(completionPath); } catch (cause) {
    if (cause && cause.code === 'ENOENT') return;
    process.stderr.write(`fake completion signal error: ${String(cause)}\n`); return;
  }
  for (const threadId of signals) {
    const signal = join(completionPath, threadId);
    let locked = false;
    outgoing = [];
    try {
      acquireLock(); locked = true; state = load();
      const thread = findThread(threadId);
      const turn = thread?.turns.find((candidate) => candidate.id === thread.activeTurnId);
      // Only the app-server that owns the active turn emits the completion.
      if (turn?.ownerPid === process.pid) {
        const requestedTurnId = readFileSync(signal, 'utf8').trim();
        if (requestedTurnId === turn.id) complete(thread, turn);
        // A signal can outlive the turn it targeted; never apply it to a later turn.
        unlinkSync(signal);
      }
    } catch (cause) {
      process.stderr.write(`fake completion signal error: ${String(cause)}\n`);
    } finally {
      if (locked) {
        try { releaseLock(); } catch { /* see handle() */ }
      }
      flushOutgoing();
    }
  }
}

readline.createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', (line) => {
  try { handle(JSON.parse(line)); } catch (cause) { process.stderr.write(`invalid fake app-server input: ${String(cause)}\n`); }
});
setInterval(processCompletionSignals, 25).unref();
