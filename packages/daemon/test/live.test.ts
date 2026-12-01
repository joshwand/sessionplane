// Live characterization test: drives a real Claude Code session end-to-end
// through the daemon exactly as it ships — the built dist/daemon.js spawned as
// a subprocess, driven over WS. (Running the SDK inside the vitest process
// itself suppresses its stream events, so the in-process shape is untestable
// here; production shape is what matters anyway.)
//
// Opt-in: SESSIONPLANE_LIVE=1 npx vitest run test/live.test.ts
// Uses the developer's real ~/.claude and subscription; keeps turns tiny.

import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, realpathSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const LIVE = process.env['SESSIONPLANE_LIVE'] === '1';
const describeLive = LIVE ? describe : describe.skip;

const daemonBundle = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'daemon.js');

let workDir: string;
let sessionplaneHome: string;
let sessionId: string;
let daemon: ChildProcess | undefined;
let port = 0;
let token = '';

describeLive('live SDK runner (production daemon)', () => {
  beforeAll(async () => {
    workDir = realpathSync(mkdtempSync(join(tmpdir(), 'sessionplane-live-')));
    execFileSync('git', ['init', '-q'], { cwd: workDir });
    sessionId = randomUUID();
    sessionplaneHome = mkdtempSync(join(tmpdir(), 'sessionplane-live-home-'));
    // Seed a real one-turn session with the CLI so we exercise CLI->SDK resume.
    execFileSync(
      'claude',
      ['-p', 'Reply with exactly: SEEDED', '--session-id', sessionId, '--model', 'haiku'],
      { cwd: workDir, timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    daemon = spawn(process.execPath, [daemonBundle], {
      env: { ...process.env, SESSIONPLANE_HOME: sessionplaneHome },
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    const deadline = Date.now() + 10_000;
    let info: { port: number; token: string } | undefined;
    while (Date.now() < deadline && info === undefined) {
      try {
        info = JSON.parse(readFileSync(join(sessionplaneHome, 'daemon.json'), 'utf8'));
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    if (info === undefined) throw new Error('daemon did not start');
    port = info.port;
    token = info.token;
  }, 180_000);

  afterAll(async () => {
    daemon?.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 500));
    rmSync(workDir, { recursive: true, force: true });
    rmSync(sessionplaneHome, { recursive: true, force: true });
  });

  it(
    'resumes the CLI-seeded session, streams deltas, lands the reply in the transcript',
    async () => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
      await new Promise<void>((resolve, reject) => {
        socket.once('open', resolve);
        socket.once('error', reject);
      });
      const notifications: { method: string; params: Record<string, unknown> }[] = [];
      let nextId = 1;
      const pending = new Map<number, (v: { result?: unknown; error?: { message: string } }) => void>();
      socket.on('message', (data) => {
        const m = JSON.parse(String(data));
        if (m.id !== undefined) pending.get(m.id)?.(m);
        else notifications.push({ method: m.method, params: m.params });
      });
      const call = async <T>(method: string, params: unknown): Promise<T> => {
        const id = nextId++;
        socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
        const response = await new Promise<{ result?: unknown; error?: { message: string } }>(
          (resolve) => pending.set(id, resolve),
        );
        if (response.error) throw new Error(response.error.message);
        return response.result as T;
      };

      const snapshot = await call<{ items: { kind: string }[] }>('sessions.subscribe', { sessionId });
      expect(snapshot.items.length).toBeGreaterThan(0);

      await call('sessions.resume', { sessionId });
      await call('sessions.send', { sessionId, text: 'Reply with exactly: RESUMED-OK' });

      const deadline = Date.now() + 120_000;
      const sawReply = (): boolean =>
        notifications.some(
          (n) =>
            (n.method === 'chat.append' || n.method === 'chat.delta') &&
            JSON.stringify(n.params).includes('RESUMED-OK'),
        );
      while (Date.now() < deadline && !sawReply()) {
        await new Promise((r) => setTimeout(r, 250));
      }
      // Grace period so trailing deltas/appends land before assertions.
      await new Promise((r) => setTimeout(r, 3_000));
      expect(sawReply()).toBe(true);

      // Streaming deltas arrived during the turn, not just the final append.
      expect(notifications.filter((n) => n.method === 'chat.delta').length).toBeGreaterThan(0);

      // Status settled after the turn.
      const settleDeadline = Date.now() + 15_000;
      const lastStatus = (): string =>
        ([...notifications].reverse().find((n) => n.method === 'session.updated')?.params as
          | { session: { status: string } }
          | undefined)?.session.status ?? 'missing';
      while (Date.now() < settleDeadline && lastStatus() !== 'idle') {
        await new Promise((r) => setTimeout(r, 250));
      }
      expect(lastStatus()).toBe('idle');

      // Spend: the SDK's own dollar figure for the turn we just paid for.
      // Nothing on disk carries cost, so this is the only path that can
      // produce it, and the only place it can be checked against reality.
      const lastSession = ([...notifications]
        .reverse()
        .find((n) => n.method === 'session.updated')?.params as
        | { session: { costUsd?: number } }
        | undefined)?.session;
      console.log('live costUsd after one haiku turn:', lastSession?.costUsd);
      expect(typeof lastSession?.costUsd).toBe('number');
      expect(lastSession?.costUsd).toBeGreaterThan(0);
      // A haiku turn this small is fractions of a cent; a figure in dollars
      // would mean the running total was being summed instead of replaced.
      expect(lastSession?.costUsd).toBeLessThan(1);

      socket.close();
    },
    180_000,
  );

  it(
    'runs a permission round-trip: Bash tool call is held, approved via RPC, then executes',
    async () => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
      await new Promise<void>((resolve, reject) => {
        socket.once('open', resolve);
        socket.once('error', reject);
      });
      const notifications: { method: string; params: Record<string, unknown> }[] = [];
      let nextId = 1;
      const pending = new Map<number, (v: { result?: unknown; error?: { message: string } }) => void>();
      socket.on('message', (data) => {
        const m = JSON.parse(String(data));
        if (m.id !== undefined) pending.get(m.id)?.(m);
        else notifications.push({ method: m.method, params: m.params });
      });
      const call = async <T>(method: string, params: unknown): Promise<T> => {
        const id = nextId++;
        socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
        const response = await new Promise<{ result?: unknown; error?: { message: string } }>(
          (resolve) => pending.set(id, resolve),
        );
        if (response.error) throw new Error(response.error.message);
        return response.result as T;
      };

      await call('sessions.subscribe', { sessionId });
      await call('sessions.resume', { sessionId });
      // perl is not in typical Bash allowlists, so under default permission
      // mode this must reach canUseTool rather than auto-approving.
      await call('sessions.send', {
        sessionId,
        text:
          'Use the Bash tool to run exactly this command and nothing else: ' +
          `perl -e 'print "PERM-PROOF\\n"'`,
      });

      type PermissionRequestParams = {
        request: { sessionId: string; requestId: string; toolName: string; input: unknown };
      };
      const findRequest = (): PermissionRequestParams['request'] | undefined =>
        (
          notifications.find((n) => n.method === 'permission.request')?.params as
            | PermissionRequestParams
            | undefined
        )?.request;

      const requestDeadline = Date.now() + 120_000;
      while (Date.now() < requestDeadline && findRequest() === undefined) {
        await new Promise((r) => setTimeout(r, 250));
      }
      const request = findRequest();
      expect(request).toBeDefined();
      if (request === undefined) return;
      expect(request.sessionId).toBe(sessionId);
      expect(request.toolName).toBe('Bash');
      expect(JSON.stringify(request.input)).toContain('PERM-PROOF');

      await call('permissions.respond', {
        sessionId,
        requestId: request.requestId,
        behavior: 'allow',
      });

      const resolvedAndRan = (): boolean =>
        notifications.some((n) => n.method === 'permission.resolved') &&
        notifications.some(
          (n) =>
            (n.method === 'chat.append' || n.method === 'chat.replace') &&
            JSON.stringify(n.params).includes('PERM-PROOF') &&
            JSON.stringify(n.params).includes('tool'),
        );
      const runDeadline = Date.now() + 120_000;
      while (Date.now() < runDeadline && !resolvedAndRan()) {
        await new Promise((r) => setTimeout(r, 250));
      }
      expect(notifications.some((n) => n.method === 'permission.resolved')).toBe(true);
      // The approved tool actually ran: its result (containing the marker
      // output) landed in the transcript feed.
      const toolItems = notifications
        .filter((n) => n.method === 'chat.append' || n.method === 'chat.replace')
        .map((n) => (n.params as { item?: { kind?: string } }).item)
        .filter((item): item is { kind?: string } => item !== undefined)
        .filter((item) => item.kind === 'tool');
      expect(JSON.stringify(toolItems)).toContain('PERM-PROOF');

      socket.close();
    },
    240_000,
  );
});
