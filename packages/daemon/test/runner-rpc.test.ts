// Runner plumbing through the full RPC path, using a scripted FakeRunner.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PERMISSION_MODES } from '@sessionplane/protocol';

import { DaemonServer } from '../src/server.js';
import type {
  ModelChoice,
  PermissionDecision,
  Runner,
  RunnerContextUsage,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';
import type { UserContentBlock } from '../src/attachments.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-runner-'));
const SESSION = 'cccccccc-1111-2222-3333-444444444444';

class FakeRunner implements Runner {
  readonly kind = 'fake';
  status: RunnerStatus = 'starting';
  sent: string[] = [];
  sentAttachments: (readonly UserContentBlock[] | undefined)[] = [];
  decisions: PermissionDecision[] = [];
  interrupted = 0;
  deferInterrupt = false;
  interruptError: Error | undefined;
  sendError: Error | undefined;
  private acknowledgeInterrupt: (() => void) | undefined;
  startOptions: RunnerStartOptions | undefined;
  permissionMode: string | undefined;
  model: string | undefined;
  modelList: ModelChoice[] = [
    { value: 'sonnet', displayName: 'Sonnet', description: 'balanced' },
    { value: 'opus', displayName: 'Opus' },
  ];
  contextUsage: RunnerContextUsage = { usedTokens: 12_000, maxTokens: 200_000 };
  constructor(readonly events: RunnerEvents) {}

  async start(options: RunnerStartOptions): Promise<void> {
    this.startOptions = options;
    this.status = 'idle';
    this.events.onStatus('idle');
  }

  async setPermissionMode(mode: string): Promise<void> {
    this.permissionMode = mode;
    this.events.onPermissionModeChanged?.(mode);
  }

  async setModel(model: string): Promise<void> {
    this.model = model;
    this.events.onModelChanged?.(model);
  }

  async listModels(): Promise<ModelChoice[]> {
    return this.modelList;
  }

  async getContextUsage(): Promise<RunnerContextUsage> {
    return this.contextUsage;
  }

  send(text: string, attachments?: readonly UserContentBlock[]): void {
    if (this.sendError !== undefined) throw this.sendError;
    this.sent.push(text);
    this.sentAttachments.push(attachments);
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
    if (this.interruptError !== undefined) throw this.interruptError;
    if (this.deferInterrupt) {
      await new Promise<void>((resolve) => {
        this.acknowledgeInterrupt = resolve;
      });
      return;
    }
    this.yield();
  }

  yield(): void {
    this.status = 'idle';
    this.events.onStatus('idle');
  }

