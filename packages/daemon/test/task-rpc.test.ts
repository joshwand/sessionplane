// Delegated-task surface over the full RPC path: Session.tasks on
// session.updated, sessions.stopTask, and sessions.subagentTranscript
// addressed both ways (by agentId, and by the tool call that spawned it).

import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { mangleProjectPath } from '@sessionplane/transcript';
import type { ChainSummary, ChatItem, TaskSummary } from '@sessionplane/protocol';

import { DaemonServer } from '../src/server.js';
import type {
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-tasks-'));
const CLAUDE_DIR = join(fixtureRoot, '.claude');
const PROJECT_CWD = '/Users/test/tasks';
const SESSION = 'eeeeeeee-1111-2222-3333-444444444444';

// Two Agent calls. The first has sidecar metadata naming its tool call; the
// second has no metadata at all and is reachable only through the agentId the
// Agent tool's own result text reports — the case that covers roughly a
// quarter of the sidecars on disk.
const AGENT_WITH_META = 'a1010101010101010';
const AGENT_NO_META = 'a2020202020202020';
const TOOL_USE_WITH_META = 'toolu_with_meta';
const TOOL_USE_NO_META = 'toolu_no_meta';

const TASK_ID = AGENT_WITH_META;

let server: DaemonServer;
let port: number;
let token: string;
let lastRunner: FakeRunner | undefined;

class FakeRunner implements Runner {
  readonly kind = 'fake';
  status: RunnerStatus = 'starting';
  stopTaskCalls: string[] = [];
  private tracked: TaskSummary[] = [];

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
    return this.tracked.map((task) => ({ ...task }));
  }

  async stopTask(taskId: string): Promise<boolean> {
    this.stopTaskCalls.push(taskId);
    const task = this.tracked.find((t) => t.taskId === taskId);
    if (task === undefined || task.state !== 'running') return false;
    task.state = 'stopped';
    this.events.onTasksChanged?.(this.tasks());
    return true;
  }

  /** Test hook: publish a task list the way a real runner's tracker would. */
  emitTasks(tasks: TaskSummary[]): void {
    this.tracked = tasks.map((task) => ({ ...task }));
    this.events.onTasksChanged?.(this.tasks());
  }

  async stop(): Promise<void> {
    this.status = 'exited';
    this.tracked = [];
    this.events.onTasksChanged?.([]);
    this.events.onStatus('exited');
  }
}

function line(record: Record<string, unknown>): string {
  return JSON.stringify(record);
}

