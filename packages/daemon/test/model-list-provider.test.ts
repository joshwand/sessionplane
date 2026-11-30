// models.list stays per-provider: a 'done' session (no live runner) still
// gets its own provider's last-known list, never another provider's, and
// that list survives a simulated daemon restart.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';

import type { Session } from '@sessionplane/protocol';

import { DaemonServer } from '../src/server.js';
import type {
  ModelChoice,
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';
import type { CodexCatalog } from '../src/codex-catalog.js';

const CLAUDE_SESSION = 'aaaaaaaa-1111-2222-3333-444444444444';
const CODEX_SESSION = 'codex-thread-1';

const CLAUDE_MODELS: ModelChoice[] = [
  { value: 'sonnet', displayName: 'Sonnet' },
  { value: 'opus', displayName: 'Opus' },
];
const CODEX_MODELS: ModelChoice[] = [
  { value: 'gpt-5-codex', displayName: 'GPT-5 Codex' },
];

class FakeClaudeRunner implements Runner {
  readonly kind = 'fake-claude';
  status: RunnerStatus = 'starting';
  constructor(private readonly events: RunnerEvents) {}
  async start(): Promise<void> {
    this.status = 'idle';
    this.events.onStatus('idle');
  }
  send(): void {}
  async interrupt(): Promise<void> {}
  async setPermissionMode(): Promise<void> {}
  async listModels(): Promise<ModelChoice[]> {
    return CLAUDE_MODELS;
  }
  respondPermission(): boolean {
    return false;
  }
  async stop(): Promise<void> {
    this.status = 'exited';
    this.events.onStatus('exited');
  }
  exit(): void {
    this.status = 'exited';
    this.events.onStatus('exited');
  }
}

class FakeCodexRunner implements Runner {
  readonly kind = 'fake-codex';
  status: RunnerStatus = 'starting';
  constructor(private readonly events: RunnerEvents) {}
  async start(): Promise<void> {
    this.status = 'idle';
    this.events.onStatus('idle');
  }
  send(): void {}
  async interrupt(): Promise<void> {}
  async setPermissionMode(): Promise<void> {}
  async listModels(): Promise<ModelChoice[]> {
    return CODEX_MODELS;
  }
  respondPermission(): boolean {
    return false;
  }
  async stop(): Promise<void> {
    this.status = 'exited';
    this.events.onStatus('exited');
  }
  exit(): void {
    this.status = 'exited';
    this.events.onStatus('exited');
  }
}

function fakeCodexCatalog(session: Session): CodexCatalog {
  return {
    close() {},
    async getAvailability() {
      return { state: 'available' };
    },
    async listSessions(projectPath?: string) {
      return projectPath === undefined || projectPath === session.project.rootPath ? [{ ...session }] : [];
    },
    async findSession(sessionId: string) {
      return sessionId === session.sessionId ? { ...session } : undefined;
    },
  } as unknown as CodexCatalog;
}

async function connect(port: number, token: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  let nextId = 1;
  const pending = new Map<number, (m: { result?: unknown; error?: { code: number; message: string } }) => void>();
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) pending.get(m.id)?.(m);
  });
  return {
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

describe('per-provider model list', () => {
  const roots: string[] = [];
  const servers: DaemonServer[] = [];

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.close()));
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  function makeRoot(): { root: string; env: { claudeDir: string; claudeStateFile: string; stateDir: string } } {
    const root = mkdtempSync(join(tmpdir(), 'sessionplane-model-provider-'));
    roots.push(root);
    return {
      root,
      env: {
        claudeDir: join(root, '.claude'),
        claudeStateFile: join(root, '.claude.json'),
        stateDir: join(root, '.sessionplane'),
      },
    };
  }

  function writeClaudeTranscript(root: string): void {
    const projectDir = join(root, '.claude', 'projects', '-Users-test-alpha');
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(
      join(projectDir, `${CLAUDE_SESSION}.jsonl`),
      JSON.stringify({
        type: 'user',
        uuid: 'u1',
        parentUuid: null,
        sessionId: CLAUDE_SESSION,
        cwd: '/Users/test/alpha',
        timestamp: '2026-08-01T00:00:00.000Z',
        message: { role: 'user', content: 'hello' },
      }) + '\n',
    );
  }

  function codexSessionFixture(root: string): Session {
    return {
      sessionId: CODEX_SESSION,
      provider: 'codex',
      project: { rootPath: root, name: root.split('/').at(-1)! },
      title: 'New Codex session',
      status: 'done',
      liveness: 'cold',
      lastActivityAt: '2026-08-15T00:00:00.000Z',
      transcriptPath: `codex:${CODEX_SESSION}`,
    };
  }

  it('a Codex session never receives the Claude list and vice versa', async () => {
    const { root, env } = makeRoot();
    writeClaudeTranscript(root);
    const codexSession = codexSessionFixture(root);
    const server = new DaemonServer(env, undefined, { codexCatalog: fakeCodexCatalog(codexSession) });
    servers.push(server);
    server.runnerFactory = (events) => new FakeClaudeRunner(events);
    server.codexRunnerFactory = (events) => new FakeCodexRunner(events);

    const info = await server.listen();
    const client = await connect(info.port, info.token);

    await client.call('sessions.resume', { sessionId: CLAUDE_SESSION });
    await client.call('sessions.resume', { sessionId: CODEX_SESSION });

    const claudeResult = await client.call<{ models: ModelChoice[] }>('models.list', { sessionId: CLAUDE_SESSION });
    expect(claudeResult.models).toEqual(CLAUDE_MODELS);

    const codexResult = await client.call<{ models: ModelChoice[] }>('models.list', { sessionId: CODEX_SESSION });
    expect(codexResult.models).toEqual(CODEX_MODELS);

    client.close();
  });

  it('listModels with no runners returns the persisted list for the session provider', async () => {
    const { root, env } = makeRoot();
    writeClaudeTranscript(root);
    const codexSession = codexSessionFixture(root);
    const server = new DaemonServer(env, undefined, { codexCatalog: fakeCodexCatalog(codexSession) });
    servers.push(server);
    let claudeRunner: FakeClaudeRunner | undefined;
    let codexRunner: FakeCodexRunner | undefined;
    server.runnerFactory = (events) => (claudeRunner = new FakeClaudeRunner(events));
    server.codexRunnerFactory = (events) => (codexRunner = new FakeCodexRunner(events));

    const info = await server.listen();
    const client = await connect(info.port, info.token);

    // Attach and let each runner report its list into the cache, then let
    // both exit so no runner is live anywhere (the 'done' session bug path).
    await client.call('sessions.resume', { sessionId: CLAUDE_SESSION });
    await client.call('models.list', { sessionId: CLAUDE_SESSION });
    await client.call('sessions.resume', { sessionId: CODEX_SESSION });
    await client.call('models.list', { sessionId: CODEX_SESSION });
    claudeRunner?.exit();
    codexRunner?.exit();

    const claudeResult = await client.call<{ models: ModelChoice[] }>('models.list', { sessionId: CLAUDE_SESSION });
    expect(claudeResult.models).toEqual(CLAUDE_MODELS);
    const codexResult = await client.call<{ models: ModelChoice[] }>('models.list', { sessionId: CODEX_SESSION });
    expect(codexResult.models).toEqual(CODEX_MODELS);

    client.close();
  });

  it('cache survives a simulated daemon restart', async () => {
    const { root, env } = makeRoot();
    writeClaudeTranscript(root);
    const codexSession = codexSessionFixture(root);
    const firstCatalog = fakeCodexCatalog(codexSession);
    const first = new DaemonServer(env, undefined, { codexCatalog: firstCatalog });
    first.runnerFactory = (events) => new FakeClaudeRunner(events);
    first.codexRunnerFactory = (events) => new FakeCodexRunner(events);
    const info = await first.listen();
    const client1 = await connect(info.port, info.token);
    await client1.call('sessions.resume', { sessionId: CLAUDE_SESSION });
    await client1.call('models.list', { sessionId: CLAUDE_SESSION });
    await client1.call('sessions.resume', { sessionId: CODEX_SESSION });
    await client1.call('models.list', { sessionId: CODEX_SESSION });
    client1.close();
    await first.close();

    // A fresh DaemonServer instance over the same stateDir simulates a
    // daemon restart: no runner has ever attached to this instance.
    const secondCatalog = fakeCodexCatalog(codexSession);
    const second = new DaemonServer(env, undefined, { codexCatalog: secondCatalog });
    servers.push(second);
    second.runnerFactory = () => {
      throw new Error('no runner should be needed to answer a cached models.list');
    };
    second.codexRunnerFactory = () => {
      throw new Error('no runner should be needed to answer a cached models.list');
    };
    const info2 = await second.listen();
    const client2 = await connect(info2.port, info2.token);

    const claudeResult = await client2.call<{ models: ModelChoice[] }>('models.list', { sessionId: CLAUDE_SESSION });
    expect(claudeResult.models).toEqual(CLAUDE_MODELS);
    const codexResult = await client2.call<{ models: ModelChoice[] }>('models.list', { sessionId: CODEX_SESSION });
    expect(codexResult.models).toEqual(CODEX_MODELS);

    client2.close();
  });
});
