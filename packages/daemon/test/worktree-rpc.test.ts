// worktrees.list / worktrees.remove / worktrees.merge RPCs plus repoRootPath
// population, over real git fixture repos.

import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DaemonServer } from '../src/server.js';
import { createWorktree } from '../src/worktree.js';
import type { Runner, RunnerEvents, RunnerStatus } from '../src/runners/runner.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-worktree-'));
const COLD_SESSION = 'eeeeeeee-1111-2222-3333-444444444444';
const COLD_DEEP_SESSION = 'ffffffff-1111-2222-3333-444444444444';
const COLD_REPO = '/Users/test/coldproj';
const COLD_WORKTREE = `${COLD_REPO}/.claude/worktrees/abcd1234`;
const COLD_DEEP_CWD = `${COLD_WORKTREE}/packages/deep`;

const GIT_IDENT_NAME = 't';
const GIT_IDENT_EMAIL = 't@t';

const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: GIT_IDENT_NAME,
  GIT_AUTHOR_EMAIL: GIT_IDENT_EMAIL,
  GIT_COMMITTER_NAME: GIT_IDENT_NAME,
  GIT_COMMITTER_EMAIL: GIT_IDENT_EMAIL,
};

function sh(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { env: gitEnv, encoding: 'utf8' }).trim();
}

/** Fresh repo with one committed file; returns its git-canonical (realpath) root. */
function makeRepo(name: string): string {
  const dir = join(fixtureRoot, name);
  mkdirSync(dir, { recursive: true });
  execFileSync('git', ['-C', dir, 'init', '-q'], { env: gitEnv });
  // Repo-local identity: the daemon merges in this repo from its own process, which
  // has no ambient git identity on CI runners.
  sh(dir, ['config', 'user.name', GIT_IDENT_NAME]);
  sh(dir, ['config', 'user.email', GIT_IDENT_EMAIL]);
  writeFileSync(join(dir, 'file.txt'), 'base\n');
  sh(dir, ['add', '.']);
  sh(dir, ['commit', '-q', '-m', 'init']);
  return realpathSync(dir);
}

/** Runner that starts idle and does nothing; worktree tests only need sessions.create to succeed. */
class NullRunner implements Runner {
  readonly kind = 'null';
  status: RunnerStatus = 'starting';
  stopped = 0;
  constructor(readonly events: RunnerEvents) {}
  async start(): Promise<void> {
    this.status = 'idle';
    this.events.onStatus('idle');
  }
  async setPermissionMode(): Promise<void> {}
  send(): void {}
  respondPermission(): boolean {
    return false;
  }
  async interrupt(): Promise<void> {}
  async stop(): Promise<void> {
    this.stopped += 1;
    this.status = 'exited';
  }
}

let server: DaemonServer;
let port: number;
let token: string;
let lastRunner: NullRunner | undefined;

beforeAll(async () => {
  // Cold-session transcript whose cwd sits inside a (purely fictional) worktree.
  const projectDir = join(fixtureRoot, '.claude', 'projects', '-Users-test-coldproj');
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(
    join(projectDir, `${COLD_SESSION}.jsonl`),
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      parentUuid: null,
      sessionId: COLD_SESSION,
      cwd: COLD_WORKTREE,
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: 'hello from a worktree' },
    }) + '\n',
  );
  // Second cold session whose cwd sits deeper inside the same worktree.
  const deepProjectDir = join(
    fixtureRoot,
    '.claude',
    'projects',
    '-Users-test-coldproj--claude-worktrees-abcd1234-packages-deep',
  );
  mkdirSync(deepProjectDir, { recursive: true });
  writeFileSync(
    join(deepProjectDir, `${COLD_DEEP_SESSION}.jsonl`),
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      parentUuid: null,
      sessionId: COLD_DEEP_SESSION,
      cwd: COLD_DEEP_CWD,
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: 'hello from deep inside a worktree' },
    }) + '\n',
  );

  server = new DaemonServer({
    claudeDir: join(fixtureRoot, '.claude'),
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    stateDir: join(fixtureRoot, '.sessionplane'),
  });
  server.runnerFactory = (events) => {
    lastRunner = new NullRunner(events);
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
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) pending.get(m.id)?.(m);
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
      if (response.error) throw new Error(`${response.error.code}: ${response.error.message}`);
      return response.result as T;
    },
  };
}

interface WorktreeRow {
  name: string;
  path: string;
  branch: string;
  head: string;
  dirty: boolean;
  prunable: boolean;
  sessionIds: string[];
}