beforeAll(async () => {
  const projectDir = join(CLAUDE_DIR, 'projects', mangleProjectPath(PROJECT_CWD));
  mkdirSync(projectDir, { recursive: true });

  const transcriptPath = join(projectDir, `${SESSION}.jsonl`);
  writeFileSync(
    transcriptPath,
    [
      line({
        type: 'user',
        uuid: 'u1',
        parentUuid: null,
        sessionId: SESSION,
        cwd: PROJECT_CWD,
        timestamp: '2026-08-13T00:00:00.000Z',
        message: { role: 'user', content: 'delegate two things' },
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
              id: TOOL_USE_WITH_META,
              name: 'Agent',
              input: { subagent_type: 'Explore', description: 'map the store' },
            },
            {
              type: 'tool_use',
              id: TOOL_USE_NO_META,
              name: 'Agent',
              input: { subagent_type: 'general-purpose', description: 'run the build' },
            },
          ],
        },
      }),
      line({
        type: 'user',
        uuid: 'u2',
        parentUuid: 'a1',
        sessionId: SESSION,
        cwd: PROJECT_CWD,
        timestamp: '2026-08-13T00:00:02.000Z',
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: TOOL_USE_WITH_META,
              content: [{ type: 'text', text: `Async agent launched successfully.\nagentId: ${AGENT_WITH_META}` }],
            },
            {
              type: 'tool_result',
              tool_use_id: TOOL_USE_NO_META,
              content: [{ type: 'text', text: `Async agent launched successfully.\nagentId: ${AGENT_NO_META}` }],
            },
          ],
        },
      }),
    ].join('\n') + '\n',
  );

  const subagentsDir = join(projectDir, SESSION, 'subagents');
  mkdirSync(subagentsDir, { recursive: true });
  const conversation = [
    line({
      type: 'user',
      uuid: 's1',
      parentUuid: null,
      isSidechain: true,
      sessionId: SESSION,
      timestamp: '2026-08-13T00:00:01.000Z',
      message: { role: 'user', content: 'go look' },
    }),
    line({
      type: 'assistant',
      uuid: 's2',
      parentUuid: 's1',
      sessionId: SESSION,
      timestamp: '2026-08-13T00:00:04.000Z',
      message: {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'toolu_inner', name: 'Grep', input: { pattern: 'x' } }],
      },
    }),
    line({
      type: 'user',
      uuid: 's3',
      parentUuid: 's2',
      isSidechain: true,
      sessionId: SESSION,
      timestamp: '2026-08-13T00:00:06.000Z',
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'toolu_inner', content: 'three matches' }],
      },
    }),
  ].join('\n') + '\n';

  writeFileSync(join(subagentsDir, `agent-${AGENT_WITH_META}.jsonl`), conversation);
  writeFileSync(
    join(subagentsDir, `agent-${AGENT_WITH_META}.meta.json`),
    JSON.stringify({
      agentType: 'Explore',
      description: 'map the store',
      toolUseId: TOOL_USE_WITH_META,
      model: 'sonnet',
      spawnDepth: 1,
    }),
  );
  writeFileSync(join(subagentsDir, `agent-${AGENT_NO_META}.jsonl`), conversation);
  // These sidecars record runs that are over, and the daemon reads a
  // sidecar's own mtime to tell a finished run from one still writing. Left
  // at whenever the fixture happened to be written they would read as work in
  // progress, so the settled time is stated rather than assumed.
  const settled = new Date(Date.now() - 10 * 60_000);
  utimesSync(join(subagentsDir, `agent-${AGENT_WITH_META}.jsonl`), settled, settled);
  utimesSync(join(subagentsDir, `agent-${AGENT_NO_META}.jsonl`), settled, settled);

  server = new DaemonServer({
    claudeDir: CLAUDE_DIR,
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

/** Wait for a session.updated whose session satisfies the predicate. */
async function waitForSession(
  client: { notifications: { method: string; params: Record<string, unknown> }[] },
  predicate: (session: { tasks?: TaskSummary[]; status?: string }) => boolean,
  startAt = 0,
): Promise<{ tasks?: TaskSummary[]; status?: string }> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    for (let i = client.notifications.length - 1; i >= startAt; i -= 1) {
      const note = client.notifications[i];
      if (note?.method !== 'session.updated') continue;
      const session = (note.params as { session: { tasks?: TaskSummary[] } }).session;
      if (predicate(session)) return session;
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('no matching session.updated arrived');
}

const RUNNING_TASK: TaskSummary = {
  taskId: TASK_ID,
  toolUseId: TOOL_USE_WITH_META,
  kind: 'subagent',
  label: 'map the store',
  state: 'running',
  agentType: 'Explore',
  stepCount: 5,
  elapsedMs: 10_805,
  tokens: 12_674,
  lastToolName: 'Grep',
  startedAt: '2026-08-13T00:00:01.000Z',
};

interface SubagentTranscriptResult {
  agentId: string;
  toolUseId?: string;
  agentType?: string;
  description?: string;
  model?: string;
  items: ChatItem[];
  summary: ChainSummary;
}

describe('Session.tasks', () => {
  it('derives closed rows from the sidecars on disk for a cold session', async () => {
    const client = await connect();
    const sessions = await client.call<{ sessionId: string; tasks?: TaskSummary[] }[]>(
      'sessions.list',
      {},
    );
    const session = sessions.find((s) => s.sessionId === SESSION);
    expect(session).toBeDefined();
    // Directory order is the filesystem's to choose; the rows are the claim here.
    const tasks = [...(session?.tasks ?? [])].sort((a, b) => a.taskId.localeCompare(b.taskId));
    expect(tasks).toEqual([
      {
        taskId: AGENT_WITH_META,
        toolUseId: TOOL_USE_WITH_META,
        kind: 'subagent',
        label: 'map the store',
        state: 'closed',
        origin: 'transcript',
        agentType: 'Explore',
        model: 'sonnet',
      },
      {
        taskId: AGENT_NO_META,
        kind: 'subagent',
        label: `subagent ${AGENT_NO_META.slice(0, 8)}`,
        state: 'closed',
        origin: 'transcript',
      },
    ]);
    client.close();
  });

  it('carries the runner task list onto session.updated', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    lastRunner?.emitTasks([RUNNING_TASK]);
    const session = await waitForSession(client, (s) => s.tasks?.[0]?.state === 'running');
    expect(session.tasks).toEqual([{ ...RUNNING_TASK, origin: 'runner' }]);
    client.close();
  });

  it('keeps an attached runner with a live background task running after a raw idle callback', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    const runner = lastRunner!;
    runner.emitTasks([RUNNING_TASK]);
    await waitForSession(client, (s) => s.tasks?.[0]?.state === 'running');

    // Claude's callback carries raw turn state while its getter still reports
    // activity from the live background task.
    runner.status = 'running';
    const notificationCount = client.notifications.length;
    runner.events.onStatus('idle');
    const pushed = await waitForSession(client, (s) => s.status === 'running', notificationCount);
    expect(pushed.status).toBe('running');
    const boundaryUpdates = client.notifications
      .slice(notificationCount)
      .filter((note) => note.method === 'session.updated')
      .map((note) => (note.params as { session: { status?: string } }).session.status);
    expect(boundaryUpdates).not.toContain('idle');
    const listed = await client.call<{ sessionId: string; status: string }[]>('sessions.list', {});
    expect(listed.find((session) => session.sessionId === SESSION)?.status).toBe('running');

    runner.status = 'idle';
    const completionCount = client.notifications.length;
    runner.emitTasks([{ ...RUNNING_TASK, state: 'ok' }]);
    const completed = await waitForSession(client, (s) => s.status === 'idle', completionCount);
    expect(completed.status).toBe('idle');
    const afterCompletion = await client.call<{ sessionId: string; status: string }[]>('sessions.list', {});
    expect(afterCompletion.find((session) => session.sessionId === SESSION)?.status).toBe('idle');
    client.close();
  });

  it('hands the rows back to the disk derivation when the runner goes', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    lastRunner?.emitTasks([RUNNING_TASK]);
    await waitForSession(client, (s) => s.tasks?.[0]?.state === 'running');
    await lastRunner?.stop();
    // The live row for the same subagent gives way to the cold one: same
    // taskId, no metrics, and a state that claims no outcome.
    const session = await waitForSession(client, (s) =>
      (s.tasks ?? []).every((task) => task.state === 'closed'),
    );
    const task = session.tasks?.find((t) => t.taskId === TASK_ID);
    expect(task).toMatchObject({ state: 'closed', origin: 'transcript', label: 'map the store' });
    expect(task?.stepCount).toBeUndefined();
    expect(task?.elapsedMs).toBeUndefined();
    client.close();
  });

  it('ignores a detached runner reporting a task running after it errored out', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    const runner = lastRunner!;
    // 'error' detaches the runner (removed from this.runners) the same way
    // 'exited' does, but — unlike 'exited' — the runner is deliberately left
    // free to keep firing events afterwards: self-recovery depends on that.
    // updateRunnerState's own guard (it only creates a fresh runnerState
    // entry while this.runners still has the session) already keeps this
    // particular path — a late onTasksChanged arriving after runnerState was
    // deleted alongside this.runners — from resurrecting a 'running' claim.
    // overlay()'s own fallback (proven separately in
    // detached-runner-cold-fallback.test.ts, which plants a stale entry
    // directly since it survives detachment by a route this test doesn't
    // reach) is what covers a stale entry that gets there some other way.
    runner.events.onStatus('error', 'boom');
    runner.emitTasks([RUNNING_TASK]);
    const sessions = await client.call<{ sessionId: string; tasks?: TaskSummary[] }[]>(
      'sessions.list',
      {},
    );
    const tasks = sessions.find((s) => s.sessionId === SESSION)?.tasks ?? [];
    expect(tasks.every((task) => task.state === 'closed')).toBe(true);
    expect(tasks.every((task) => task.origin === 'transcript')).toBe(true);
    client.close();
  });

  it('keeps a dead runner from putting a live list back, in either event order', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    const runner = lastRunner!;
    runner.emitTasks([RUNNING_TASK]);
    await waitForSession(client, (s) => s.tasks?.[0]?.state === 'running');
    // A runner can report its final, empty list after its exit was announced.
    // Its list dies with it, so what a client sees afterwards is the disk
    // derivation rather than anything the runner said.
    runner.events.onStatus('exited');
    runner.events.onTasksChanged?.([]);
    const sessions = await client.call<{ sessionId: string; tasks?: TaskSummary[] }[]>(
      'sessions.list',
      {},
    );
    const tasks = sessions.find((s) => s.sessionId === SESSION)?.tasks ?? [];
    expect(tasks.length).toBe(2);
    expect(tasks.every((task) => task.origin === 'transcript')).toBe(true);
    client.close();
  });
});

