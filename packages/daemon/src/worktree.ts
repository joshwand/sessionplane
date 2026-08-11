// Git worktree management following the CC convention: worktrees live at
// <repo>/.claude/worktrees/<name> on branch worktree-<name>. Creation branches
// from the current HEAD (settings.json worktree.baseRef handling is a later item).

import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 30_000;
const WORKTREE_NAME_BYTES = 4;

/** Managed worktrees live under <repoRoot>/<WORKTREES_SUBDIR>/<name>. */
export const WORKTREES_SUBDIR = join('.claude', 'worktrees');
/** Branches created for managed worktrees are named <WORKTREE_BRANCH_PREFIX><name>. */
export const WORKTREE_BRANCH_PREFIX = 'worktree-';
/**
 * Path fragment identifying a cwd inside a managed worktree; the repo root is
 * everything before it. Pure string marker so cold-session code needs no git.
 */
export const WORKTREES_PATH_MARKER = `${sep}${WORKTREES_SUBDIR}${sep}`;

export interface WorktreeInfo {
  name: string;
  path: string;
  branch: string;
  /** Root of the repository the worktree was created from. */
  repoRoot: string;
}

export interface WorktreeListEntry {
  name: string;
  path: string;
  branch: string;
  head: string;
  dirty: boolean;
  /** The worktree's directory is gone; git flags it prunable. */
  prunable: boolean;
}

/** The worktree (or main checkout) has uncommitted changes. */
export class WorktreeDirtyError extends Error {}
/** Branch deletion (-d) refused because the branch has unmerged commits. */
export class BranchNotMergedError extends Error {
  constructor(readonly branch: string) {
    super(`branch ${branch} has unmerged commits; merge it first or delete it explicitly`);
  }
}
/** The main checkout has uncommitted changes, so a merge would clobber them. */
export class RepoDirtyError extends Error {}
/** A merge hit conflicts and was aborted; `files` lists the conflicted paths. */
export class MergeConflictError extends Error {
  constructor(
    readonly branch: string,
    readonly files: string[],
  ) {
    super(`merge of ${branch} conflicts in: ${files.join(', ')}`);
  }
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
  const branch = `${WORKTREE_BRANCH_PREFIX}${name}`;
  const path = join(repoRoot, WORKTREES_SUBDIR, name);
  await mkdir(join(repoRoot, WORKTREES_SUBDIR), { recursive: true });
  await git(repoRoot, ['worktree', 'add', path, '-b', branch]);
  return { name, path, branch, repoRoot };
}

/** True when `git status --porcelain` reports any change in the checkout at path. */
async function isDirty(path: string): Promise<boolean> {
  const status = await git(path, ['status', '--porcelain']);
  return status.length > 0;
}

/**
 * Managed worktrees of the repo (those under <repoRoot>/.claude/worktrees),
 * parsed from `git worktree list --porcelain`, each with HEAD and dirty state.
 */
