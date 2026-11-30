// sessions.resume when the transcript's last recorded cwd was deleted.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('../src/resume-cwd.js');

import { mangleProjectPath } from '@sessionplane/transcript';

import { DaemonServer } from '../src/server.js';
import type { Runner, RunnerEvents, RunnerStartOptions, RunnerStatus } from '../src/runners/runner.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-resume-cwd-rpc-'));
const LIVE_LAUNCH = join(fixtureRoot, 'repo');
const GONE_LAUNCH = join(fixtureRoot, 'gone-repo');
const DELETED_WORKTREE = join(LIVE_LAUNCH, '.claude', 'worktrees', 'agent-gone');
const WORKTREE_SESSION = 'aaaaaaaa-1111-2222-3333-000000000001';
const NOTHING_SESSION = 'aaaaaaaa-1111-2222-3333-000000000002';

class CapturingRunner implements Runner {
  readonly kind = 'capturing';
  status: RunnerStatus = 'idle';
  startedWith: RunnerStartOptions | undefined;
  constructor(readonly events: RunnerEvents) {}
  async start(options: RunnerStartOptions): Promise<void> {
    this.startedWith = options;
    this.events.onStatus('idle');
  }
  send(): void {}
  async interrupt(): Promise<void> {}
  async setPermissionMode(): Promise<void> {}
  respondPermission(): boolean {
    return false;
  }
  async stop(): Promise<void> {
    this.events.onStatus('exited');
  }
}

function writeSession(sessionId: string, launch: string, lastCwd: string): void {
  const dir = join(fixtureRoot, '.claude', 'projects', mangleProjectPath(launch));
  mkdirSync(dir, { recursive: true });
  const line = (cwd: string, n: number) =>
    JSON.stringify({
      type: 'user',
      uuid: `u${n}`,
      parentUuid: null,
      sessionId,
      cwd,
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: 'hello' },
    });
  writeFileSync(join(dir, `${sessionId}.jsonl`), [line(launch, 1), line(lastCwd, 2)].join('\n') + '\n');
}

let server: DaemonServer;
let port: number;
let token: string;
let lastRunner: CapturingRunner | undefined;

beforeAll(async () => {
  mkdirSync(LIVE_LAUNCH, { recursive: true });
  writeSession(WORKTREE_SESSION, LIVE_LAUNCH, DELETED_WORKTREE);
  writeSession(NOTHING_SESSION, GONE_LAUNCH, DELETED_WORKTREE);
  server = new DaemonServer({
    claudeDir: join(fixtureRoot, '.claude'),
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    stateDir: join(fixtureRoot, '.sessionplane'),
  });
  server.runnerFactory = (events) => {
    lastRunner = new CapturingRunner(events);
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

async function resume(sessionId: string): Promise<void> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  try {
    const response = await new Promise<{ error?: { message: string } }>((resolve) => {
      socket.on('message', (data) => {
        const message = JSON.parse(String(data));
        if (message.id === 1) resolve(message);
      });
      socket.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'sessions.resume', params: { sessionId } }));
    });
    if (response.error) throw new Error(response.error.message);
  } finally {
    socket.close();
  }
}

describe('sessions.resume with a deleted last cwd', () => {
  it('starts the runner in the launch cwd', async () => {
    await resume(WORKTREE_SESSION);
    expect(lastRunner?.startedWith?.cwd).toBe(LIVE_LAUNCH);
  });

  it('fails naming the missing directory, without starting a runner', async () => {
    lastRunner = undefined;
    await expect(resume(NOTHING_SESSION)).rejects.toThrow(DELETED_WORKTREE);
    expect(lastRunner).toBeUndefined();
  });
});
