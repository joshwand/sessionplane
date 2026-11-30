// sessions.fork over the full RPC path. The SDK's forkSession resolves
// CLAUDE_CONFIG_DIR/~/.claude, so the server's fork seam is filled with a
// copier that works inside the fixture tree instead.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { mangleProjectPath } from '@sessionplane/transcript';

import { DaemonServer, type ForkFn } from '../src/server.js';
import type {
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-fork-'));
const CLAUDE_DIR = join(fixtureRoot, '.claude');
const PROJECT_CWD = '/Users/test/fork';
const SESSION = 'aaaaaaaa-1111-2222-3333-444444444444';
const UUID_FIRST = '11111111-1111-1111-1111-111111111111';
const UUID_SECOND = '22222222-2222-2222-2222-222222222222';
const UUID_THIRD = '33333333-3333-3333-3333-333333333333';
const UNKNOWN_SESSION = 'bbbbbbbb-1111-2222-3333-444444444444';
const UNKNOWN_UUID = '99999999-9999-9999-9999-999999999999';

// A second session whose transcript carries tool_use/tool_result pairs, for
// the dangling-tool_use snap behavior.
const TOOL_SESSION = 'cccccccc-1111-2222-3333-444444444444';
const T_USER = '44444444-4444-4444-4444-444444444444';
const T_ASSISTANT_TOOL = '55555555-5555-5555-5555-555555555555';
const T_TOOL_RESULT = '66666666-6666-6666-6666-666666666666';
const T_ASSISTANT_TEXT = '77777777-7777-7777-7777-777777777777';
const T_ASSISTANT_DANGLING = '88888888-8888-8888-8888-888888888888';
const T_SIDECHAIN = 'dddddddd-1111-2222-3333-444444444444';
const TOOL_USE_ANSWERED = 'toolu_answered';
const TOOL_USE_DANGLING = 'toolu_dangling';

class FakeRunner implements Runner {
  readonly kind = 'fake';
  status: RunnerStatus = 'starting';
  sent: string[] = [];
  startOptions: RunnerStartOptions | undefined;
  constructor(readonly events: RunnerEvents) {}

  async start(options: RunnerStartOptions): Promise<void> {
    this.startOptions = options;
    this.status = 'idle';
    this.events.onStatus('idle');
  }

  async setPermissionMode(): Promise<void> {}

  send(text: string): void {
    this.sent.push(text);
  }

  respondPermission(_requestId: string, _decision: PermissionDecision): boolean {
    return false;
  }

  async interrupt(): Promise<void> {}

  async stop(): Promise<void> {
    this.status = 'exited';
    this.events.onStatus('exited');
  }
}

/** Every options object the fake fork saw, newest last. */
const forkCalls: { sessionId: string; upToMessageId?: string }[] = [];

/**
 * Finds a session transcript by id across every project directory, the same
 * lookup the SDK performs when no dir is given.
 */
function findTranscript(sessionId: string): string {
  const projectsRoot = join(CLAUDE_DIR, 'projects');
  for (const entry of readdirSync(projectsRoot)) {
    const candidate = join(projectsRoot, entry, `${sessionId}.jsonl`);
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`fixture transcript not found for ${sessionId}`);
}

/**
 * Stand-in for the SDK's forkSession: locates the source transcript by
 * session id (no project dir is passed), copies it sliced at upToMessageId
 * (inclusive) into the same project directory under a fresh session id. Line
 * uuids are left alone; only the file identity matters here.
 */
const fakeFork: ForkFn = async (sessionId, options) => {
  const call: { sessionId: string; upToMessageId?: string } = { sessionId };
  if (options.upToMessageId !== undefined) call.upToMessageId = options.upToMessageId;
  forkCalls.push(call);

  const sourcePath = findTranscript(sessionId);
  const lines = readFileSync(sourcePath, 'utf8').split('\n').filter((l) => l.length > 0);
  const kept: string[] = [];
  for (const line of lines) {
    kept.push(line);
    if (options.upToMessageId !== undefined) {
      const uuid = (JSON.parse(line) as { uuid?: string }).uuid;
      if (uuid === options.upToMessageId) break;
    }
  }
  const forkId = randomUUID();
  writeFileSync(join(dirname(sourcePath), `${forkId}.jsonl`), kept.join('\n') + '\n');
  return { sessionId: forkId };
};

let server: DaemonServer;
let port: number;
let token: string;
let lastRunner: FakeRunner | undefined;

function line(record: Record<string, unknown>): string {
  return JSON.stringify(record);
}

beforeAll(async () => {
  const projectDir = join(CLAUDE_DIR, 'projects', mangleProjectPath(PROJECT_CWD));
  mkdirSync(projectDir, { recursive: true });
  const records = [
    line({
      type: 'user',
      uuid: UUID_FIRST,
      parentUuid: null,
      sessionId: SESSION,
      cwd: PROJECT_CWD,
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: 'first prompt' },
    }),
    line({
      type: 'assistant',
      uuid: UUID_SECOND,
      parentUuid: UUID_FIRST,
      sessionId: SESSION,
      cwd: PROJECT_CWD,
      timestamp: '2026-08-01T00:00:01.000Z',
      message: { role: 'assistant', content: [{ type: 'text', text: 'first answer' }] },
    }),
    line({
      type: 'user',
      uuid: UUID_THIRD,
      parentUuid: UUID_SECOND,
      sessionId: SESSION,
      cwd: PROJECT_CWD,
      timestamp: '2026-08-01T00:00:02.000Z',
      message: { role: 'user', content: 'second prompt' },
    }),
  ];
  writeFileSync(join(projectDir, `${SESSION}.jsonl`), records.join('\n') + '\n');

  // user -> assistant [thinking, text, tool_use] -> tool_result -> assistant
  // text -> assistant with a tool_use nothing ever answers. A sidechain user
  // record sits in the middle; fork-point resolution must skip it.
  const toolRecords = [
    line({
      type: 'user',
      uuid: T_USER,
      parentUuid: null,
      sessionId: TOOL_SESSION,
      cwd: PROJECT_CWD,
      timestamp: '2026-08-02T00:00:00.000Z',
      message: { role: 'user', content: 'run the build' },
    }),
    line({
      type: 'assistant',
      uuid: T_ASSISTANT_TOOL,
      parentUuid: T_USER,
      sessionId: TOOL_SESSION,
      cwd: PROJECT_CWD,
      timestamp: '2026-08-02T00:00:01.000Z',
      message: {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'build first' },
          { type: 'text', text: 'running it' },
          { type: 'tool_use', id: TOOL_USE_ANSWERED, name: 'Bash', input: { command: 'make' } },
        ],
      },
    }),
    line({
      type: 'user',
      uuid: T_SIDECHAIN,
      parentUuid: null,
      isSidechain: true,
      sessionId: TOOL_SESSION,
      cwd: PROJECT_CWD,
      timestamp: '2026-08-02T00:00:02.000Z',
      message: { role: 'user', content: 'sidechain prompt' },
    }),
    line({
      type: 'user',
      uuid: T_TOOL_RESULT,
      parentUuid: T_ASSISTANT_TOOL,
      sessionId: TOOL_SESSION,
      cwd: PROJECT_CWD,
      timestamp: '2026-08-02T00:00:03.000Z',
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: TOOL_USE_ANSWERED, content: 'ok' }],
      },
    }),
    line({
      type: 'assistant',
      uuid: T_ASSISTANT_TEXT,
      parentUuid: T_TOOL_RESULT,
      sessionId: TOOL_SESSION,
      cwd: PROJECT_CWD,
      timestamp: '2026-08-02T00:00:04.000Z',
      message: { role: 'assistant', content: [{ type: 'text', text: 'built fine' }] },
    }),
    line({
      type: 'assistant',
      uuid: T_ASSISTANT_DANGLING,
      parentUuid: T_ASSISTANT_TEXT,
      sessionId: TOOL_SESSION,
      cwd: PROJECT_CWD,
      timestamp: '2026-08-02T00:00:05.000Z',
      message: {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: TOOL_USE_DANGLING, name: 'Bash', input: { command: 'make test' } },
        ],
      },
    }),
  ];
  writeFileSync(join(projectDir, `${TOOL_SESSION}.jsonl`), toolRecords.join('\n') + '\n');

  server = new DaemonServer(
    {
      claudeDir: CLAUDE_DIR,
      claudeStateFile: join(fixtureRoot, '.claude.json'),
      stateDir: join(fixtureRoot, '.sessionplane'),
    },
    undefined,
    { forkFn: fakeFork },
  );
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

