// Codex provider selection through the public RPC surface.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';

import type { Session } from '@vsagent/protocol';

import type { CodexCatalog } from '../src/codex-catalog.js';
import type {
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';
import { DaemonServer } from '../src/server.js';

class FakeCodexRunner implements Runner {
  readonly kind = 'codex';
  status: RunnerStatus = 'starting';
  startOptions: RunnerStartOptions | undefined;
  readonly sent: string[] = [];

  constructor(private readonly events: RunnerEvents) {}

  async start(options: RunnerStartOptions): Promise<string | void> {
    this.startOptions = options;
    this.status = 'idle';
    // Fresh Codex threads get their authoritative id from thread/start. Match
    // the real runner by withholding the status callback until the daemon has
    // re-keyed it.
    if (options.fresh === true) return 'codex-thread-1';
    this.events.onStatus('idle');
  }

  send(text: string): void {
    this.sent.push(text);
  }

  respondPermission(_requestId: string, _decision: PermissionDecision): boolean {
    return false;
  }

  async interrupt(): Promise<void> {}

  async stop(): Promise<void> {
    this.exit();
  }

  exit(): void {
    this.status = 'exited';
    this.events.onStatus('exited');
  }
}

async function connect(port: number, token: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  let nextId = 1;
  const pending = new Map<number, (message: { result?: unknown; error?: { code: number; message: string } }) => void>();
  socket.on('message', (data) => {
    const message = JSON.parse(String(data)) as {
      id?: number;
      result?: unknown;
      error?: { code: number; message: string };
    };
    if (message.id !== undefined) pending.get(message.id)?.(message);
  });
  return {
    close: () => socket.close(),
    async call<T>(method: string, params: unknown = {}): Promise<T> {
      const id = nextId++;
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      const response = await new Promise<{
        result?: unknown;
        error?: { code: number; message: string };
      }>((resolve) => pending.set(id, resolve));
      pending.delete(id);
      if (response.error !== undefined) throw new Error(`${response.error.code}: ${response.error.message}`);
      return response.result as T;
    },
  };
}

const roots: string[] = [];
const servers: DaemonServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('Codex RPC integration', () => {
  it('creates, lists, resumes, and sends with the Codex catalog and runner', async () => {
    const root = mkdtempSync(join(tmpdir(), 'vsagent-codex-rpc-'));
    roots.push(root);
    const session: Session = {
      sessionId: 'codex-thread-1',
      provider: 'codex',
      project: { rootPath: root, name: root.split('/').at(-1)! },
      title: 'New Codex session',
      status: 'done',
      liveness: 'cold',
      lastActivityAt: '2026-08-15T00:00:00.000Z',
      transcriptPath: 'codex:codex-thread-1',
    };
    const catalog = {
      close() {},
      async getAvailability() { return { state: 'available' }; },
      async listSessions(projectPath?: string) {
        return projectPath === undefined || projectPath === root ? [{ ...session }] : [];
      },
      async findSession(sessionId: string) {
        return sessionId === session.sessionId ? { ...session } : undefined;
      },
    } as unknown as CodexCatalog;

    const server = new DaemonServer({
      claudeDir: join(root, '.claude'),
      claudeStateFile: join(root, '.claude.json'),
      vsagentDir: join(root, '.vsagent'),
    }, undefined, { codexCatalog: catalog });
    servers.push(server);
    const codexRunners: FakeCodexRunner[] = [];
    server.codexRunnerFactory = (events) => {
      const runner = new FakeCodexRunner(events);
      codexRunners.push(runner);
      return runner;
    };
    let claudeRunnerSelections = 0;
    server.runnerFactory = () => {
      claudeRunnerSelections += 1;
      throw new Error('Claude runner must not be selected for a Codex session');
    };

    const info = await server.listen();
    const client = await connect(info.port, info.token);
    const created = await client.call<{ session: Session }>('sessions.create', {
      cwd: root,
      provider: 'codex',
      model: 'gpt-5',
    });
    expect(created.session).toMatchObject({ sessionId: session.sessionId, provider: 'codex' });
    expect(codexRunners[0]?.startOptions).toMatchObject({
      cwd: root,
      model: 'gpt-5',
      fresh: true,
    });
    expect(codexRunners[0]?.startOptions?.sessionId).not.toBe(session.sessionId);

    const listed = await client.call<Session[]>('sessions.list', {});
    expect(listed).toEqual(expect.arrayContaining([
      expect.objectContaining({ sessionId: session.sessionId, provider: 'codex' }),
    ]));

    codexRunners[0]!.exit();
    await client.call('sessions.resume', { sessionId: session.sessionId });
    expect(codexRunners).toHaveLength(2);
    expect(codexRunners[1]?.startOptions).toMatchObject({ sessionId: session.sessionId, cwd: root });

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'Fix the failing test' });
    expect(codexRunners[1]?.sent).toEqual(['Fix the failing test']);
    expect(claudeRunnerSelections).toBe(0);
    client.close();
  });
});
