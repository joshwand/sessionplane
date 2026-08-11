// Runner plumbing through the full RPC path, using a scripted FakeRunner.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DaemonServer } from '../src/server.js';
import type {
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'vsagent-runner-'));
const SESSION = 'cccccccc-1111-2222-3333-444444444444';

class FakeRunner implements Runner {
  readonly kind = 'fake';
  status: RunnerStatus = 'starting';
  sent: string[] = [];
  decisions: PermissionDecision[] = [];
  interrupted = 0;
  startOptions: RunnerStartOptions | undefined;
  permissionMode: string | undefined;
  constructor(readonly events: RunnerEvents) {}

  async start(options: RunnerStartOptions): Promise<void> {
    this.startOptions = options;
    this.status = 'idle';
    this.events.onStatus('idle');
  }

  async setPermissionMode(mode: string): Promise<void> {
    this.permissionMode = mode;
  }

  send(text: string): void {
    this.sent.push(text);
    this.status = 'running';
    this.events.onStatus('running');
    // Scripted turn: delta, permission request, then back to idle when resolved.
    this.events.onDelta('text', 'thinking about it… ');
    this.events.onPermissionRequest({ requestId: 'req-1', toolName: 'Bash', input: { command: 'ls' } });
  }

  respondPermission(requestId: string, decision: PermissionDecision): boolean {
    if (requestId !== 'req-1') return false;
    this.decisions.push(decision);
    this.events.onPermissionResolved(requestId);
    this.events.onDelta('text', decision.behavior === 'allow' ? 'ran it' : 'skipped it');
    this.status = 'idle';
    this.events.onStatus('idle');
    return true;
  }

  async interrupt(): Promise<void> {
    this.interrupted += 1;
    this.status = 'idle';
    this.events.onStatus('idle');
  }

  async stop(): Promise<void> {
    this.status = 'exited';
    this.events.onStatus('exited');
  }
}

let server: DaemonServer;
let port: number;
let token: string;
let lastRunner: FakeRunner | undefined;

beforeAll(async () => {
  const projectDir = join(fixtureRoot, '.claude', 'projects', '-Users-test-beta');
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(
    join(projectDir, `${SESSION}.jsonl`),
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      parentUuid: null,
      sessionId: SESSION,
      cwd: '/Users/test/beta',
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: 'hello' },
    }) + '\n',
  );
  server = new DaemonServer({
    claudeDir: join(fixtureRoot, '.claude'),
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    vsagentDir: join(fixtureRoot, '.vsagent'),
  });
  server.runnerFactory = (events) => {
    lastRunner = new FakeRunner(events);
    return lastRunner;
  };
  const info = await server.listen();
  port = info.port;
  token = info.token;
});

afterAll(async () => {
  await server.close();
  rmSync(fixtureRoot, { recursive: true, force: true });
});

async function connect() {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  let nextId = 1;
  const pending = new Map<number, (v: { result?: unknown; error?: { code: number; message: string } }) => void>();
  const notifications: { method: string; params: Record<string, unknown> }[] = [];
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) pending.get(m.id)?.(m);
    else notifications.push({ method: m.method, params: m.params });
  });
  return {
    notifications,
    close: () => socket.close(),
    async call<T>(method: string, params: unknown = {}): Promise<T> {
      const id = nextId++;
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      const response = await new Promise<{ result?: unknown; error?: { code: number; message: string } }>(
        (resolve) => pending.set(id, resolve),
      );
      if (response.error) throw new Error(`${response.error.code}: ${response.error.message}`);
      return response.result as T;
    },
  };
}

async function eventually(check: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  expect(check()).toBe(true);
}