async function connect(target: { port: number; token: string } = { port, token }) {
  const socket = new WebSocket(`ws://127.0.0.1:${target.port}/rpc?token=${target.token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  let nextId = 1;
  const pending = new Map<
    number,
    (v: { result?: unknown; error?: { code: number; message: string } }) => void
  >();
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
      const response = await new Promise<{
        result?: unknown;
        error?: { code: number; message: string };
      }>((resolve) => pending.set(id, resolve));
      if (response.error) throw new Error(`${response.error.code}: ${response.error.message}`);
      return response.result as T;
    },
  };
}

interface ForkResult {
  session: {
    sessionId: string;
    transcriptPath: string;
    status: string;
    project: { rootPath: string };
  };
}

interface Snapshot {
  items: { kind: string; text?: string }[];
}

/** Line uuids of a fixture transcript, in file order. */
function transcriptUuids(path: string): (string | undefined)[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((l) => l.length > 0)
    .map((l) => (JSON.parse(l) as { uuid?: string }).uuid);
}

describe('sessions.fork', () => {
  it('forks at a message: new transcript, snapshot ends at the fork point', async () => {
    const client = await connect();
    const { session } = await client.call<ForkResult>('sessions.fork', {
      sessionId: SESSION,
      atUuid: UUID_SECOND,
    });

    expect(session.sessionId).not.toBe(SESSION);
    expect(session.project.rootPath).toBe(PROJECT_CWD);
    expect(existsSync(session.transcriptPath)).toBe(true);
    expect(dirname(session.transcriptPath)).toBe(
      join(CLAUDE_DIR, 'projects', mangleProjectPath(PROJECT_CWD)),
    );

    const snapshot = await client.call<Snapshot>('sessions.subscribe', {
      sessionId: session.sessionId,
    });
    expect(snapshot.items.map((i) => i.text)).toEqual(['first prompt', 'first answer']);

    // The source session is untouched.
    const sourceSnapshot = await client.call<Snapshot>('sessions.subscribe', {
      sessionId: SESSION,
    });
    expect(sourceSnapshot.items).toHaveLength(3);

    // Subscribers learn about the fork.
    const forked = client.notifications
      .filter((n) => n.method === 'session.updated')
      .map((n) => (n.params as { session: { sessionId: string } }).session.sessionId);
    expect(forked).toContain(session.sessionId);
    client.close();
  });

  it('copies the whole transcript when atUuid is omitted', async () => {
    const client = await connect();
    const { session } = await client.call<ForkResult>('sessions.fork', { sessionId: SESSION });
    const snapshot = await client.call<Snapshot>('sessions.subscribe', {
      sessionId: session.sessionId,
    });
    expect(snapshot.items.map((i) => i.text)).toEqual([
      'first prompt',
      'first answer',
      'second prompt',
    ]);
    client.close();
  });

  it('snaps the fork point past an unpaired tool_use to its tool_result', async () => {
    const client = await connect();
    const { session } = await client.call<ForkResult>('sessions.fork', {
      sessionId: TOOL_SESSION,
      atUuid: T_ASSISTANT_TOOL,
    });

    // The assistant record at the fork point issued a tool_use; the effective
    // slice end moves to the record that carries the matching tool_result.
    expect(forkCalls.at(-1)).toEqual({
      sessionId: TOOL_SESSION,
      upToMessageId: T_TOOL_RESULT,
    });
    const uuids = transcriptUuids(session.transcriptPath);
    expect(uuids.at(-1)).toBe(T_TOOL_RESULT);
    expect(uuids).not.toContain(T_ASSISTANT_TEXT);
    client.close();
  });

  it('copies to the end of the transcript when the tool_use is never answered', async () => {
    const client = await connect();
    const { session } = await client.call<ForkResult>('sessions.fork', {
      sessionId: TOOL_SESSION,
      atUuid: T_ASSISTANT_DANGLING,
    });

    // No tool_result ever arrives, so the slice is unbounded (full copy).
    expect(forkCalls.at(-1)).toEqual({ sessionId: TOOL_SESSION });
    const uuids = transcriptUuids(session.transcriptPath);
    expect(uuids.at(-1)).toBe(T_ASSISTANT_DANGLING);
    client.close();
  });

  it('rejects a sidechain record as a fork point with InvalidParams', async () => {
    const client = await connect();
    await expect(
      client.call('sessions.fork', { sessionId: TOOL_SESSION, atUuid: T_SIDECHAIN }),
    ).rejects.toThrow(/-32602/);
    client.close();
  });

  it('rejects an unknown session with SessionNotFound', async () => {
    const client = await connect();
    await expect(
      client.call('sessions.fork', { sessionId: UNKNOWN_SESSION }),
    ).rejects.toThrow(/-32000/);
    client.close();
  });

  it('rejects a fork point that is not in the transcript with InvalidParams', async () => {
    const client = await connect();
    await expect(
      client.call('sessions.fork', { sessionId: SESSION, atUuid: UNKNOWN_UUID }),
    ).rejects.toThrow(/-32602/);
    client.close();
  });

  it('rejects a created session that has no transcript on disk yet', async () => {
    const client = await connect();
    const { session } = await client.call<ForkResult>('sessions.create', { cwd: fixtureRoot });
    await expect(
      client.call('sessions.fork', { sessionId: session.sessionId }),
    ).rejects.toThrow(/has no transcript yet/);
    client.close();
  });

  it('the fork resumes rather than starting fresh', async () => {
    const client = await connect();
    const { session } = await client.call<ForkResult>('sessions.fork', {
      sessionId: SESSION,
      atUuid: UUID_FIRST,
    });
    // Forking attaches no runner; the first send goes through resume.
    await expect(
      client.call('sessions.send', { sessionId: session.sessionId, text: 'continue' }),
    ).rejects.toThrow(/-32002/);

    await client.call('sessions.resume', { sessionId: session.sessionId });
    expect(lastRunner?.startOptions).toMatchObject({
      sessionId: session.sessionId,
      cwd: PROJECT_CWD,
    });
    expect(lastRunner?.startOptions?.fresh).toBeUndefined();

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'continue' });
    expect(lastRunner?.sent).toEqual(['continue']);
    client.close();
  });

  it('synthesizes the fork record when the store cannot see the new transcript', async () => {
    // A fork fn that writes the copy where the session store never looks, so
    // sessions.fork has to fall back to the synthesized record.
    const hiddenDir = join(fixtureRoot, 'hidden-forks');
    mkdirSync(hiddenDir, { recursive: true });
    const hidingFork: ForkFn = async (sessionId, options) => {
      const sourcePath = findTranscript(sessionId);
      const lines = readFileSync(sourcePath, 'utf8').split('\n').filter((l) => l.length > 0);
      const kept: string[] = [];
      for (const l of lines) {
        kept.push(l);
        if (options.upToMessageId !== undefined) {
          if ((JSON.parse(l) as { uuid?: string }).uuid === options.upToMessageId) break;
        }
      }
      const forkId = randomUUID();
      writeFileSync(join(hiddenDir, `${forkId}.jsonl`), kept.join('\n') + '\n');
      return { sessionId: forkId };
    };

    const hidingServer = new DaemonServer(
      {
        claudeDir: CLAUDE_DIR,
        claudeStateFile: join(fixtureRoot, '.claude.json'),
        stateDir: join(fixtureRoot, '.sessionplane'),
      },
      undefined,
      { forkFn: hidingFork },
    );
    try {
      const info = await hidingServer.listen();
      const client = await connect({ port: info.port, token: info.token });
      const { session } = await client.call<ForkResult>('sessions.fork', {
        sessionId: SESSION,
        atUuid: UUID_SECOND,
      });
      expect(session.status).toBe('done');
      expect(session.project.rootPath).toBe(PROJECT_CWD);
      expect(dirname(session.transcriptPath)).toBe(
        join(CLAUDE_DIR, 'projects', mangleProjectPath(PROJECT_CWD)),
      );
      client.close();
    } finally {
      await hidingServer.close();
    }
  });
});