export async function listWorktrees(repoRoot: string): Promise<WorktreeListEntry[]> {
  const managedPrefix = join(repoRoot, WORKTREES_SUBDIR) + sep;
  const porcelain = await git(repoRoot, ['worktree', 'list', '--porcelain']);
  const entries: WorktreeListEntry[] = [];
  // Porcelain output is blank-line-separated blocks of "key value" lines.
  for (const block of porcelain.split('\n\n')) {
    let path: string | undefined;
    let head = '';
    let branch = '';
    let prunable = false;
    for (const line of block.split('\n')) {
      if (line.startsWith('worktree ')) path = line.slice('worktree '.length);
      else if (line.startsWith('HEAD ')) head = line.slice('HEAD '.length);
      else if (line.startsWith('branch ')) {
        branch = line.slice('branch '.length).replace(/^refs\/heads\//, '');
      } else if (line === 'prunable' || line.startsWith('prunable ')) {
        // "prunable <reason>": the directory is gone, so git probes would fail.
        prunable = true;
      }
    }
    if (path === undefined || !path.startsWith(managedPrefix)) continue;
    const name = path.slice(managedPrefix.length).split(sep)[0] ?? '';
    entries.push({
      name,
      path,
      branch,
      head,
      // A prunable worktree has no checkout to inspect; report it clean.
      dirty: prunable ? false : await isDirty(path),
      prunable,
    });
  }
  return entries;
}

/**
 * Remove a managed worktree via `git worktree remove`. Throws
 * WorktreeDirtyError when the worktree has uncommitted changes and force is
 * not set. With deleteBranch, also deletes the branch when it follows the
 * worktree-* naming, always via -d: an unmerged branch raises
 * BranchNotMergedError rather than being force-deleted, even under force
 * (force only governs the worktree removal itself). A worktree whose
 * directory is already gone (prunable) skips the dirty and branch probes and
 * is followed by `git worktree prune` to clear stale bookkeeping. Refuses
 * paths outside <repoRoot>/.claude/worktrees.
 */
export async function removeWorktree(
  repoRoot: string,
  worktreePath: string,
  options: { force?: boolean; deleteBranch?: boolean } = {},
): Promise<void> {
  const managedPrefix = join(resolve(repoRoot), WORKTREES_SUBDIR) + sep;
  const target = resolve(worktreePath);
  if (!target.startsWith(managedPrefix)) {
    throw new Error(`refusing to remove worktree outside ${managedPrefix}: ${worktreePath}`);
  }
  // A prunable worktree has no directory, so git probes inside it would fail.
  const directoryExists = existsSync(target);
  if (directoryExists && options.force !== true && (await isDirty(target))) {
    throw new WorktreeDirtyError(`worktree has uncommitted changes: ${target}`);
  }
  // Capture the branch before removal; empty when the worktree is detached.
  // For a missing directory the branch comes from the worktree list instead.
  let branch: string;
  if (directoryExists) {
    branch = await git(target, ['branch', '--show-current']);
  } else {
    const entries = await listWorktrees(repoRoot);
    branch = entries.find((entry) => resolve(entry.path) === target)?.branch ?? '';
  }
  const removeArgs = ['worktree', 'remove'];
  if (options.force === true) removeArgs.push('--force');
  removeArgs.push(target);
  await git(repoRoot, removeArgs);
  if (!directoryExists) {
    // Clear any remaining stale worktree bookkeeping for pruned checkouts.
    await git(repoRoot, ['worktree', 'prune']);
  }
  if (options.deleteBranch === true && branch.startsWith(WORKTREE_BRANCH_PREFIX)) {
    try {
      await git(repoRoot, ['branch', '-d', branch]);
    } catch (error) {
      // -d refuses unmerged branches; confirm that is the cause via ancestry
      // so callers can distinguish it from other git failures.
      const merged = await git(repoRoot, ['merge-base', '--is-ancestor', branch, 'HEAD']).then(
        () => true,
        () => false,
      );
      if (!merged) throw new BranchNotMergedError(branch);
      throw error;
    }
  }
}

/**
 * Merge a worktree branch into the checkout at repoRoot. Throws RepoDirtyError
 * when that checkout has uncommitted changes; on conflict, aborts the merge
 * and throws MergeConflictError listing the conflicted files. Returns the
 * post-merge HEAD commit.
 */
export async function mergeWorktree(repoRoot: string, branch: string): Promise<string> {
  // Only tracked changes block a merge; untracked files (notably the
  // .claude/worktrees dir itself) are ignored, as git merge ignores them too.
  const trackedStatus = await git(repoRoot, ['status', '--porcelain', '--untracked-files=no']);
  if (trackedStatus.length > 0) {
    throw new RepoDirtyError(`main checkout has uncommitted changes: ${repoRoot}`);
  }
  try {
    await git(repoRoot, ['merge', branch]);
  } catch (error) {
    const conflicts = await git(repoRoot, ['diff', '--name-only', '--diff-filter=U']).catch(
      () => '',
    );
    const files = conflicts.length > 0 ? conflicts.split('\n') : [];
    if (files.length > 0) {
      await git(repoRoot, ['merge', '--abort']).catch(() => undefined);
      throw new MergeConflictError(branch, files);
    }
    throw error;
  }
  return git(repoRoot, ['rev-parse', 'HEAD']);
}
