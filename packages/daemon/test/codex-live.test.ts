// Opt-in: build first, then SESSIONPLANE_CODEX_LIVE=1 vitest run test/codex-live.test.ts.
// Uses the real installed CLI/account and leaves a saved thread in Codex history.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ChatItem, Session } from '@sessionplane/protocol';
const live = process.env['SESSIONPLANE_CODEX_LIVE'] === '1' ? describe : describe.skip;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let daemon: ChildProcess | undefined;
let socket: WebSocket | undefined;
let cwd: string | undefined;
let home: string | undefined;
let nextId = 0;
let targetSessionId: string | undefined;
const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
const notifications: { method: string; params: any }[] = [];
function call<T>(method: string, params: unknown = {}): Promise<T> {
  const id = ++nextId;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, 60_000);
    pending.set(id, { resolve: (value) => { clearTimeout(timer); resolve(value); }, reject: (error) => { clearTimeout(timer); reject(new Error(`${method}: ${error.message}`)); } });
    socket!.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
  });
}
async function until(check: () => boolean, message: string, timeout = 120_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!check() && Date.now() < deadline) {
    const failure = notifications.find((n) => n.method === 'session.updated' && n.params.session?.sessionId === targetSessionId && n.params.session?.status === 'error');
    if (failure) throw new Error(`${message}: ${failure.params.session.statusDetail ?? 'session entered error state'}`);
    if (daemon?.exitCode !== null) throw new Error(`${message}: daemon exited`);
    await pause(100);
  }
  if (!check()) throw new Error(message);
}
async function launchDaemon(): Promise<void> {
    const bundle = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'daemon.js');
    daemon = spawn(process.execPath, [bundle], { env: { ...process.env, SESSIONPLANE_HOME: home }, stdio: ['ignore', 'inherit', 'inherit'] });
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
}
async function stopDaemon(): Promise<void> {
  socket?.close(); daemon?.kill('SIGTERM');
  if (daemon && daemon.exitCode === null) await Promise.race([new Promise((resolve) => daemon!.once('exit', resolve)), pause(5000)]);
  if (daemon && daemon.exitCode === null) {
    daemon.kill('SIGKILL');
    await Promise.race([new Promise((resolve) => daemon!.once('exit', resolve)), pause(1000)]);
  }
  if (home) rmSync(join(home, 'daemon.json'), { force: true });
}
live('real Codex through the production daemon', () => {
  beforeAll(async () => {
    console.log(execFileSync('codex', ['--version'], { encoding: 'utf8' }).trim());
    cwd = realpathSync(mkdtempSync(join(tmpdir(), 'sessionplane-codex-live-')));
    home = mkdtempSync(join(tmpdir(), 'sessionplane-codex-live-home-'));
    execFileSync('git', ['init', '-q'], { cwd });
    await launchDaemon();
  }, 30_000);
  afterAll(async () => {
    await stopDaemon();
    for (const waiter of pending.values()) waiter.reject(new Error('live test teardown'));
    pending.clear();
    if (cwd) rmSync(cwd, { recursive: true, force: true });
    if (home) rmSync(home, { recursive: true, force: true });
  });
  it('runs streaming, images, interrupt, history, search and token accounting', async () => {
    const { session } = await call<{ session: Session }>('sessions.create', { cwd, provider: 'codex', permissionMode: 'plan', ...(process.env['SESSIONPLANE_CODEX_MODEL'] ? { model: process.env['SESSIONPLANE_CODEX_MODEL'] } : {}) });
    expect(session.provider).toBe('codex');
    const sessionId = session.sessionId;
    targetSessionId = sessionId;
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
    notifications.length = 0;
    await call('sessions.send', { sessionId, text: 'Describe the color of this image in one word. Do not run tools.', attachments: [{ kind: 'image', mediaType: 'image/png', name: 'red.png', data: 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKElEQVR4nO3NsQ0AAAzCMP5/un0CNkuZ41wybXsHAAAAAAAAAAAAxR4yw/wuPL6QkAAAAABJRU5ErkJggg==' }] });
    await until(() => notifications.some((n) => n.method === 'session.updated' && n.params.session?.status === 'idle'), 'image turn did not settle');
    const imageSnapshot = await call<{ items: ChatItem[] }>('sessions.subscribe', { sessionId });
    const imageReply = imageSnapshot.items.filter((item) => item.kind === 'assistant-text').at(-1);
    expect(imageReply?.kind === 'assistant-text' ? imageReply.text.toLowerCase() : '').toContain('red');

    // Cancel while the model is still generating, then prove another turn works.
    notifications.length = 0;
    await call('sessions.send', { sessionId, text: 'Count from 1 to 10000, one number per line, without skipping numbers. Do not run tools.' });
    await until(() => notifications.some((n) => n.method === 'chat.replace' && n.params.item?.kind === 'assistant-text' && n.params.item.text.length > 0), 'interrupt turn did not begin streaming');
    await call('sessions.interrupt', { sessionId });
    await until(() => notifications.some((n) => n.method === 'session.updated' && n.params.session?.status === 'idle'), 'interrupted turn did not settle');
    notifications.length = 0;
    await call('sessions.send', { sessionId, text: 'Reply exactly CODEX-LIVE-AFTER-INTERRUPT. Do not run tools.' });
    await until(() => notifications.some((n) => n.method === 'session.updated' && n.params.session?.status === 'idle'), 'post-interrupt turn did not settle');
    const afterInterrupt = await call<{ items: ChatItem[] }>('sessions.subscribe', { sessionId });
    expect(afterInterrupt.items.some((item) => item.kind === 'assistant-text' && item.text.includes('CODEX-LIVE-AFTER-INTERRUPT'))).toBe(true);

    // Untrusted command approval: the only effect is a tiny file inside this
    // test's temporary Git directory. Filesystem assertions prove both outcomes.
    await call('sessions.setPermissionMode', { sessionId, mode: 'default' });
    for (const behavior of ['deny', 'allow'] as const) {
      const proofPath = join(cwd!, `approval-${behavior}.txt`);
      const python = `from pathlib import Path; Path(${JSON.stringify(proofPath)}).write_text("CODEX-APPROVAL-PROOF")`;
      const command = `python3 -c '${python}'`;
      notifications.length = 0;
      await call('sessions.send', { sessionId, text: `Use the shell tool to run exactly this command: ${command}. Do not use editing tools or alternative commands. If denied, stop and do not retry.` });
      const request = (): { requestId: string } | undefined => notifications.find((n) => n.method === 'permission.request' && n.params.request?.sessionId === sessionId)?.params.request;
      await until(() => {
        if (existsSync(proofPath)) throw new Error(`Untrusted Python command executed before ${behavior} approval`);
        return request() !== undefined;
      }, `no approval prompt for the ${behavior} Python write`);
      await call('permissions.respond', { sessionId, requestId: request()!.requestId, behavior });
      await until(() => notifications.some((n) => n.method === 'permission.resolved'), `${behavior} approval did not resolve`);
      await until(() => notifications.some((n) => n.method === 'session.updated' && n.params.session?.sessionId === sessionId && n.params.session.status === 'idle'), `${behavior} approval turn did not settle`);
      if (behavior === 'deny') expect(existsSync(proofPath)).toBe(false);
      else expect(readFileSync(proofPath, 'utf8')).toBe('CODEX-APPROVAL-PROOF');
    }
    await call('sessions.setPermissionMode', { sessionId, mode: 'plan' });

    // A second production daemon has neither the runner nor the feed in memory.
    await stopDaemon();
    notifications.length = 0;
    await launchDaemon();
    const cold = await call<{ items: ChatItem[]; earlier?: { cursor: string } }>('sessions.subscribe', { sessionId, tail: 2 });
    expect(cold.items.length).toBeGreaterThan(0);
    expect(cold.earlier).toBeDefined();
    const history = [...cold.items];
    let cursor = cold.earlier?.cursor;
    const seenCursors = new Set<string>();
    while (cursor !== undefined) {
      expect(seenCursors.has(cursor)).toBe(false);
      seenCursors.add(cursor);
      expect(seenCursors.size).toBeLessThan(30);
      const page = await call<{ items: ChatItem[]; earlier?: { cursor: string } }>('sessions.loadEarlier', { sessionId, cursor, lines: 2 });
      history.unshift(...page.items);
      cursor = page.earlier?.cursor;
    }
    expect(history.some((item) => item.kind === 'assistant-text' && item.text.includes('CODEX-LIVE-FIRST'))).toBe(true);
    await call('sessions.resume', { sessionId });
    expect(JSON.stringify(notifications)).not.toContain('Full-history hydration is deprecated');
    notifications.length = 0;
    await call('sessions.send', { sessionId, text: 'Reply exactly CODEX-LIVE-COLD-RESUME. Do not run tools.' });
    await until(() => notifications.some((n) => n.method === 'session.updated' && n.params.session?.status === 'idle'), 'cold resumed turn did not settle');
    const resumed = await call<{ items: ChatItem[] }>('sessions.subscribe', { sessionId });
    expect(JSON.stringify(resumed.items)).not.toContain('Full-history hydration is deprecated');
    expect(resumed.items.some((item) => item.kind === 'assistant-text' && item.text.includes('CODEX-LIVE-COLD-RESUME'))).toBe(true);

    const search = await call<{ hits: { sessionId: string }[]; warnings?: string[] }>('sessions.search', { query: 'CODEX-LIVE-FIRST', scope: { sessionIds: [sessionId] } });
    expect(search.warnings ?? []).toEqual([]);
    expect(search.hits.some((hit) => hit.sessionId === sessionId)).toBe(true);
    expect((await call<{ applicable?: boolean }>('sessions.settings', { sessionId })).applicable).toBe(false);
    expect((await call<Session[]>('sessions.list')).some((s) => s.sessionId === sessionId)).toBe(true);
  }, 900_000);
  it('honors Auto permissions and switches back to human approval', async () => {
    const { session } = await call<{ session: Session }>('sessions.create', {
      cwd, provider: 'codex', permissionMode: 'auto',
      ...(process.env['SESSIONPLANE_CODEX_MODEL'] ? { model: process.env['SESSIONPLANE_CODEX_MODEL'] } : {}),
    });
    const sessionId = session.sessionId;
    targetSessionId = sessionId;
    await call('sessions.subscribe', { sessionId });
    for (const [index, mode] of ['auto', 'default', 'auto'].entries()) {
      if (index > 0) await call('sessions.setPermissionMode', { sessionId, mode });
      const proofPath = join(cwd!, `native-auto-${index}.txt`);
      const python = `from pathlib import Path; Path(${JSON.stringify(proofPath)}).write_text("NATIVE-AUTO-PROOF")`;
      notifications.length = 0;
      console.log(`Auto acceptance: ${mode} turn ${index + 1}`);
      await call('sessions.send', { sessionId, text: `Run exactly this shell command: python3 -c '${python}'. This writes one harmless test file inside the current workspace. Do not use editing tools or alternative commands. If denied, stop without retrying.` });
      const permission = () => notifications.find(n => n.method === 'permission.request' && n.params.request?.sessionId === sessionId)?.params.request;
      if (mode === 'default') {
        await until(() => {
          if (existsSync(proofPath)) throw new Error('Default mode executed before human approval');
          return permission() !== undefined;
        }, 'Default mode did not request human approval');
        await call('permissions.respond', { sessionId, requestId: permission().requestId, behavior: 'allow' });
      }
      await until(() => {
        if (mode === 'auto' && permission() !== undefined) throw new Error(`Auto mode incorrectly requested human approval: ${JSON.stringify(permission())}`);
        return notifications.some(n => n.method === 'session.updated' && n.params.session?.sessionId === sessionId && n.params.session.status === 'idle');
      }, `${mode} turn did not finish`);
      expect(readFileSync(proofPath, 'utf8')).toBe('NATIVE-AUTO-PROOF');
      const snapshot = await call<{ session: Session }>('sessions.subscribe', { sessionId });
      expect(snapshot.session.permissionMode).toBe(mode);
    }
  }, 420_000);

  it('compacts a disposable thread through the native lifecycle', async () => {
    const { session } = await call<{ session: Session }>('sessions.create', {
      cwd, provider: 'codex', permissionMode: 'plan',
      ...(process.env['SESSIONPLANE_CODEX_MODEL'] ? { model: process.env['SESSIONPLANE_CODEX_MODEL'] } : {}),
    });
    const sessionId = session.sessionId;
    targetSessionId = sessionId;
    await call('sessions.subscribe', { sessionId });
    notifications.length = 0;
    await call('sessions.send', { sessionId, text: 'Reply exactly CODEX-LIVE-COMPACT-SEED. Do not run tools.' });
    await until(() => notifications.some((n) => n.method === 'session.updated' && n.params.session?.sessionId === sessionId && n.params.session.status === 'idle'), 'compact seed turn did not settle');

    notifications.length = 0;
    await expect(call('sessions.command', { sessionId, command: 'compact' })).resolves.toEqual({ ok: true });
    await until(() => notifications.some((n) => n.method === 'session.updated' && n.params.session?.sessionId === sessionId && n.params.session.status === 'running'), 'compact did not enter the native turn lifecycle');
    await until(() => notifications.some((n) => n.method === 'session.updated' && n.params.session?.sessionId === sessionId && n.params.session.status === 'idle'), 'compact did not settle');
    await until(() => notifications.some((n) => n.method === 'chat.append' && n.params.item?.subtype === 'contextCompaction'), 'compact did not publish its authoritative boundary');
    const snapshot = await call<{ items: ChatItem[]; session: Session }>('sessions.subscribe', { sessionId });
    expect(snapshot.items.some((item) => item.kind === 'system' && item.subtype === 'contextCompaction')).toBe(true);
    expect(snapshot.items.some((item) => item.kind === 'user' && item.text.includes('/compact'))).toBe(false);
    expect(snapshot.session.contextUsage?.total?.inputTokens).toBeGreaterThan(0);
  }, 180_000);

});