describe('runner RPC plumbing', () => {
  it('send before resume fails with NotAttached', async () => {
    const client = await connect();
    await expect(client.call('sessions.send', { sessionId: SESSION, text: 'hi' })).rejects.toThrow(
      /-32002/,
    );
    client.close();
  });

  it('resume, send, delta, permission round-trip, status updates', async () => {
    const client = await connect();
    await client.call('sessions.subscribe', { sessionId: SESSION });
    await client.call('sessions.resume', { sessionId: SESSION });
    expect(lastRunner).toBeDefined();

    await client.call('sessions.send', { sessionId: SESSION, text: 'do the thing' });
    expect(lastRunner?.sent).toEqual(['do the thing']);

    // Delta reaches subscribers, permission request arrives.
    await eventually(() => client.notifications.some((n) => n.method === 'chat.delta'));
    await eventually(() => client.notifications.some((n) => n.method === 'permission.request'));

    const request = client.notifications.find((n) => n.method === 'permission.request')!
      .params as { request: { requestId: string; toolName: string } };
    expect(request.request.toolName).toBe('Bash');

    await client.call('permissions.respond', {
      sessionId: SESSION,
      requestId: request.request.requestId,
      behavior: 'allow',
    });
    await eventually(() => client.notifications.some((n) => n.method === 'permission.resolved'));

    // Status flowed: running (on send) then idle (after permission).
    const statuses = (): string[] =>
      client.notifications
        .filter((n) => n.method === 'session.updated')
        .map((n) => (n.params as { session: { status: string } }).session.status);
    await eventually(() => statuses()[statuses().length - 1] === 'idle');
    expect(statuses()).toContain('running');

    // Attached sessions surface as such.
    const updated = client.notifications
      .filter((n) => n.method === 'session.updated')
      .map((n) => (n.params as { session: { liveness: string } }).session.liveness);
    expect(updated).toContain('attached');
    client.close();
  });

  it('interrupt reaches the runner', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    await client.call('sessions.interrupt', { sessionId: SESSION });
    expect(lastRunner?.interrupted).toBeGreaterThan(0);
    client.close();
  });

  it('creates a fresh session: listed, subscribable, sendable before any transcript exists', async () => {
    const client = await connect();
    const { session } = await client.call<{
      session: { sessionId: string; project: { rootPath: string }; liveness: string };
    }>('sessions.create', {
      cwd: fixtureRoot,
      model: 'haiku',
      permissionMode: 'acceptEdits',
    });
    expect(session.project.rootPath).toBe(fixtureRoot);
    expect(session.liveness).toBe('attached');
    expect(lastRunner?.startOptions).toMatchObject({
      sessionId: session.sessionId,
      cwd: fixtureRoot,
      fresh: true,
      model: 'haiku',
      permissionMode: 'acceptEdits',
    });

    const listed = await client.call<{ sessionId: string }[]>('sessions.list', {});
    expect(listed.map((s) => s.sessionId)).toContain(session.sessionId);

    const snapshot = await client.call<{ items: unknown[] }>('sessions.subscribe', {
      sessionId: session.sessionId,
    });
    expect(snapshot.items).toEqual([]);

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'first prompt' });
    expect(lastRunner?.sent).toContain('first prompt');
    client.close();
  });

  it('creates a session in a fresh worktree when asked', async () => {
    const repoDir = join(fixtureRoot, 'repo');
    mkdirSync(repoDir, { recursive: true });
    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@t',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@t',
    };
    execFileSync('git', ['-C', repoDir, 'init', '-q'], { env: gitEnv });
    writeFileSync(join(repoDir, 'file.txt'), 'x\n');
    execFileSync('git', ['-C', repoDir, 'add', '.'], { env: gitEnv });
    execFileSync('git', ['-C', repoDir, 'commit', '-q', '-m', 'init'], { env: gitEnv });

    const client = await connect();
    const { session } = await client.call<{
      session: {
        sessionId: string;
        project: { rootPath: string };
        worktreePath?: string;
        gitBranch?: string;
      };
    }>('sessions.create', { cwd: repoDir, worktree: true });

    expect(session.worktreePath).toContain(join(repoDir, '.claude', 'worktrees'));
    expect(session.gitBranch).toMatch(/^worktree-[0-9a-f]{8}$/);
    expect(session.project.rootPath).toBe(session.worktreePath);
    expect(lastRunner?.startOptions?.cwd).toBe(session.worktreePath);
    // The worktree really exists on the right branch.
    const branch = execFileSync('git', ['-C', session.worktreePath!, 'branch', '--show-current'], {
      encoding: 'utf8',
    }).trim();
    expect(branch).toBe(session.gitBranch);

    await expect(
      client.call('sessions.create', { cwd: join(fixtureRoot, '.claude'), worktree: true }),
    ).rejects.toThrow(/not a git repository/);
    client.close();
  });

  it('rejects sessions.create with a bogus cwd', async () => {
    const client = await connect();
    await expect(
      client.call('sessions.create', { cwd: '/nonexistent/nowhere' }),
    ).rejects.toThrow(/not a directory/);
    client.close();
  });

  it('setPermissionMode reaches the runner and requires attachment', async () => {
    const client = await connect();
    // A fresh session so lastRunner is unambiguously this session's runner.
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
    });
    await client.call('sessions.setPermissionMode', {
      sessionId: session.sessionId,
      mode: 'plan',
    });
    expect(lastRunner?.permissionMode).toBe('plan');
    await expect(
      client.call('sessions.setPermissionMode', {
        sessionId: 'dddddddd-1111-2222-3333-444444444444',
        mode: 'plan',
      }),
    ).rejects.toThrow(/-32002/);
    client.close();
  });

  it('permissions.respond carries updatedInput through to the runner intact', async () => {
    const client = await connect();
    // Fresh session so lastRunner is unambiguously this session's runner.
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
    });
    // Trigger the scripted permission request (req-1).
    await client.call('sessions.send', { sessionId: session.sessionId, text: 'go' });
    const updatedInput = { command: 'ls -la', timeout: 5000 };
    await client.call('permissions.respond', {
      sessionId: session.sessionId,
      requestId: 'req-1',
      behavior: 'allow',
      updatedInput,
    });
    expect(lastRunner?.decisions).toEqual([{ behavior: 'allow', updatedInput }]);
    client.close();
  });

  it('responding to an unknown permission errors cleanly', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    await expect(
      client.call('permissions.respond', {
        sessionId: SESSION,
        requestId: 'nope',
        behavior: 'deny',
      }),
    ).rejects.toThrow(/-32002/);
    client.close();
  });
});
