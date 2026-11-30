// A sidecar's mtime speaks for the session only where nothing better is
// answering. A live process file is CC's own report of what the session is
// doing, written by the process doing it, and it stays authoritative even
// when a subagent's file was touched moments ago — a turn that just finished
// leaves a warm sidecar behind for the rest of the freshness window, and
// promoting on that would have every delegated turn end in a false "running".

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { mangleProjectPath } from '@sessionplane/transcript';
import type { Session } from '@sessionplane/protocol';

import { DaemonServer } from '../src/server.js';
import type {
  Runner,
  RunnerEvents,
  RunnerStatus,
} from '../src/runners/runner.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-sidecar-status-'));
const CLAUDE_DIR = join(fixtureRoot, '.claude');
const PROJECT_CWD = '/Users/test/sidecarstatus';
const SESSION = 'a9a9a9a9-1111-2222-3333-444444444444';
const AGENT = 'd2020202020202020';

/** A second session, with no process file: nothing live reports on this one. */
const FAILED_SESSION = 'a8a8a8a8-1111-2222-3333-444444444444';
const FAILED_AGENT = 'd3030303030303030';
const FAILURE = 'Error: SDK transport closed unexpectedly (code 1)';

let server: DaemonServer;
let port: number;
let token: string;

/** Reports the failure the moment it is started, then is gone, as a real one is. */
class FailingRunner implements Runner {
  readonly kind = 'fake';
  status: RunnerStatus = 'starting';
  constructor(readonly events: RunnerEvents) {}
  async start(): Promise<void> {
    this.status = 'error';
    this.events.onStatus('error', FAILURE);
  }
  send(): void {}
  async interrupt(): Promise<void> {}
  async setPermissionMode(): Promise<void> {}
  respondPermission(): boolean {
    return false;
  }
  async stop(): Promise<void> {
    this.status = 'exited';
    this.events.onStatus('exited');
  }
}

function line(record: Record<string, unknown>): string {
  return JSON.stringify(record);
}

/** A transcript ending on the assistant's delegation, plus a sidecar written now. */
function writeDelegatingSession(sessionId: string, agentId: string): void {
  const projectDir = join(CLAUDE_DIR, 'projects', mangleProjectPath(PROJECT_CWD));
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(
    join(projectDir, `${sessionId}.jsonl`),
    [
      line({
        type: 'user',
        uuid: 'u1',
        parentUuid: null,
        sessionId,
        cwd: PROJECT_CWD,
        timestamp: '2026-08-14T00:00:00.000Z',
        message: { role: 'user', content: 'delegate it' },
      }),
      line({
        type: 'assistant',
        uuid: 'a1',
        parentUuid: 'u1',
        sessionId,
        cwd: PROJECT_CWD,
        timestamp: '2026-08-14T00:00:01.000Z',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: `toolu_${agentId}`,
              name: 'Agent',
              input: { subagent_type: 'Explore', description: 'read the store' },
            },
          ],
        },
      }),
    ].join('\n') + '\n',
  );
  const subagentsDir = join(projectDir, sessionId, 'subagents');
  mkdirSync(subagentsDir, { recursive: true });
  writeFileSync(join(subagentsDir, `agent-${agentId}.jsonl`), '');
  writeFileSync(
    join(subagentsDir, `agent-${agentId}.meta.json`),
    JSON.stringify({ agentType: 'Explore', description: 'read the store' }),
  );
}

beforeAll(async () => {
  // Both sessions look the same on disk: a transcript ending on a delegation,
  // and a sidecar written just now. What differs is who else is reporting.
  writeDelegatingSession(SESSION, AGENT);
  writeDelegatingSession(FAILED_SESSION, FAILED_AGENT);

  // The live process file CC keeps for the first session, saying it is idle.
  // No procStart, so the observer validates it on PID liveness alone and this
  // process stands in for the CLI.
  const sessionsDir = join(CLAUDE_DIR, 'sessions');
  mkdirSync(sessionsDir, { recursive: true });
  writeFileSync(
    join(sessionsDir, `${process.pid}.json`),
    JSON.stringify({ pid: process.pid, sessionId: SESSION, status: 'idle' }),
  );

  server = new DaemonServer({
    claudeDir: CLAUDE_DIR,
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    stateDir: join(fixtureRoot, '.sessionplane'),
  });
  server.runnerFactory = (events) => new FailingRunner(events);
  const info = await server.listen();
  port = info.port;
  token = info.token;
  await server.observer.refresh();
});

async function call<T>(method: string, params: unknown = {}): Promise<T> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  try {
    socket.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }));
    return await new Promise<T>((resolve, reject) => {
      socket.on('message', (data) => {
        const message = JSON.parse(String(data));
        if (message.id !== 1) return;
        if (message.error) reject(new Error(JSON.stringify(message.error)));
        else resolve(message.result as T);
      });
    });
  } finally {
    socket.close();
  }
}

afterAll(async () => {
  await server.close();
  rmSync(fixtureRoot, { recursive: true, force: true });
});

describe('a session whose live process reports on itself', () => {
  it('keeps the status its process file gives it, warm sidecar or not', async () => {
    const listed = await call<Session[]>('sessions.list');
    const session = listed.find((s) => s.sessionId === SESSION);
    expect(session).toBeDefined();
    expect(session?.status).toBe('idle');
    // The row is still promoted: the sidecar is fresh, and what it reports is
    // the subagent, which is a different question from what the parent is
    // doing.
    expect(session?.tasks?.find((task) => task.taskId === AGENT)?.state).toBe('running');
  });
});

// An error detaches the runner that reported it, and from then on the status
// derived from disk is 'unknown' — one of the three the sidecar is allowed to
// speak over. So excluding 'error' from that set does nothing on its own here:
// the run that failed would come back as 'running' for the rest of the
// freshness window, wearing the error text it still carries.
describe('a session whose last run under this daemon failed', () => {
  it('keeps saying so while a sidecar from the failed run is still warm', async () => {
    await call('sessions.resume', { sessionId: FAILED_SESSION });
    const listed = await call<Session[]>('sessions.list');
    const session = listed.find((s) => s.sessionId === FAILED_SESSION);
    expect(session?.statusDetail).toBe(FAILURE);
    expect(session?.status).not.toBe('running');
    // The row underneath still reports the subagent, which is a fact about the
    // sidecar rather than about the run that failed.
    expect(session?.tasks?.find((task) => task.taskId === FAILED_AGENT)?.state).toBe('running');
  });
});
