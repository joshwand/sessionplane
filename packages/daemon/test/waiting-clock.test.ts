// "waiting 4m" has to advance on its own. Nothing about a session changes
// while someone simply does not answer it, so the observer never pushed and
// the row froze at "waiting 0s" until an unrelated event came along.

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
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
import type { Session } from '@sessionplane/protocol';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-waiting-'));
const PROJECT_CWD = join(fixtureRoot, 'repo');
const TICK_MS = 60;

class ScriptedRunner implements Runner {
  static last: ScriptedRunner | undefined;
  readonly kind = 'scripted';
  status: RunnerStatus = 'starting';

  constructor(readonly events: RunnerEvents) {
    ScriptedRunner.last = this;
  }

  async start(_options: RunnerStartOptions): Promise<void> {
    this.status = 'idle';
    this.events.onStatus('idle');
  }

  send(_text: string): void {}

  to(status: RunnerStatus): void {
    this.status = status;
    this.events.onStatus(status);
  }

  requestPermission(requestId: string, toolName: string): void {
    this.events.onPermissionRequest({ requestId, toolName, input: {} });
  }

  respondPermission(_requestId: string, _decision: PermissionDecision): boolean {
    return true;
  }

  async interrupt(): Promise<void> {}
  async setPermissionMode(_mode: string): Promise<void> {}
  async stop(): Promise<void> {
    this.to('exited');
  }
}

let server: DaemonServer;
let port: number;
let token: string;

beforeAll(async () => {
  mkdirSync(PROJECT_CWD, { recursive: true });
  mkdirSync(join(fixtureRoot, '.claude', 'projects'), { recursive: true });
  server = new DaemonServer(
    {
      claudeDir: join(fixtureRoot, '.claude'),
      claudeStateFile: join(fixtureRoot, '.claude.json'),
      stateDir: join(fixtureRoot, '.sessionplane'),
    },
    undefined,
    { waitingRefreshMs: TICK_MS },
  );
  server.runnerFactory = (events) => new ScriptedRunner(events);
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
  const pending = new Map<number, (v: { result?: unknown; error?: unknown }) => void>();
  const updates: Session[] = [];
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) pending.get(m.id)?.(m);
    else if (m.method === 'session.updated') updates.push(m.params.session as Session);
  });
  return {
    updates,
    close: () => socket.close(),
    async call<T>(method: string, params: unknown = {}): Promise<T> {
      const id = nextId++;
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      const response = await new Promise<{ result?: unknown; error?: unknown }>((resolve) =>
        pending.set(id, resolve),
      );
      if (response.error) throw new Error(JSON.stringify(response.error));
      return response.result as T;
    },
  };
}