  acknowledge(): void {
    const acknowledge = this.acknowledgeInterrupt;
    this.acknowledgeInterrupt = undefined;
    acknowledge?.();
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
    stateDir: join(fixtureRoot, '.sessionplane'),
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
  it('keeps a runner attached after a recoverable error: send, permission respond and interrupt still reach it', async () => {
    const client = await connect();
    const sessionId = (await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: fixtureRoot })).session.sessionId;
    await client.call('sessions.subscribe', { sessionId });
    const runner = lastRunner!;
    runner.status = 'error';
    runner.events.onStatus('error', 'turn failed', { errorType: 'error_during_execution' }, true);
    await eventually(() => client.notifications.some(n => n.method === 'session.updated' && n.params.session.status === 'error'));

    await client.call('sessions.send', { sessionId, text: 'after the error' });
    expect(runner.sent).toEqual(['after the error']);
    await eventually(() => client.notifications.some(n => n.method === 'permission.request'));
    await client.call('permissions.respond', { sessionId, requestId: 'req-1', behavior: 'allow' });
    expect(runner.decisions).toEqual([{ behavior: 'allow' }]);
    await client.call('sessions.interrupt', { sessionId });
    expect(runner.interrupted).toBe(1);
    client.close();
  });

  it('answers a permission raised after a recoverable error', async () => {
    const client = await connect();
    const sessionId = (await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: fixtureRoot })).session.sessionId;
    await client.call('sessions.subscribe', { sessionId });
    const runner = lastRunner!;
    runner.events.onStatus('error', 'turn failed', undefined, true);
    runner.events.onPermissionRequest({ requestId: 'req-1', toolName: 'AskUserQuestion', input: {} });
    await eventually(() => client.notifications.some(n => n.method === 'permission.request'));
    await client.call('permissions.respond', { sessionId, requestId: 'req-1', behavior: 'allow' });
    expect(runner.decisions).toHaveLength(1);
    client.close();
  });

  it('detaches a runner whose loop fails after a recoverable error', async () => {
    const client = await connect();
    const sessionId = (await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: fixtureRoot })).session.sessionId;
    await client.call('sessions.subscribe', { sessionId });
    const runner = lastRunner!;
    runner.events.onStatus('error', 'turn failed', undefined, true);
    runner.events.onStatus('error', 'loop died');
    await expect(client.call('sessions.send', { sessionId, text: 'x' })).rejects.toThrow();
    expect(runner.sent).toEqual([]);
    client.close();
  });

  it('a turn after a recoverable error clears the error status and detail', async () => {
    const client = await connect();
    const sessionId = (await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: fixtureRoot })).session.sessionId;
    await client.call('sessions.subscribe', { sessionId });
    const runner = lastRunner!;
    runner.status = 'error';
    runner.events.onStatus('error', 'turn failed', undefined, true);
    await eventually(() => client.notifications.some(n => n.method === 'session.updated' && n.params.session.status === 'error'));
    const errored = await client.call<{ session: { status: string; statusDetail?: string } }>('sessions.subscribe', { sessionId });
    expect(errored.session.status).toBe('error');
    expect(errored.session.statusDetail).toContain('turn failed');

    await client.call('sessions.send', { sessionId, text: 'retry' });
    await client.call('permissions.respond', { sessionId, requestId: 'req-1', behavior: 'allow' });
    await eventually(() => client.notifications.some(n => n.method === 'session.updated' && n.params.session.status === 'idle'));
    const healed = await client.call<{ session: { status: string; statusDetail?: string } }>('sessions.subscribe', { sessionId });
    expect(healed.session.status).toBe('idle');
    expect(healed.session.statusDetail).toBeUndefined();
    client.close();
  });

  it('releases a staged interrupt-and-send when the interrupted turn ends in a recoverable error', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: fixtureRoot });
    const runner = lastRunner!;
    await client.call('sessions.send', { sessionId: session.sessionId, text: 'old turn' });
    runner.deferInterrupt = true;
    const replacement = client.call('sessions.interruptAndSend', { sessionId: session.sessionId, text: 'replacement turn' });
    await eventually(() => runner.interrupted === 1);
    runner.status = 'error';
    runner.events.onStatus('error', 'turn failed', undefined, true);
    runner.acknowledge();
    await expect(replacement).resolves.toMatchObject({ ok: true });
    expect(runner.sent).toEqual(['old turn', 'replacement turn']);
    client.close();
  });

  it('still detaches a runner whose error is not recoverable', async () => {
    const client = await connect();
    const sessionId = (await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: fixtureRoot })).session.sessionId;
    await client.call('sessions.subscribe', { sessionId });
    const runner = lastRunner!;
    runner.events.onStatus('error', 'loop died');
    await expect(client.call('sessions.send', { sessionId, text: 'x' })).rejects.toThrow();
    expect(runner.sent).toEqual([]);
    client.close();
  });

  it('preserves nested permission provenance in live delivery and pending replay', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
    });
    await client.call('sessions.subscribe', { sessionId: session.sessionId });
    const expected = {
      sessionId: session.sessionId,
      requestId: 'nested-request',
      toolName: 'Bash',
      input: { command: 'pwd' },
      agentId: 'agent-nested',
      toolUseId: 'tool-nested',
      taskProvenance: 'unresolved',
    };
    lastRunner?.events.onPermissionRequest({
      requestId: expected.requestId,
      toolName: expected.toolName,
      input: expected.input,
      agentId: expected.agentId,
      toolUseId: expected.toolUseId,
    });
    await eventually(() => client.notifications.some(n => n.method === 'permission.request'));
    expect(client.notifications.filter(n => n.method === 'permission.request').at(-1)?.params.request)
      .toEqual(expected);

    await expect(client.call('permissions.respond', {
      sessionId: `${session.sessionId}-wrong`, requestId: expected.requestId, behavior: 'allow',
    })).rejects.toThrow(/-32002/);
    expect(client.notifications.filter(n => n.method === 'permission.resolved')).toEqual([]);

    await client.call('sessions.unsubscribe', { sessionId: session.sessionId });
    client.notifications.length = 0;
    await client.call('sessions.subscribe', { sessionId: session.sessionId });
    expect(client.notifications.filter(n => n.method === 'permission.request').map(n => n.params.request))
      .toEqual([expected]);
    lastRunner?.events.onPermissionResolved(expected.requestId);
    client.close();
  });

  it('replays pending approvals on reopen and reconnect, and stops replaying after resolution', async () => {
    const first = await connect();
    const sessionId = (await first.call<{ session: { sessionId: string } }>('sessions.create', { cwd: fixtureRoot })).session.sessionId;
    await first.call('sessions.subscribe', { sessionId });
    await first.call('sessions.send', { sessionId, text: 'needs approval' });
    await eventually(() => first.notifications.some(n => n.method === 'permission.request'));
    const expected = {
      sessionId,
      requestId: 'req-1',
      toolName: 'Bash',
      input: { command: 'ls' },
      taskProvenance: 'unresolved',
    };
    await first.call('sessions.unsubscribe', { sessionId });
    first.notifications.length = 0;
    await first.call('sessions.subscribe', { sessionId });
    expect(first.notifications.filter(n => n.method === 'permission.request').map(n => n.params.request)).toEqual([expected]);
    first.close();

    const second = await connect();
    await second.call('sessions.subscribe', { sessionId });
    expect(second.notifications.filter(n => n.method === 'permission.request').map(n => n.params.request)).toEqual([expected]);
    await second.call('permissions.respond', { sessionId, requestId: 'req-1', behavior: 'deny' });
    expect(lastRunner?.decisions).toEqual([{ behavior: 'deny' }]);
    second.notifications.length = 0;
    await second.call('sessions.subscribe', { sessionId });
    expect(second.notifications.filter(n => n.method === 'permission.request')).toEqual([]);
    second.close();
  });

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

  it('interrupt-and-send waits for both runner yield and interrupt acknowledgement, preserving attachments', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: fixtureRoot });
    const runner = lastRunner!;
    await client.call('sessions.send', { sessionId: session.sessionId, text: 'old turn' });
    runner.deferInterrupt = true;

    const replacement = client.call<{ ok: true; attachedTokens?: { tokens: number; partial: boolean } }>('sessions.interruptAndSend', {
      sessionId: session.sessionId,
      text: 'replacement turn',
      attachments: [{ kind: 'text', text: 'const answer = 42;', name: 'answer.ts' }],
    });
    await eventually(() => runner.interrupted === 1);
    expect(runner.sent).toEqual(['old turn']);

    // A substrate can report the old turn settled before the interrupt RPC
    // resolves. The replacement still must wait for that acknowledgement.
    runner.yield();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(runner.sent).toEqual(['old turn']);

    runner.acknowledge();
    await expect(replacement).resolves.toEqual({
      ok: true,
      attachedTokens: { tokens: Math.ceil('const answer = 42;'.length / 4), partial: false },
    });
    expect(runner.sent).toEqual(['old turn', 'replacement turn']);
    expect(runner.sentAttachments.at(-1)).toEqual([
      { type: 'document', title: 'answer.ts', source: { type: 'text', media_type: 'text/plain', data: 'const answer = 42;' } },
    ]);
    client.close();
  });

  it('interrupt-and-send rejects a duplicate request and never sends after the interrupt fails', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: fixtureRoot });
    const runner = lastRunner!;
    await client.call('sessions.send', { sessionId: session.sessionId, text: 'old turn' });
    runner.deferInterrupt = true;
    const first = client.call('sessions.interruptAndSend', { sessionId: session.sessionId, text: 'first replacement' });
    await eventually(() => runner.interrupted === 1);
    await expect(client.call('sessions.interruptAndSend', {
      sessionId: session.sessionId, text: 'second replacement',
    })).rejects.toThrow(/-32600.*already pending/);
    runner.acknowledge();
    runner.yield();
    await expect(first).resolves.toEqual({ ok: true });

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'another old turn' });
    runner.interruptError = new Error('interrupt transport failed');
    await expect(client.call('sessions.interruptAndSend', {
      sessionId: session.sessionId, text: 'must not be delivered',
    })).rejects.toThrow(/interrupt transport failed/);
    expect(runner.sent).not.toContain('must not be delivered');

    const interruptsBeforeBadAttachment = runner.interrupted;
    await expect(client.call('sessions.interruptAndSend', {
      sessionId: session.sessionId,
      text: 'invalid attachment must not interrupt',
      attachments: [{ kind: 'image', mediaType: 'image/png', data: 'not-a-png' }],
    })).rejects.toThrow(/-32602/);
    expect(runner.interrupted).toBe(interruptsBeforeBadAttachment);
    client.close();
  });

  it('rechecks pending completion delivery when an interrupt fence is released without another idle event', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: fixtureRoot });
    const requests: string[] = [];
    (server as unknown as { jobCompletionDelivery: { request(): void; dispose(): void; drain(): Promise<void> } }).jobCompletionDelivery = {
      request: () => { requests.push('scan'); }, dispose() {}, async drain() {},
    };
    const runner = lastRunner!;

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'old turn' });
    runner.interruptError = new Error('interrupt transport failed');
    await expect(client.call('sessions.interruptAndSend', { sessionId: session.sessionId, text: 'replacement' })).rejects.toThrow(/interrupt transport failed/);
    expect(requests).toEqual(['scan']);

    runner.interruptError = undefined;
    runner.sendError = new Error('replacement send failed');
    runner.deferInterrupt = true;
    const replacement = client.call('sessions.interruptAndSend', { sessionId: session.sessionId, text: 'replacement again' });
    await eventually(() => runner.interrupted === 2);
    runner.yield(); // Existing availability scan sees the still-pending fence.
    runner.acknowledge();
    await expect(replacement).rejects.toThrow(/replacement send failed/);
    // No status follows the thrown replacement send. The final request is the
    // release edge that allows an already-idle target to receive completion.
    expect(requests).toEqual(['scan', 'scan', 'scan']);
    client.close();
  });

  it('interrupt-and-send uses the idle fast path and rejects when the runner exits while pending', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: fixtureRoot });
    const runner = lastRunner!;
    await expect(client.call('sessions.interruptAndSend', {
      sessionId: session.sessionId, text: 'idle replacement',
    })).resolves.toEqual({ ok: true });
    expect(runner.interrupted).toBe(0);
    expect(runner.sent).toEqual(['idle replacement']);

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'old turn' });
    runner.deferInterrupt = true;
    const replacement = client.call('sessions.interruptAndSend', {
      sessionId: session.sessionId, text: 'must not survive exit',
    });
    await eventually(() => runner.interrupted === 1);
    runner.events.onStatus('exited');
    await expect(replacement).rejects.toThrow(/stopped before the replacement/);
    expect(runner.sent).not.toContain('must not survive exit');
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

  it('setPermissionMode accepts every mode the SDK supports', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
    });
    for (const mode of PERMISSION_MODES) {
      await client.call('sessions.setPermissionMode', { sessionId: session.sessionId, mode });
      expect(lastRunner?.permissionMode).toBe(mode);
    }
    client.close();
  });

  it('setPermissionMode refuses an unsupported mode without touching the runner', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
    });
    await client.call('sessions.setPermissionMode', {
      sessionId: session.sessionId,
      mode: 'dontAsk',
    });
    await expect(
      client.call('sessions.setPermissionMode', {
        sessionId: session.sessionId,
        mode: 'yolo',
      }),
    ).rejects.toThrow(/-32602.*unsupported permission mode 'yolo'/);
    // The refusal left the last accepted mode in place.
    expect(lastRunner?.permissionMode).toBe('dontAsk');
    client.close();
  });

  it('sessions.create starts in a first-class mode and refuses an unsupported one', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      permissionMode: 'auto',
    });
    expect(lastRunner?.startOptions).toMatchObject({
      sessionId: session.sessionId,
      permissionMode: 'auto',
    });
    await expect(
      client.call('sessions.create', { cwd: fixtureRoot, permissionMode: 'yolo' }),
    ).rejects.toThrow(/-32602.*unsupported permission mode 'yolo'/);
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

