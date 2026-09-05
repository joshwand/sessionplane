// Opt-in: build first, then VSAGENT_CODEX_LIVE=1 vitest run test/codex-live.test.ts.
// Uses the real installed CLI/account and leaves a saved thread in Codex history.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ChatItem, Session } from '@vsagent/protocol';
const live = process.env['VSAGENT_CODEX_LIVE'] === '1' ? describe : describe.skip;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let daemon: ChildProcess | undefined;
let socket: WebSocket | undefined;
let cwd: string | undefined;
let home: string | undefined;
let nextId = 0;
const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
const notifications: { method: string; params: any }[] = [];
function call<T>(method: string, params: unknown = {}): Promise<T> {
  const id = ++nextId;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, 60_000);
    pending.set(id, { resolve: (value) => { clearTimeout(timer); resolve(value); }, reject: (error) => { clearTimeout(timer); reject(error); } });
    socket!.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
  });
}
async function until(check: () => boolean, message: string, timeout = 120_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!check() && Date.now() < deadline) await pause(100);
  if (!check()) throw new Error(message);
}
live('real Codex through the production daemon', () => {
  beforeAll(async () => {
    console.log(execFileSync('codex', ['--version'], { encoding: 'utf8' }).trim());
    cwd = realpathSync(mkdtempSync(join(tmpdir(), 'vsagent-codex-live-')));
    home = mkdtempSync(join(tmpdir(), 'vsagent-codex-live-home-'));
    execFileSync('git', ['init', '-q'], { cwd });
    const bundle = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'daemon.js');
    daemon = spawn(process.execPath, [bundle], { env: { ...process.env, VSAGENT_HOME: home }, stdio: ['ignore', 'inherit', 'inherit'] });
    let info: { port: number; token: string } | undefined;
    await until(() => {
      if (daemon?.exitCode !== null) throw new Error('production daemon exited during startup');
      try { info = JSON.parse(readFileSync(join(home!, 'daemon.json'), 'utf8')); } catch { return false; }
      return info !== undefined;
    }, 'production daemon did not publish connection information', 15_000);
    socket = new WebSocket(`ws://127.0.0.1:${info!.port}/rpc?token=${info!.token}`);
    socket.on('message', (data) => {
      const value = JSON.parse(String(data));
      if (value.id !== undefined) {
        const waiter = pending.get(value.id); pending.delete(value.id);
        if (value.error) waiter?.reject(new Error(value.error.message)); else waiter?.resolve(value.result);
      } else notifications.push(value);
    });
    await new Promise<void>((resolve, reject) => { socket!.once('open', resolve); socket!.once('error', reject); });
  }, 30_000);
  afterAll(async () => {
    socket?.close(); daemon?.kill('SIGTERM');
    if (daemon && daemon.exitCode === null) await Promise.race([new Promise((resolve) => daemon!.once('exit', resolve)), pause(5000)]);
    if (daemon && daemon.exitCode === null) daemon.kill('SIGKILL');
    for (const waiter of pending.values()) waiter.reject(new Error('live test teardown'));
    pending.clear();
    if (cwd) rmSync(cwd, { recursive: true, force: true });
    if (home) rmSync(home, { recursive: true, force: true });
  });
  it('creates, streams two turns, reads history and reports tokens without dollars', async () => {
    const { session } = await call<{ session: Session }>('sessions.create', { cwd, provider: 'codex', permissionMode: 'plan', ...(process.env['VSAGENT_CODEX_MODEL'] ? { model: process.env['VSAGENT_CODEX_MODEL'] } : {}) });
    expect(session.provider).toBe('codex');
    const sessionId = session.sessionId;
    await call('sessions.subscribe', { sessionId });
    expect((await call<{ models: unknown[] }>('models.list', { sessionId })).models.length).toBeGreaterThan(0);
    for (const marker of ['CODEX-LIVE-FIRST', 'CODEX-LIVE-SECOND']) {
      notifications.length = 0;
      await call('sessions.send', { sessionId, text: `Reply with exactly ${marker}. Do not run tools.` });
      await until(() => notifications.some((n) => n.method === 'chat.replace' && n.params.item?.kind === 'assistant-text' && n.params.item.text.length > 0), 'no incremental assistant replacement received');
      await until(() => notifications.some((n) => n.method === 'session.updated' && n.params.session?.sessionId === sessionId && n.params.session.status === 'idle'), 'turn did not settle');
      const snapshot = await call<{ items: ChatItem[]; session: Session }>('sessions.subscribe', { sessionId });
      expect(snapshot.items.some((item) => item.kind === 'assistant-text' && item.text.includes(marker))).toBe(true);
      expect(snapshot.session.contextUsage?.total?.inputTokens).toBeGreaterThan(0);
      expect(snapshot.session.costUsd).toBeUndefined();
    }
    expect((await call<{ applicable?: boolean }>('sessions.settings', { sessionId })).applicable).toBe(false);
    expect((await call<Session[]>('sessions.list')).some((s) => s.sessionId === sessionId)).toBe(true);
  }, 300_000);
});