describe('worktree RPCs', () => {
  it('lists a created worktree with head, dirty flag, and its session; removal honors force', async () => {
    const repo = makeRepo('repo-list');
    const client = await connect();

    const { session } = await client.call<{
      session: { sessionId: string; worktreePath?: string; gitBranch?: string; repoRootPath?: string };
    }>('sessions.create', { cwd: repo, worktree: true });
    expect(session.repoRootPath).toBe(repo);

    let { worktrees } = await client.call<{ worktrees: WorktreeRow[] }>('worktrees.list', {
      repoPath: repo,
    });
    expect(worktrees).toHaveLength(1);
    const wt = worktrees[0]!;
    expect(wt.path).toBe(session.worktreePath);
    expect(wt.branch).toBe(session.gitBranch);
    expect(wt.head).toMatch(/^[0-9a-f]{40}$/);
    expect(wt.dirty).toBe(false);
    expect(wt.prunable).toBe(false);
    expect(wt.sessionIds).toContain(session.sessionId);

    // An uncommitted file flips the dirty flag.
    writeFileSync(join(wt.path, 'scratch.txt'), 'wip\n');
    ({ worktrees } = await client.call<{ worktrees: WorktreeRow[] }>('worktrees.list', {
      repoPath: repo,
    }));
    expect(worktrees[0]!.dirty).toBe(true);

    // Dirty removal without force is refused with WorktreeDirty.
    await expect(
      client.call('worktrees.remove', { repoPath: repo, worktreePath: wt.path }),
    ).rejects.toThrow(/-32004/);
    expect(existsSync(wt.path)).toBe(true);

    // Forced removal with deleteBranch drops both the checkout and the branch.
    await client.call('worktrees.remove', {
      repoPath: repo,
      worktreePath: wt.path,
      force: true,
      deleteBranch: true,
    });
    expect(existsSync(wt.path)).toBe(false);
    expect(sh(repo, ['branch', '--list', wt.branch])).toBe('');
    client.close();
  });

  it('lists a worktree whose directory was deleted as prunable and still removes it', async () => {
    const repo = makeRepo('repo-prunable');
    const worktree = await createWorktree(repo);
    // Simulate the user deleting the checkout out from under git.
    rmSync(worktree.path, { recursive: true, force: true });

    const client = await connect();
    const { worktrees } = await client.call<{ worktrees: WorktreeRow[] }>('worktrees.list', {
      repoPath: repo,
    });
    expect(worktrees).toHaveLength(1);
    expect(worktrees[0]!.prunable).toBe(true);
    expect(worktrees[0]!.dirty).toBe(false);
    expect(worktrees[0]!.branch).toBe(worktree.branch);

    await client.call('worktrees.remove', {
      repoPath: repo,
      worktreePath: worktree.path,
      deleteBranch: true,
    });
    expect(sh(repo, ['worktree', 'list', '--porcelain'])).not.toContain(worktree.path);
    expect(sh(repo, ['branch', '--list', worktree.branch])).toBe('');
    client.close();
  });

  it('refuses branch deletion of an unmerged branch with BranchNotMerged, even under force', async () => {
    const repo = makeRepo('repo-unmerged-branch');
    const worktree = await createWorktree(repo);
    // A committed change on the worktree branch that main does not have.
    writeFileSync(join(worktree.path, 'feature.txt'), 'feature\n');
    sh(worktree.path, ['add', '.']);
    sh(worktree.path, ['commit', '-q', '-m', 'feature']);
    // An untracked scratch file makes the checkout dirty, forcing force: true.
    writeFileSync(join(worktree.path, 'scratch.txt'), 'wip\n');

    const client = await connect();
    await expect(
      client.call('worktrees.remove', {
        repoPath: repo,
        worktreePath: worktree.path,
        force: true,
        deleteBranch: true,
      }),
    ).rejects.toThrow(new RegExp(`-32007.*${worktree.branch}`));
    // The worktree itself was removed; the unmerged branch survives.
    expect(existsSync(worktree.path)).toBe(false);
    expect(sh(repo, ['branch', '--list', worktree.branch])).not.toBe('');
    client.close();
  });

  it('stops live runners attached inside a worktree before removing it', async () => {
    const repo = makeRepo('repo-live-remove');
    const client = await connect();
    const { session } = await client.call<{
      session: { sessionId: string; worktreePath?: string };
    }>('sessions.create', { cwd: repo, worktree: true });
    const runner = lastRunner!;
    expect(runner.stopped).toBe(0);

    await client.call('worktrees.remove', {
      repoPath: repo,
      worktreePath: session.worktreePath!,
      deleteBranch: true,
    });
    expect(runner.stopped).toBe(1);
    // The runner is detached: further sends fail with NotAttached.
    await expect(
      client.call('sessions.send', { sessionId: session.sessionId, text: 'hi' }),
    ).rejects.toThrow(/-32002/);
    expect(existsSync(session.worktreePath!)).toBe(false);
    client.close();
  });

  it('drops the runner overlay of a runner that exits without saying so', async () => {
    // NullRunner.stop() never emits 'exited', which is the case the removal
    // path deletes defensively for. Runner facts describe a live runner, so
    // the session must come back carrying none once its runner is gone.
    const repo = makeRepo('repo-live-tasks');
    const client = await connect();
    const { session } = await client.call<{
      session: { sessionId: string; worktreePath?: string };
    }>('sessions.create', { cwd: repo, worktree: true });
    lastRunner!.events.onTasksChanged?.([
      { taskId: 'a1010101010101010', kind: 'subagent', label: 'map the store', state: 'running' },
    ]);
    const before = await client.call<{ sessionId: string; tasks?: unknown[] }[]>('sessions.list', {});
    expect(before.find((s) => s.sessionId === session.sessionId)?.tasks).toHaveLength(1);

    await client.call('worktrees.remove', {
      repoPath: repo,
      worktreePath: session.worktreePath!,
      deleteBranch: true,
    });
    const after = await client.call<{ sessionId: string; tasks?: unknown[] }[]>('sessions.list', {});
    expect(after.find((s) => s.sessionId === session.sessionId)?.tasks).toBeUndefined();
    client.close();
  });

  it('refuses to remove a path outside the managed worktrees dir', async () => {
    const repo = makeRepo('repo-remove-outside');
    const client = await connect();
    await expect(
      client.call('worktrees.remove', { repoPath: repo, worktreePath: repo }),
    ).rejects.toThrow(/outside/);
    client.close();
  });

  it('merges a worktree commit into the main checkout and reports the commit', async () => {
    const repo = makeRepo('repo-merge');
    const worktree = await createWorktree(repo);
    writeFileSync(join(worktree.path, 'feature.txt'), 'feature\n');
    sh(worktree.path, ['add', '.']);
    sh(worktree.path, ['commit', '-q', '-m', 'feature']);

    const client = await connect();
    const result = await client.call<{ merged: true; commit: string }>('worktrees.merge', {
      repoPath: repo,
      branch: worktree.branch,
    });
    expect(result.merged).toBe(true);
    expect(result.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(result.commit).toBe(sh(repo, ['rev-parse', 'HEAD']));
    expect(existsSync(join(repo, 'feature.txt'))).toBe(true);
    client.close();
  });

  it('refuses to merge into a dirty main checkout', async () => {
    const repo = makeRepo('repo-merge-dirty');
    const worktree = await createWorktree(repo);
    writeFileSync(join(repo, 'file.txt'), 'local edit\n');

    const client = await connect();
    await expect(
      client.call('worktrees.merge', { repoPath: repo, branch: worktree.branch }),
    ).rejects.toThrow(/-32005/);
    client.close();
  });

  it('aborts a conflicting merge, names the files, and leaves the repo mergeless', async () => {
    const repo = makeRepo('repo-merge-conflict');
    const worktree = await createWorktree(repo);
    // Divergent edits to the same file on both sides.
    writeFileSync(join(worktree.path, 'file.txt'), 'worktree version\n');
    sh(worktree.path, ['add', '.']);
    sh(worktree.path, ['commit', '-q', '-m', 'worktree change']);
    writeFileSync(join(repo, 'file.txt'), 'main version\n');
    sh(repo, ['add', '.']);
    sh(repo, ['commit', '-q', '-m', 'main change']);

    const client = await connect();
    await expect(
      client.call('worktrees.merge', { repoPath: repo, branch: worktree.branch }),
    ).rejects.toThrow(/-32006.*file\.txt/);
    // The merge was aborted: no MERGE_HEAD, clean status.
    expect(() => sh(repo, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).toThrow();
    expect(sh(repo, ['status', '--porcelain'])).toBe('');
    client.close();
  });

  it('derives repoRootPath and worktreePath for cold sessions from the cwd alone', async () => {
    const client = await connect();
    const sessions = await client.call<
      { sessionId: string; repoRootPath?: string; worktreePath?: string }[]
    >('sessions.list', {});
    const cold = sessions.find((s) => s.sessionId === COLD_SESSION);
    expect(cold).toBeDefined();
    expect(cold!.repoRootPath).toBe(COLD_REPO);
    expect(cold!.worktreePath).toBe(COLD_WORKTREE);
    // A cwd deeper inside the worktree still yields the worktree root.
    const deep = sessions.find((s) => s.sessionId === COLD_DEEP_SESSION);
    expect(deep).toBeDefined();
    expect(deep!.repoRootPath).toBe(COLD_REPO);
    expect(deep!.worktreePath).toBe(COLD_WORKTREE);
    client.close();
  });
});