describe('sessions.stopTask', () => {
  it('stops one running task and reports the stop as accepted', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    lastRunner?.emitTasks([RUNNING_TASK]);
    await waitForSession(client, (s) => (s.tasks?.length ?? 0) > 0);

    const result = await client.call<{ stopped: boolean }>('sessions.stopTask', {
      sessionId: SESSION,
      taskId: TASK_ID,
    });
    expect(result).toEqual({ stopped: true });
    expect(lastRunner?.stopTaskCalls).toContain(TASK_ID);
    const session = await waitForSession(client, (s) => s.tasks?.[0]?.state === 'stopped');
    expect(session.tasks?.[0]?.state).toBe('stopped');
    client.close();
  });

  it('refuses an id the runner has no live task for', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    lastRunner?.emitTasks([RUNNING_TASK]);
    await expect(
      client.call('sessions.stopTask', { sessionId: SESSION, taskId: 'not-a-task' }),
    ).rejects.toThrow(/-32009/);
    client.close();
  });

  it('refuses a session with no runner', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    await lastRunner?.stop();
    await expect(
      client.call('sessions.stopTask', { sessionId: SESSION, taskId: TASK_ID }),
    ).rejects.toThrow(/-32002/);
    client.close();
  });
});

describe('sessions.subagentTranscript', () => {
  it('opens a sidecar by agentId, with its conversation and a summary', async () => {
    const client = await connect();
    const result = await client.call<SubagentTranscriptResult>('sessions.subagentTranscript', {
      sessionId: SESSION,
      agentId: AGENT_WITH_META,
    });
    expect(result.agentId).toBe(AGENT_WITH_META);
    expect(result.toolUseId).toBe(TOOL_USE_WITH_META);
    expect(result.agentType).toBe('Explore');
    expect(result.description).toBe('map the store');
    expect(result.model).toBe('sonnet');
    expect(result.items.some((i) => i.kind === 'tool')).toBe(true);
    expect(result.summary.stepCount).toBe(1);
    expect(result.summary.toolNames).toEqual(['Grep']);
    expect(result.summary.elapsedMs).toBe(5_000);
    expect(result.summary.status).toBe('ok');
    client.close();
  });

  it('opens a sidecar by the tool call named in its metadata', async () => {
    const client = await connect();
    const result = await client.call<SubagentTranscriptResult>('sessions.subagentTranscript', {
      sessionId: SESSION,
      toolUseId: TOOL_USE_WITH_META,
    });
    expect(result.agentId).toBe(AGENT_WITH_META);
    client.close();
  });

  it('opens a sidecar with no metadata, via the agentId in the tool result text', async () => {
    const client = await connect();
    const result = await client.call<SubagentTranscriptResult>('sessions.subagentTranscript', {
      sessionId: SESSION,
      toolUseId: TOOL_USE_NO_META,
    });
    expect(result.agentId).toBe(AGENT_NO_META);
    // No metadata file, so nothing describes it beyond its conversation.
    expect(result.agentType).toBeUndefined();
    expect(result.items.length).toBeGreaterThan(0);
    client.close();
  });

  it('refuses an unknown agentId', async () => {
    const client = await connect();
    await expect(
      client.call('sessions.subagentTranscript', { sessionId: SESSION, agentId: 'adeadbeef' }),
    ).rejects.toThrow(/-32009/);
    client.close();
  });

  it('refuses a call that names neither an agentId nor a toolUseId', async () => {
    const client = await connect();
    await expect(
      client.call('sessions.subagentTranscript', { sessionId: SESSION }),
    ).rejects.toThrow(/-32602/);
    client.close();
  });

  it('refuses an unknown session', async () => {
    const client = await connect();
    await expect(
      client.call('sessions.subagentTranscript', {
        sessionId: '00000000-0000-0000-0000-000000000000',
        agentId: AGENT_WITH_META,
      }),
    ).rejects.toThrow(/-32000/);
    client.close();
  });
});
