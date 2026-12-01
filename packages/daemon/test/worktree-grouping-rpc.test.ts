// A session launched in a worktree belongs to the repo the worktree was cut
// from, and the sidebar groups it there by reading repoRootPath off the
// record. This drives the whole path with a worktree git really made — not a
// fixture standing in for one — for both ways a session gets a record: one
// recovered from a transcript on disk, and one created through the RPC in a
// worktree that already existed.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { mangleProjectPath } from '@sessionplane/transcript';
import type { Session, TaskSummary } from '@sessionplane/protocol';

import { DaemonServer } from '../src/server.js';
import { clearWorktreeCache } from '../src/worktree.js';
import type {
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';

// git records the worktree's gitdir as a resolved path, and on macOS the temp
// dir is reached through a symlink — so the fixture works in resolved paths
// throughout, the way a repository under a user's home directory already is.
const fixtureRoot = realpathSync(mkdtempSync(join(tmpdir(), 'sessionplane-wt-group-')));
const CLAUDE_DIR = join(fixtureRoot, '.claude');
const REPO = join(fixtureRoot, 'repo');
/** Where `git worktree add` puts it: outside the repo, no naming convention. */
const EXTERNAL_WORKTREE = join(fixtureRoot, 'feature-work');
const WORKTREE_BRANCH = 'feature-work';
const COLD_SESSION = 'b7b7b7b7-1111-2222-3333-444444444444';

class StubRunner implements Runner {
  readonly kind = 'stub';
  status: RunnerStatus = 'starting';
  startOptions: RunnerStartOptions | undefined;
  constructor(readonly events: RunnerEvents) {}
  async start(options: RunnerStartOptions): Promise<void> {
    this.startOptions = options;
    this.status = 'idle';
    this.events.onStatus('idle');
  }
  send(): void {}
  async interrupt(): Promise<void> {}
  async setPermissionMode(): Promise<void> {}
  respondPermission(): boolean {
    return false;
  }
  tasks(): TaskSummary[] {
    return [];
  }
  async stop(): Promise<void> {
    this.status = 'exited';
    this.events.onStatus('exited');
  }
}

let server: DaemonServer;
let port: number;
let token: string;

function git(cwd: string, args: string[]): void {
  execFileSync('git', ['-C', cwd, ...args], {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@t',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@t',
    },
  });
}

beforeAll(async () => {
  mkdirSync(REPO, { recursive: true });
  git(REPO, ['init', '-q']);
  writeFileSync(join(REPO, 'file.txt'), 'x\n');
  git(REPO, ['add', '.']);
  git(REPO, ['commit', '-q', '-m', 'init']);
  // The thing SessionPlane did not make and cannot recognise by path.
  git(REPO, ['worktree', 'add', '-q', EXTERNAL_WORKTREE, '-b', WORKTREE_BRANCH]);
  clearWorktreeCache();

  // A session whose transcript records the worktree as its cwd, which is what
  // a session started with `claude` inside that directory leaves behind.
  const projectDir = join(CLAUDE_DIR, 'projects', mangleProjectPath(EXTERNAL_WORKTREE));
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(
    join(projectDir, `${COLD_SESSION}.jsonl`),
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      parentUuid: null,
      sessionId: COLD_SESSION,
      cwd: EXTERNAL_WORKTREE,
      gitBranch: WORKTREE_BRANCH,
      timestamp: '2026-08-18T00:00:00.000Z',
      message: { role: 'user', content: 'work in here' },
    }) + '\n',
  );

  server = new DaemonServer({
    claudeDir: CLAUDE_DIR,
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    stateDir: join(fixtureRoot, '.sessionplane'),
  });
  server.runnerFactory = (events) => new StubRunner(events);
  const info = await server.listen();
  port = info.port;
  token = info.token;
});

afterAll(async () => {
  await server.close();
  rmSync(fixtureRoot, { recursive: true, force: true });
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

describe('a session living in a worktree SessionPlane did not create', () => {
  it('is reported against the repo the worktree belongs to', async () => {
    const sessions = await call<Session[]>('sessions.list');
    const session = sessions.find((s) => s.sessionId === COLD_SESSION);
    expect(session).toBeDefined();
    // Its own cwd stays its project root — that is where it is working — but
    // the repo behind it is what the sidebar groups on, and without it this
    // session would stand up a project of its own beside the repo.
    expect(session?.project.rootPath).toBe(EXTERNAL_WORKTREE);
    expect(session?.worktreePath).toBe(EXTERNAL_WORKTREE);
    expect(session?.repoRootPath).toBe(REPO);
  });

  it('is recognised at creation too, so a new session there joins the repo', async () => {
    const { session } = await call<{ session: Session }>('sessions.create', {
      cwd: EXTERNAL_WORKTREE,
    });
    expect(session.project.rootPath).toBe(EXTERNAL_WORKTREE);
    expect(session.worktreePath).toBe(EXTERNAL_WORKTREE);
    expect(session.repoRootPath).toBe(REPO);
  });

  it('leaves a session created in the repo itself ungrouped under anything else', async () => {
    const { session } = await call<{ session: Session }>('sessions.create', { cwd: REPO });
    expect(session.project.rootPath).toBe(REPO);
    expect(session.worktreePath).toBeUndefined();
    expect(session.repoRootPath).toBeUndefined();
  });
});