describe('a session parked on a question', () => {
  it('keeps getting re-published so its waited clause advances, without touching the store', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: Session }>('sessions.create', {
      cwd: PROJECT_CWD,
    });
    const runner = ScriptedRunner.last;
    runner?.requestPermission('req-1', 'Edit');
    runner?.to('needs-input');

    const blockedFor = (): Session[] =>
      client.updates.filter((s) => s.sessionId === session.sessionId && s.status === 'needs-input');
    await new Promise((r) => setTimeout(r, 200));
    expect(blockedFor().length).toBeGreaterThan(0);

    // The tick has one job: re-render a duration. Reaching the store for that
    // would rescan every transcript on disk on a timer, so count the lookups
    // and require none of them.
    const service = server.sessions;
    const original = service.findSession.bind(service);
    let lookups = 0;
    service.findSession = async (sessionId: string) => {
      lookups += 1;
      return original(sessionId);
    };
    await new Promise((r) => setTimeout(r, 2600));
    service.findSession = original;

    // A tick that would render the same sentence again publishes nothing, so
    // what reaches the client is one push per second the clause actually
    // ticks over, not one per tick.
    const waited = [
      ...new Set(
        blockedFor()
          .map((s) => s.activity?.summary ?? '')
          .filter((summary) => summary.includes('waiting')),
      ),
    ];
    expect(waited.length).toBeGreaterThan(1);
    expect(waited.every((summary) => /^approve 1 file edit · waiting \d+s$/.test(summary))).toBe(
      true,
    );
    expect(lookups).toBe(0);
    client.close();
  });

  it('never re-sends a field older than what a client already received', async () => {
    // The tick re-renders the last record a client was given. A sessions.list
    // reply is one of those, and it used not to count: the tick kept
    // re-rendering the older cached snapshot and broadcasting it, so a title,
    // an activity timestamp or a diff stat the client learned from a list was
    // reverted on the next tick — and again on every tick after it, for as
    // long as the session stayed blocked.
    const client = await connect();
    const { session } = await client.call<{ session: Session }>('sessions.create', {
      cwd: PROJECT_CWD,
    });
    const runner = ScriptedRunner.last;
    runner?.requestPermission('req-3', 'Edit');
    runner?.to('needs-input');
    await new Promise((r) => setTimeout(r, 200));

    const service = server.sessions;
    const originalList = service.listSessions.bind(service);
    const renamed = 'RENAMED BY USER';
    const listedAt = new Date(Date.now() + 60_000).toISOString();
    service.listSessions = async (projectPath?: string) => {
      const listed = await originalList(projectPath);
      return [
        ...listed,
        {
          ...session,
          title: renamed,
          lastActivityAt: listedAt,
          diffStat: { added: 12, removed: 3, files: 2 },
        },
      ];
    };
    try {
      const rows = await client.call<Session[]>('sessions.list', {});
      expect(rows.find((s) => s.sessionId === session.sessionId)?.title).toBe(renamed);
    } finally {
      service.listSessions = originalList;
    }

    const from = client.updates.length;
    // Long enough for the seconds in the waited clause to tick over, since a
    // tick that would re-send the same sentence publishes nothing.
    await new Promise((r) => setTimeout(r, 1600));
    const after = client.updates.slice(from).filter((s) => s.sessionId === session.sessionId);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((s) => s.title === renamed)).toBe(true);
    expect(after.every((s) => s.lastActivityAt === listedAt)).toBe(true);
    expect(after.every((s) => s.diffStat?.added === 12)).toBe(true);
    client.close();
  });

  it('does not let a tick outlast a concurrent sessions.list and stomp the fresher record', async () => {
    // B52: the previous test caught a client-facing symptom (a title
    // reverting) that only ever reproduced under real machine load, because
    // it needs a specific interleaving: the tick's fast path reads
    // lastPublished, then awaits coldTasks.revalidate — and while that await
    // is outstanding, a concurrent sessions.list can publish a fresher
    // record. The tick's own decorate() call resumes holding the *old*
    // snapshot it read before the await, re-renders it, and remembers that
    // over the fresher one. This test forces the interleaving deterministically
    // instead of hoping a loaded CI box reproduces it.
    const client = await connect();
    const { session } = await client.call<{ session: Session }>('sessions.create', {
      cwd: PROJECT_CWD,
    });
    const runner = ScriptedRunner.last;
    runner?.requestPermission('req-6', 'Edit');
    runner?.to('needs-input');
    await new Promise((r) => setTimeout(r, 200));

    const internals = server as unknown as {
      coldTasks: {
        revalidate: (sessionId: string, transcriptPath: string) => Promise<boolean>;
      };
    };
    const originalRevalidate = internals.coldTasks.revalidate.bind(internals.coldTasks);
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let intercepted = false;
    internals.coldTasks.revalidate = async (sessionId: string, transcriptPath: string) => {
      if (sessionId === session.sessionId && !intercepted) {
        intercepted = true;
        await held;
      }
      return originalRevalidate(sessionId, transcriptPath);
    };

    try {
      // Wait for a tick to read the pre-race snapshot and enter the held await.
      while (!intercepted) {
        await new Promise((r) => setTimeout(r, 5));
      }

      // While that tick is stuck, publish a fresher record through a
      // different decorate()-calling path: exactly what a client's own
      // sessions.list call does concurrently with the waiting tick.
      const service = server.sessions;
      const originalList = service.listSessions.bind(service);
      const renamed = 'RENAMED DURING THE RACE';
      service.listSessions = async (projectPath?: string) => {
        const listed = await originalList(projectPath);
        return [...listed, { ...session, title: renamed }];
      };
      try {
        const rows = await client.call<Session[]>('sessions.list', {});
        expect(rows.find((s) => s.sessionId === session.sessionId)?.title).toBe(renamed);
      } finally {
        service.listSessions = originalList;
      }

      const from = client.updates.length;
      // Let the stuck tick resume; it should not be able to un-publish the
      // rename that landed while it was held. decorate() remembers on every
      // call whether or not the caller goes on to publish, so a corrupted
      // remember is invisible on the wire until a later tick's activity text
      // changes enough to publish it — long enough for the seconds in the
      // waited clause to tick over, same as the test above.
      release?.();
      await new Promise((r) => setTimeout(r, 1600));
      const after = client.updates.slice(from).filter((s) => s.sessionId === session.sessionId);
      expect(after.every((s) => s.title === renamed)).toBe(true);
    } finally {
      internals.coldTasks.revalidate = originalRevalidate;
      client.close();
    }
  });

  it('re-applies the runner overlay on every tick, not just the activity line', async () => {
    // The tick used to rebuild only the subtitle, so anything the runner
    // reported between pushes — model, context usage — was dropped from the
    // record it broadcast.
    const client = await connect();
    const { session } = await client.call<{ session: Session }>('sessions.create', {
      cwd: PROJECT_CWD,
    });
    const runner = ScriptedRunner.last;
    runner?.requestPermission('req-4', 'Edit');
    runner?.to('needs-input');
    await new Promise((r) => setTimeout(r, 200));

    // Set the runner state without announcing it, which is what a push would
    // otherwise do for us; the tick has to pick it up on its own.
    const internals = server as unknown as {
      runnerState: Map<string, { model?: string; contextUsage?: { usedTokens?: number } }>;
    };
    internals.runnerState.set(session.sessionId, {
      model: 'claude-opus-4-6',
      contextUsage: { usedTokens: 4242 },
    });

    const from = client.updates.length;
    // Long enough for the seconds in the waited clause to tick over, since a
    // tick that would re-send the same sentence publishes nothing.
    await new Promise((r) => setTimeout(r, 1600));
    const after = client.updates.slice(from).filter((s) => s.sessionId === session.sessionId);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((s) => s.model === 'claude-opus-4-6')).toBe(true);
    expect(after.every((s) => s.contextUsage?.usedTokens === 4242)).toBe(true);
    client.close();
  });

  it('stops re-publishing once the session is no longer blocked', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: Session }>('sessions.create', {
      cwd: PROJECT_CWD,
    });
    const runner = ScriptedRunner.last;
    runner?.requestPermission('req-2', 'Edit');
    runner?.to('needs-input');
    await new Promise((r) => setTimeout(r, 400));

    runner?.to('running');
    await new Promise((r) => setTimeout(r, 200));
    const settled = client.updates.filter((s) => s.sessionId === session.sessionId).length;
    await new Promise((r) => setTimeout(r, 400));
    expect(client.updates.filter((s) => s.sessionId === session.sessionId).length).toBe(settled);
    client.close();
  });
});