// Model and context plumbing on a dedicated server, so runner attachment is
// fully controlled: the shared server above accumulates runners across tests.
describe('model and context RPC plumbing', () => {
  let modelServer: DaemonServer;
  let modelPort: number;
  let modelToken: string;
  let modelRunner: FakeRunner | undefined;

  // A cold session whose transcript carries a first-class permission mode.
  const MODE_SESSION = 'dddddddd-1111-2222-3333-444444444444';
  const MODE_SESSION_PERMISSION_MODE = 'auto';
  // A cold session whose transcript names a mode this build does not know, as
  // a transcript from another Claude Code version can.
  const ALIEN_MODE_SESSION = 'eeeeeeee-1111-2222-3333-444444444444';
  const ALIEN_PERMISSION_MODE = 'someFutureMode';
  // A cold session with no runner yet, used for the sessions.resume model param
  // test — distinct from SESSION so it is not already attached by an earlier
  // test in this shared-server describe block.
  const MODEL_PICK_SESSION = 'ffffffff-1111-2222-3333-444444444444';

  beforeAll(async () => {
    const projectDir = join(fixtureRoot, '.claude', 'projects', '-Users-test-beta');
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(
      join(projectDir, `${MODE_SESSION}.jsonl`),
      JSON.stringify({
        type: 'user',
        uuid: 'u1',
        parentUuid: null,
        sessionId: MODE_SESSION,
        cwd: '/Users/test/beta',
        permissionMode: MODE_SESSION_PERMISSION_MODE,
        timestamp: '2026-08-01T00:00:00.000Z',
        message: { role: 'user', content: 'hello' },
      }) + '\n',
    );
    writeFileSync(
      join(projectDir, `${ALIEN_MODE_SESSION}.jsonl`),
      JSON.stringify({
        type: 'user',
        uuid: 'u1',
        parentUuid: null,
        sessionId: ALIEN_MODE_SESSION,
        cwd: '/Users/test/beta',
        permissionMode: ALIEN_PERMISSION_MODE,
        timestamp: '2026-08-01T00:00:00.000Z',
        message: { role: 'user', content: 'hello' },
      }) + '\n',
    );
    writeFileSync(
      join(projectDir, `${MODEL_PICK_SESSION}.jsonl`),
      JSON.stringify({
        type: 'user',
        uuid: 'u1',
        parentUuid: null,
        sessionId: MODEL_PICK_SESSION,
        cwd: '/Users/test/beta',
        timestamp: '2026-08-01T00:00:00.000Z',
        message: { role: 'user', content: 'hello' },
      }) + '\n',
    );
    modelServer = new DaemonServer({
      claudeDir: join(fixtureRoot, '.claude'),
      claudeStateFile: join(fixtureRoot, '.claude.json'),
      stateDir: join(fixtureRoot, '.sessionplane'),
    });
    modelServer.runnerFactory = (events) => {
      modelRunner = new FakeRunner(events);
      return modelRunner;
    };
    const info = await modelServer.listen();
    modelPort = info.port;
    modelToken = info.token;
  });

  afterAll(async () => {
    await modelServer.close();
  });

  async function connectModelServer() {
    const socket = new WebSocket(`ws://127.0.0.1:${modelPort}/rpc?token=${modelToken}`);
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

  it('models.list is empty when no runner was ever attached', async () => {
    const client = await connectModelServer();
    const result = await client.call<{ models: unknown[] }>('models.list', {});
    expect(result.models).toEqual([]);
    client.close();
  });

  it('sessions.setModel without a runner fails with NotAttached', async () => {
    const client = await connectModelServer();
    await expect(
      client.call('sessions.setModel', { sessionId: SESSION, model: 'opus' }),
    ).rejects.toThrow(/-32002/);
    client.close();
  });

  it('models.list serves the runner list and sessions.setModel reaches the runner', async () => {
    const client = await connectModelServer();
    await client.call('sessions.resume', { sessionId: SESSION });
    const result = await client.call<{ models: { value: string }[] }>('models.list', {
      sessionId: SESSION,
    });
    expect(result.models.map((m) => m.value)).toEqual(['sonnet', 'opus']);

    await client.call('sessions.setModel', { sessionId: SESSION, model: 'opus' });
    expect(modelRunner?.model).toBe('opus');
    client.close();
  });

  it('runner-reported model, mode, and context arrive on session.updated and the snapshot', async () => {
    const client = await connectModelServer();
    await client.call('sessions.subscribe', { sessionId: SESSION });

    modelRunner?.events.onPermissionModeChanged?.('plan');
    modelRunner?.events.onModelChanged?.('claude-opus-4-7');
    // Context arrives via the subscribe-time lazy refresh of getContextUsage.

    const sessionsSeen = (): { permissionMode?: string; model?: string; contextUsage?: { usedTokens: number; maxTokens?: number } }[] =>
      client.notifications
        .filter((n) => n.method === 'session.updated')
        .map((n) => (n.params as { session: { permissionMode?: string; model?: string; contextUsage?: { usedTokens: number; maxTokens?: number } } }).session);
    await eventually(() => sessionsSeen().some((s) => s.permissionMode === 'plan'));
    await eventually(() => sessionsSeen().some((s) => s.model === 'claude-opus-4-7'));
    await eventually(() => sessionsSeen().some((s) => s.contextUsage?.usedTokens === 12_000));
    const withContext = sessionsSeen().find((s) => s.contextUsage?.usedTokens === 12_000);
    expect(withContext?.contextUsage?.maxTokens).toBe(200_000);
    client.close();

    // A fresh subscription's snapshot carries the accumulated runner state.
    const second = await connectModelServer();
    const snapshot = await second.call<{
      session: { permissionMode?: string; model?: string; contextUsage?: { usedTokens: number; maxTokens?: number } };
    }>('sessions.subscribe', { sessionId: SESSION });
    expect(snapshot.session.permissionMode).toBe('plan');
    expect(snapshot.session.model).toBe('claude-opus-4-7');
    expect(snapshot.session.contextUsage).toEqual({ usedTokens: 12_000, maxTokens: 200_000 });
    second.close();
  });

  it('models.list falls back to the cached list after the runner exits', async () => {
    const client = await connectModelServer();
    // Simulate the SDK loop ending: the server detaches the runner.
    modelRunner?.events.onStatus('exited');
    const result = await client.call<{ models: { value: string }[] }>('models.list', {});
    expect(result.models.map((m) => m.value)).toEqual(['sonnet', 'opus']);
    client.close();
  });

  it('resume passes the transcript-recorded permission mode to the runner', async () => {
    const client = await connectModelServer();
    await client.call('sessions.resume', { sessionId: MODE_SESSION });
    expect(modelRunner?.startOptions?.sessionId).toBe(MODE_SESSION);
    expect(modelRunner?.startOptions?.permissionMode).toBe(MODE_SESSION_PERMISSION_MODE);
    client.close();
  });

  it('keeps a transcript mode this build does not know and resumes with it', async () => {
    const client = await connectModelServer();
    const listed = await client.call<{ sessionId: string; permissionMode?: string }[]>(
      'sessions.list',
      {},
    );
    const alien = listed.find((s) => s.sessionId === ALIEN_MODE_SESSION);
    expect(alien?.permissionMode).toBe(ALIEN_PERMISSION_MODE);
    await client.call('sessions.resume', { sessionId: ALIEN_MODE_SESSION });
    expect(modelRunner?.startOptions?.permissionMode).toBe(ALIEN_PERMISSION_MODE);
    client.close();
  });

  it('a runner error detaches it: setModel refuses, models.list uses the cache, no stale overlay', async () => {
    const client = await connectModelServer();
    await client.call('sessions.resume', { sessionId: SESSION });
    const erroringRunner = modelRunner;
    expect(erroringRunner?.startOptions?.sessionId).toBe(SESSION);
    // Overlay some runner facts, then kill the transport.
    erroringRunner?.events.onModelChanged?.('model-from-dead-runner');
    erroringRunner?.events.onPermissionModeChanged?.('plan');
    erroringRunner?.events.onStatus('error');

    await expect(
      client.call('sessions.setModel', { sessionId: SESSION, model: 'opus' }),
    ).rejects.toThrow(/-32002/);
    const result = await client.call<{ models: { value: string }[] }>('models.list', {
      sessionId: SESSION,
    });
    expect(result.models.map((m) => m.value)).toEqual(['sonnet', 'opus']);

    const snapshot = await client.call<{
      session: { model?: string; permissionMode?: string; liveness?: string };
    }>('sessions.subscribe', { sessionId: SESSION });
    expect(snapshot.session.model).not.toBe('model-from-dead-runner');
    expect(snapshot.session.permissionMode).not.toBe('plan');
    expect(snapshot.session.liveness).not.toBe('attached');
    client.close();
  });

  it('sessions.resume with a model starts the runner on that model', async () => {
    const client = await connectModelServer();
    await client.call('sessions.resume', { sessionId: MODEL_PICK_SESSION, model: 'opus' });
    expect(modelRunner?.startOptions?.sessionId).toBe(MODEL_PICK_SESSION);
    expect(modelRunner?.startOptions?.model).toBe('opus');
    client.close();
  });

  it('sessions.resume with a model on an already-attached session switches the model instead of dropping it', async () => {
    const client = await connectModelServer();
    // MODEL_PICK_SESSION's runner is already attached, from the previous
    // test in this shared-server block. A resume with a different model
    // must reach the live runner's setModel rather than the early
    // `{ ok: true }` this used to return before even reading params.model.
    const attachedRunner = modelRunner;
    expect(attachedRunner).toBeDefined();
    await client.call('sessions.resume', { sessionId: MODEL_PICK_SESSION, model: 'sonnet' });
    // No new runner was started: the factory was never invoked again.
    expect(modelRunner).toBe(attachedRunner);
    expect(attachedRunner?.model).toBe('sonnet');
    client.close();
  });
});
