// files.search over the full RPC path.
//
// The point under test is B48: the picker's paths come from the session's own
// working directory. Every session here has a different cwd, and none of them
// is the directory the daemon or the test process runs in, so an answer can
// only be right by having read the session's cwd.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { RpcErrorCodes } from '@sessionplane/protocol';
import { mangleProjectPath } from '@sessionplane/transcript';

import { DaemonServer } from '../src/server.js';

const fixtureRoot = realpathSync(mkdtempSync(join(tmpdir(), 'sessionplane-file-search-rpc-')));
const CLAUDE_DIR = join(fixtureRoot, '.claude');

/** The repo a client would have open — deliberately not any session's cwd. */
const MAIN_REPO = join(fixtureRoot, 'main-repo');
/** A second repo the client never opened. */
const OTHER_REPO = join(fixtureRoot, 'other-repo');
/** A managed worktree of the main repo, recognized by its path. */
const WORKTREE = join(MAIN_REPO, '.claude', 'worktrees', 'wt-feature');
/** A second worktree, with a session started in a subdirectory rather than at its root. */
const NESTED_WORKTREE = join(MAIN_REPO, '.claude', 'worktrees', 'wt-nested');
const WORKTREE_SUBDIR = join(NESTED_WORKTREE, 'packages', 'inner');

const MAIN_SESSION = 'aaaaaaaa-1111-2222-3333-444444444444';
const OTHER_SESSION = 'bbbbbbbb-1111-2222-3333-444444444444';
const WORKTREE_SESSION = 'cccccccc-1111-2222-3333-444444444444';
const SUBDIR_SESSION = 'eeeeeeee-1111-2222-3333-444444444444';
const MISSING_SESSION = 'dddddddd-1111-2222-3333-444444444444';

interface SearchResult {
  files: { path: string; relative: string; name: string }[];
  truncated: boolean;
  limit: number;
}

function writeFile(root: string, relative: string): void {
  const path = join(root, relative);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, relative);
}

/** One-line transcript so the session service discovers a cold session at `cwd`. */
function writeTranscript(sessionId: string, cwd: string): void {
  const dir = join(CLAUDE_DIR, 'projects', mangleProjectPath(cwd));
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${sessionId}.jsonl`),
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      parentUuid: null,
      sessionId,
      cwd,
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: 'hello' },
    }) + '\n',
  );
}

let server: DaemonServer;
let port: number;
let token: string;

beforeAll(async () => {
  mkdirSync(CLAUDE_DIR, { recursive: true });

  writeFile(MAIN_REPO, 'src/main-only.ts');
  writeFile(MAIN_REPO, 'src/shared.ts');
  writeFile(MAIN_REPO, 'node_modules/dep/shared.ts');

  writeFile(OTHER_REPO, 'lib/other-only.ts');
  writeFile(OTHER_REPO, 'lib/shared.ts');

  writeFile(WORKTREE, 'src/worktree-only.ts');
  writeFile(WORKTREE, 'src/shared.ts');

  writeFile(NESTED_WORKTREE, 'src/worktree-only.ts');
  writeFile(WORKTREE_SUBDIR, 'inner-only.ts');
  writeFile(WORKTREE_SUBDIR, 'shared.ts');

  writeTranscript(MAIN_SESSION, MAIN_REPO);
  writeTranscript(OTHER_SESSION, OTHER_REPO);
  writeTranscript(WORKTREE_SESSION, WORKTREE);
  writeTranscript(SUBDIR_SESSION, WORKTREE_SUBDIR);

  server = new DaemonServer({
    claudeDir: CLAUDE_DIR,
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    stateDir: join(fixtureRoot, '.sessionplane'),
  });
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

async function search(sessionId: string, query: string, limit?: number): Promise<SearchResult> {
  const client = await connect();
  try {
    return await client.call<SearchResult>('files.search', {
      sessionId,
      query,
      ...(limit === undefined ? {} : { limit }),
    });
  } finally {
    client.close();
  }
}

describe('files.search resolves against the session cwd', () => {
  it('offers files from the session cwd, not from any other session', async () => {
    const other = await search(OTHER_SESSION, 'only');
    expect(other.files.map((f) => f.relative)).toEqual(['lib/other-only.ts']);
    expect(other.files[0]?.path).toBe(join(OTHER_REPO, 'lib/other-only.ts'));
  });

  it('answers the same query differently for two sessions in different repos', async () => {
    const main = await search(MAIN_SESSION, 'shared');
    const other = await search(OTHER_SESSION, 'shared');
    expect(main.files.map((f) => f.path)).toEqual([join(MAIN_REPO, 'src/shared.ts')]);
    expect(other.files.map((f) => f.path)).toEqual([join(OTHER_REPO, 'lib/shared.ts')]);
  });

  it('searches a worktree session inside its worktree, not the parent repo', async () => {
    const worktree = await search(WORKTREE_SESSION, 'only');
    expect(worktree.files.map((f) => f.relative)).toEqual(['src/worktree-only.ts']);
    expect(worktree.files[0]?.path).toBe(join(WORKTREE, 'src/worktree-only.ts'));
    // The parent repo's own file is not reachable from the worktree session.
    expect(worktree.files.some((f) => f.path.includes('main-only'))).toBe(false);
  });

  it('makes the inserted mention relative to that cwd, not to any repo above it', async () => {
    const worktree = await search(WORKTREE_SESSION, 'shared');
    // Relative to the worktree the agent runs in. Against the parent repo this
    // path would have to read .claude/worktrees/wt-feature/src/shared.ts.
    expect(worktree.files.map((f) => f.relative)).toEqual(['src/shared.ts']);
  });

  it('searches the subdirectory a session was started in, not the worktree root', async () => {
    // Session.worktreePath truncates to the worktree root, so answering from
    // it would search one level up and mention paths this session cannot
    // resolve. The cwd on the transcript is the directory that counts.
    const inner = await search(SUBDIR_SESSION, 'shared');
    expect(inner.files.map((f) => f.relative)).toEqual(['shared.ts']);
    expect(inner.files[0]?.path).toBe(join(WORKTREE_SUBDIR, 'shared.ts'));
    const fromRoot = await search(SUBDIR_SESSION, 'worktree-only');
    expect(fromRoot.files).toEqual([]);
  });

  it('skips node_modules under the session cwd', async () => {
    const main = await search(MAIN_SESSION, 'shared');
    expect(main.files.some((f) => f.relative.startsWith('node_modules/'))).toBe(false);
  });

  it('does not offer another worktree\'s files to a session in the main checkout', async () => {
    const main = await search(MAIN_SESSION, 'only');
    expect(main.files.map((f) => f.relative)).toEqual(['src/main-only.ts']);
  });

  it('honors a caller-supplied limit and says the answer is partial', async () => {
    const main = await search(MAIN_SESSION, '', 1);
    expect(main.files).toHaveLength(1);
    expect(main.limit).toBe(1);
    expect(main.truncated).toBe(true);
  });

  it('refuses a limit that is not a positive integer', async () => {
    await expect(search(MAIN_SESSION, 'shared', 0)).rejects.toThrow(
      String(RpcErrorCodes.InvalidParams),
    );
  });

  it('reports a session it does not know as SessionNotFound', async () => {
    await expect(search(MISSING_SESSION, 'shared')).rejects.toThrow(
      String(RpcErrorCodes.SessionNotFound),
    );
  });
});
