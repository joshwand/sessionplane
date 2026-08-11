// Git worktree creation following the CC convention: worktrees live at
// <repo>/.claude/worktrees/<name> on branch worktree-<name>. Branches from the
// current HEAD (settings.json worktree.baseRef handling is a later item).

import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 30_000;
const WORKTREE_NAME_BYTES = 4;

export interface WorktreeInfo {
  name: string;
  path: string;
  branch: string;
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', cwd, ...args], {
    timeout: GIT_TIMEOUT_MS,
    encoding: 'utf8',
  });
  return stdout.trim();
}

/** The repository root containing cwd, or undefined when cwd is not in a git repo. */
export async function gitRepoRoot(cwd: string): Promise<string | undefined> {
  try {
    return await git(cwd, ['rev-parse', '--show-toplevel']);
  } catch {
    return undefined;
  }
}

export async function createWorktree(cwd: string): Promise<WorktreeInfo> {
  const repoRoot = await gitRepoRoot(cwd);
  if (repoRoot === undefined) {
    throw new Error(`not a git repository: ${cwd}`);
  }
  const name = randomBytes(WORKTREE_NAME_BYTES).toString('hex');
  const branch = `worktree-${name}`;
  const path = join(repoRoot, '.claude', 'worktrees', name);
  await mkdir(join(repoRoot, '.claude', 'worktrees'), { recursive: true });
  await git(repoRoot, ['worktree', 'add', path, '-b', branch]);
  return { name, path, branch };
}
