// A runner that errors out is detached (removed from `this.runners`) but is
// deliberately left free to keep firing events afterwards, so it can
// self-recover without a fresh attach() call. That freedom means a late
// onTasksChanged can recreate runnerState with a subagent 'running' long
// after the runner that reported it is gone, with nothing left to clear it
// again — which is what left finished subagents shown running indefinitely
// (TASK-99). overlay() must trust runnerState.tasks only while the runner is
// still attached; once it is gone, the disk-derived ColdTaskCache rows take
// over, including the periodic tick that closes a row once its sidecar goes
// quiet.

import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { mangleProjectPath } from '@sessionplane/transcript';
import type { Session, TaskSummary } from '@sessionplane/protocol';

import { DaemonServer } from '../src/server.js';
import { SIDECAR_RUNNING_WINDOW_MS } from '../src/cold-tasks.js';
import type {
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-detached-cold-'));
const CLAUDE_DIR = join(fixtureRoot, '.claude');
const PROJECT_CWD = '/Users/test/detached';
const SESSION = 'd1d1d1d1-2222-3333-4444-555555555555';
const AGENT = 'a3030303030303030';
const TOOL_USE = 'toolu_detached';
/** Well under the freshness recheck, so a handful of ticks cover a change. */
const TICK_MS = 60;

let server: DaemonServer;
let port: number;
let token: string;
let sidecarPath: string;
let lastRunner: FakeRunner | undefined;
let stateDir: string;

class FakeRunner implements Runner {
  readonly kind = 'fake';
  status: RunnerStatus = 'starting';

  constructor(readonly events: RunnerEvents) {}

  async start(options: RunnerStartOptions): Promise<void> {
    void options;
    this.status = 'idle';
    this.events.onStatus('idle');
  }

  send(): void {}
  async setPermissionMode(): Promise<void> {}
  async interrupt(): Promise<void> {}

  respondPermission(_requestId: string, _decision: PermissionDecision): boolean {
    return false;
  }

  tasks(): TaskSummary[] {
    return [];
  }

  async stopTask(): Promise<boolean> {
    return false;
  }

  /** Test hook: a late report from a runner already detached by an error. */
  emitTasks(tasks: TaskSummary[]): void {
    this.events.onTasksChanged?.(tasks);
  }

  async stop(): Promise<void> {
    this.status = 'exited';
    this.events.onStatus('exited');
  }
}

function line(record: Record<string, unknown>): string {
  return JSON.stringify(record);
}

beforeAll(async () => {
  const projectDir = join(CLAUDE_DIR, 'projects', mangleProjectPath(PROJECT_CWD));
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(
    join(projectDir, `${SESSION}.jsonl`),
    [
      line({
        type: 'user',
        uuid: 'u1',
        parentUuid: null,
        sessionId: SESSION,
        cwd: PROJECT_CWD,
        timestamp: '2026-08-13T00:00:00.000Z',
        message: { role: 'user', content: 'go and look' },
      }),
      line({
        type: 'assistant',
        uuid: 'a1',
        parentUuid: 'u1',
        sessionId: SESSION,
        cwd: PROJECT_CWD,
        timestamp: '2026-08-13T00:00:01.000Z',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: TOOL_USE,
              name: 'Agent',
              input: { subagent_type: 'Explore', description: 'map the store' },
            },
          ],
        },
      }),
    ].join('\n') + '\n',
  );

  const subagentsDir = join(projectDir, SESSION, 'subagents');
  mkdirSync(subagentsDir, { recursive: true });
  sidecarPath = join(subagentsDir, `agent-${AGENT}.jsonl`);
  writeFileSync(sidecarPath, '');
  writeFileSync(
    join(subagentsDir, `agent-${AGENT}.meta.json`),
    JSON.stringify({ agentType: 'Explore', description: 'map the store', toolUseId: TOOL_USE }),
  );
  // Starts quiet: the point of the test is what happens once a detached
  // runner claims otherwise, not what a fresh sidecar looks like.
  const settled = new Date(Date.now() - SIDECAR_RUNNING_WINDOW_MS - 60_000);
  utimesSync(sidecarPath, settled, settled);

  stateDir = join(fixtureRoot, '.sessionplane');
  server = new DaemonServer(
    {
      claudeDir: CLAUDE_DIR,
      claudeStateFile: join(fixtureRoot, '.claude.json'),
      stateDir,
    },
    undefined,
    { waitingRefreshMs: TICK_MS },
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

function latestRow(updates: Session[]): TaskSummary | undefined {
  for (let i = updates.length - 1; i >= 0; i -= 1) {
    const row = updates[i]?.tasks?.find((task) => task.taskId === AGENT);
    if (row !== undefined) return row;
  }
  return undefined;
}

async function waitForRowState(
  updates: Session[],
  state: TaskSummary['state'],
): Promise<TaskSummary> {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const row = latestRow(updates);
    if (row?.state === state) return row;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(
    `no session.updated carried a '${state}' row; last was '${latestRow(updates)?.state ?? 'none'}'`,
  );
}

describe('a runner detached by an error', () => {
  it('logs once when overlay() ignores stale runner tasks across repeated calls', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');

    const client = await connect();
    await client.call('sessions.subscribe', { sessionId: SESSION });
    await client.call('sessions.resume', { sessionId: SESSION });
    const runner = lastRunner!;

    // Detach the runner (stays free to report events, but removed from runners map)
    runner.events.onStatus('error', 'boom');
    runner.emitTasks([]);

    // Plant stale runner state with one running task (simulates late onTasksChanged)
    interface ServerInternals {
      runners: Map<string, unknown>;
      runnerState: Map<string, { tasks?: TaskSummary[] }>;
    }
    const internals = server as unknown as ServerInternals;
    expect(internals.runners.has(SESSION)).toBe(false);
    internals.runnerState.set(SESSION, {
      tasks: [
        {
          taskId: AGENT,
          toolUseId: TOOL_USE,
          kind: 'subagent',
          label: 'test task',
          state: 'running',
          agentType: 'Explore',
          stepCount: 5,
          elapsedMs: 50_000,
        },
      ],
    });

    // Trigger multiple overlays by requesting session state several times.
    // Each call to overlay() will evaluate the condition, but the logging should
    // happen only once.
    const logPath = join(stateDir, 'daemon.log');
    for (let i = 0; i < 5; i++) {
      await client.call('sessions.subscribe', { sessionId: SESSION });
      // Small delay to allow each request to be processed
      await new Promise((r) => setTimeout(r, 20));
    }

    // Read the log and count how many times the message appears
    const logContent = readFileSync(logPath, 'utf8');
    const matches = logContent.match(/ignoring stale runner tasks/g) || [];
    expect(matches).toHaveLength(1);
    expect(logContent).toContain(`session=${SESSION}`);
    expect(logContent).toContain('running=1');

    // This test plants runnerState directly (bypassing the normal
    // attach()/onTasksChanged path), so nothing else clears it once the
    // assertions above are done. Left behind, it survives into the next
    // test's resume(): attach() never wipes stale runnerState.tasks, so a
    // fresh runner would come up already "reporting" this test's running
    // task until its own onTasksChanged fires. Clear it here to leave the
    // session exactly as later tests expect to find it.
    internals.runnerState.delete(SESSION);

    client.close();
  }, 30_000);

  it('cannot keep a subagent reported running once its sidecar goes quiet', async () => {
    const client = await connect();
    await client.call('sessions.subscribe', { sessionId: SESSION });
    await client.call('sessions.resume', { sessionId: SESSION });
    const runner = lastRunner!;

    // The substrate transport dies: detached the same way 'exited' is, but
    // deliberately left free to keep reporting so self-recovery can work
    // (onStatus can still fire afterwards, guarded only by the epoch — see
    // isLive() in attach() — not by `this.runners` membership).
    runner.events.onStatus('error', 'boom');
    runner.emitTasks([]);

    // `updateRunnerState`'s own guard (only creating a fresh runnerState
    // entry while `this.runners` still has the session) already stops a
    // late onTasksChanged from recreating one from nothing. The remaining
    // gap AC3 covers is a stale entry surviving detachment by some other
    // route (e.g. a write racing the cleanup) and still being trusted by
    // overlay() afterwards. Reach past the public event surface to plant
    // that directly, the way an untraceable production leak would: this is
    // what actually exercises the overlay() line under test, independent of
    // how a stale entry gets there.
    interface ServerInternals {
      runners: Map<string, unknown>;
      runnerState: Map<string, { tasks?: TaskSummary[] }>;
    }
    const internals = server as unknown as ServerInternals;
    expect(internals.runners.has(SESSION)).toBe(false);
    internals.runnerState.set(SESSION, {
      tasks: [
        {
          taskId: AGENT,
          toolUseId: TOOL_USE,
          kind: 'subagent',
          label: 'map the store',
          state: 'running',
          agentType: 'Explore',
          stepCount: 9,
          elapsedMs: 99_999,
        },
      ],
    });

    // The sidecar goes fresh right as the stale entry is planted, so a fix
    // that merely ignored the entry outright (instead of falling back to
    // ColdTaskCache) would still fail this: the row must come from disk, and
    // disk says running right now.
    const now = new Date();
    utimesSync(sidecarPath, now, now);

    const running = await waitForRowState(client.updates, 'running');
    // Disk-derived, not the runner's stale claim: no live metrics, and the
    // origin says nothing here can be stopped from a client.
    expect(running.origin).toBe('transcript');
    expect(running.stepCount).toBeUndefined();

    // The sidecar goes quiet; the existing tick has to notice on its own,
    // with nothing from the client and nothing further from the runner.
    const quiet = new Date(Date.now() - SIDECAR_RUNNING_WINDOW_MS - 60_000);
    utimesSync(sidecarPath, quiet, quiet);
    const closed = await waitForRowState(client.updates, 'closed');
    expect(closed.origin).toBe('transcript');
    client.close();
  }, 30_000);
});
