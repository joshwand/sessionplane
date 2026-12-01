// A subagent of a session SessionPlane only observes announces nothing. Its
// sidecar appears and grows on disk, and it stops growing when the run ends —
// no event either way. So the daemon's periodic tick is what has to notice,
// and it has to notice both edges: without the second one a row promoted to
// 'running' would be broadcast once and pulse forever, because nothing else
// would ever revisit it.

import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { mangleProjectPath } from '@sessionplane/transcript';
import type { Session, TaskSummary } from '@sessionplane/protocol';

import { DaemonServer } from '../src/server.js';
import { SIDECAR_RUNNING_WINDOW_MS } from '../src/cold-tasks.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-cold-tick-'));
const CLAUDE_DIR = join(fixtureRoot, '.claude');
const PROJECT_CWD = '/Users/test/coldtick';
const SESSION = 'f1f1f1f1-2222-3333-4444-555555555555';
const AGENT = 'c1010101010101010';
const TOOL_USE = 'toolu_cold_tick';
/** Well under the freshness recheck, so a handful of ticks cover a change. */
const TICK_MS = 60;

let server: DaemonServer;
let port: number;
let token: string;
let sidecarPath: string;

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

  server = new DaemonServer(
    {
      claudeDir: CLAUDE_DIR,
      claudeStateFile: join(fixtureRoot, '.claude.json'),
      stateDir: join(fixtureRoot, '.sessionplane'),
    },
    undefined,
    { waitingRefreshMs: TICK_MS },
  );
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

/** The subagent row on the newest session.updated that carries one. */
function latestRow(updates: Session[]): TaskSummary | undefined {
  for (let i = updates.length - 1; i >= 0; i -= 1) {
    const row = updates[i]?.tasks?.find((task) => task.taskId === AGENT);
    if (row !== undefined) return row;
  }
  return undefined;
}

/** The newest session.updated that carried a subagent row at all. */
function latestSession(updates: Session[]): Session | undefined {
  for (let i = updates.length - 1; i >= 0; i -= 1) {
    const update = updates[i];
    if (update?.tasks?.some((task) => task.taskId === AGENT) === true) return update;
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

describe('a subagent of a session SessionPlane only observes', () => {
  it('is broadcast as running while its sidecar grows, and as closed once it stops', async () => {
    const client = await connect();
    // A file written just now is a run in progress; the tick has to find it
    // without anyone asking, which is the whole point of watching a session.
    const now = new Date();
    utimesSync(sidecarPath, now, now);
    await client.call('sessions.subscribe', { sessionId: SESSION });

    const running = await waitForRowState(client.updates, 'running');
    // Running and read-only at once: the state says a subagent is working,
    // the origin says nothing here can stop it.
    expect(running.origin).toBe('transcript');
    expect(running.stepCount).toBeUndefined();
    // And the session itself says so. Its transcript ends with the assistant
    // message that made the delegation, which on its own derives 'done' — a
    // parent drawn as finished with a working child under it.
    expect(latestSession(client.updates)?.status).toBe('running');

    // The run ends, which on disk is just the file going quiet.
    const quiet = new Date(Date.now() - SIDECAR_RUNNING_WINDOW_MS - 60_000);
    utimesSync(sidecarPath, quiet, quiet);
    const closed = await waitForRowState(client.updates, 'closed');
    expect(closed.origin).toBe('transcript');
    // The parent settles with it: the promotion is only ever as good as the
    // sidecar behind it, so nothing keeps claiming the session is at work.
    expect(latestSession(client.updates)?.status).toBe('done');
    client.close();
  }, 30_000);
});
