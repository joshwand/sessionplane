// Git worktree management following the CC convention: worktrees live at
// <repo>/.claude/worktrees/<name> on branch worktree-<name>. Creation branches
// from the current HEAD (settings.json worktree.baseRef handling is a later item).

import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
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

/** The one entry at the top of a checkout that says which repo it belongs to. */
const GIT_ENTRY = '.git';

/**
 * How a linked checkout names its git directory: `.git` is a file holding this
 * line rather than a directory. Both linked worktrees and submodules are
 * written this way, which is why the path it points at is what tells them
 * apart.
 */
const GITDIR_LINE_PREFIX = 'gitdir:';

/**
 * The fragment a linked worktree's git directory carries: git keeps per-
 * worktree state under `<repo>/.git/worktrees/<name>`. A submodule points at
 * `<repo>/.git/modules/<name>` instead and is a repository of its own, not a
 * second checkout of the parent, so it must not group under it.
 *
 * The marker is not enough on its own, because a submodule checked out inside
 * a linked worktree nests under both: git writes it as
 * `<repo>/.git/worktrees/<name>/modules/<sub>`, which carries the worktree
 * marker while naming a different repository. Only a git directory that ends
 * one segment after the marker is the worktree's own.
 */
const GITDIR_WORKTREES_MARKER = `${sep}${GIT_ENTRY}${sep}worktrees${sep}`;

/**
 * Directories the search for a `.git` entry climbs through before giving up.
 * A session's cwd is normally the checkout root or a directory or two inside
 * it; the bound is what stops a path outside any repository from walking to
 * the filesystem root on every lookup.
 */
const GIT_SEARCH_MAX_DEPTH = 24;

/** Distinct cwds whose worktree lookup is remembered. */
const WORKTREE_CACHE_MAX = 500;

/**
 * How long a remembered lookup stands before the directory is read again.
 *
 * The cache exists to keep sessions.list off the filesystem, and that list
 * runs every few seconds — so almost all of the saving is already had within
 * a minute, and holding an answer longer only widens the window in which a
 * wrong one can be served. The answer that goes wrong is a checkout that
 * changed identity under a path: `git worktree remove` followed by a
 * `git worktree add` of the same path against another repo is a thing people
 * do with a scratch directory, and a daemon lives for days.
 */
export const WORKTREE_CACHE_TTL_MS = 60_000;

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

/** Where a session's cwd sits: the checkout it is in, and the repo behind it. */
export interface WorktreeLocation {
  /** Root of the linked checkout, which is the directory holding its `.git`. */
  worktreePath: string;
  /** Root of the repository that checkout belongs to. */
  repoRootPath: string;
}

/** One remembered lookup, with the moment it was read. */
interface CachedLocation {
  /** Null records a cwd that is not in a linked worktree — the common answer. */
  location: WorktreeLocation | null;
  readAt: number;
}

/**
 * Remembered lookups, keyed by cwd, each standing for WORKTREE_CACHE_TTL_MS.
 * What it saves is the repeated filesystem walk inside one sessions.list pass
 * and the passes right behind it; what the expiry buys back is that a
 * directory which changed identity is not misattributed for the daemon's life.
 */
const worktreeCache = new Map<string, CachedLocation>();

function rememberWorktree(
  cwd: string,
  location: WorktreeLocation | null,
  at: number,
): WorktreeLocation | undefined {
  // Delete first so a refreshed entry moves to the end: the eviction below
  // takes the oldest insertion, and an entry re-read on every list pass would
  // otherwise keep the position it was first given.
  worktreeCache.delete(cwd);
  worktreeCache.set(cwd, { location, readAt: at });
  if (worktreeCache.size > WORKTREE_CACHE_MAX) {
    const oldest = worktreeCache.keys().next();
    if (oldest.done !== true) worktreeCache.delete(oldest.value);
  }
  return location ?? undefined;
}

/** Test seam: drop the remembered lookups so a fixture can be rebuilt in place. */
export function clearWorktreeCache(): void {
  worktreeCache.clear();
}

/**
 * The repo the checkout at `path` belongs to, when `path` is a linked worktree
 * of one — read from its `.git`, which git writes as a file naming the git
 * directory rather than as the directory itself.
 *
 * Undefined for a main checkout (`.git` is a directory), for a submodule (the
 * git directory it names is under `modules/`, not `worktrees/`), for a linked
 * worktree whose git directory sits somewhere this cannot read a repo root out
 * of — `--separate-git-dir` puts it outside any `.git` — and for anything
 * unreadable.
 */
function repoRootOfLinkedCheckout(path: string): string | undefined {
  const gitEntry = join(path, GIT_ENTRY);
  let info;
  try {
    info = statSync(gitEntry);
  } catch {
    return undefined;
  }
  if (!info.isFile()) return undefined;
  let contents: string;
  try {
    contents = readFileSync(gitEntry, 'utf8');
  } catch {
    return undefined;
  }
  const line = contents.split('\n')[0]?.trim() ?? '';
  if (!line.startsWith(GITDIR_LINE_PREFIX)) return undefined;
  const named = line.slice(GITDIR_LINE_PREFIX.length).trim();
  if (named === '') return undefined;
  // git writes this path relative to the checkout when the two are close
  // enough on disk for that to be shorter, so it only means anything read
  // against the directory the file is in.
  const gitDir = isAbsolute(named) ? resolve(named) : resolve(path, named);
  const markerIndex = gitDir.indexOf(GITDIR_WORKTREES_MARKER);
  if (markerIndex <= 0) return undefined;
  // Anything below the worktree's own directory belongs to a repository
  // nested inside it — a submodule — rather than to the worktree.
  const belowMarker = gitDir.slice(markerIndex + GITDIR_WORKTREES_MARKER.length);
  if (belowMarker === '' || belowMarker.includes(sep)) return undefined;
  return gitDir.slice(0, markerIndex);
}

/**
 * The worktree a session's cwd is in, or undefined when it is not in one.
 *
 * Two kinds of worktree answer here. One SessionPlane made itself lives at
 * `<repo>/.claude/worktrees/<name>`, and that is settled by the path alone —
 * no filesystem call, and the answer survives the directory being removed
 * afterwards. One made outside SessionPlane — `git worktree add` in a terminal, a
 * sibling directory with no naming convention to it — has nothing in its path
 * to recognise, so it is settled by reading the `.git` its checkout root
 * carries. Without the second kind such a session registers under its own cwd
 * and the sidebar lists it as a project of its own, next to the repo it is a
 * checkout of.
 *
 * Cached per cwd for WORKTREE_CACHE_TTL_MS, because sessions.list runs this
 * over every session on disk. The reads are one stat per directory climbed
 * and one small file read at the end, and only for a cwd whose answer has
 * gone stale. `now` is a test seam; callers take the clock.
 */
export function locateWorktree(cwd: string, now: number = Date.now()): WorktreeLocation | undefined {
  if (cwd === '') return undefined;
  const cached = worktreeCache.get(cwd);
  if (cached !== undefined && now - cached.readAt < WORKTREE_CACHE_TTL_MS) {
    return cached.location ?? undefined;
  }
  // A managed worktree identifies itself by path, with no git calls in this
  // hot path. worktreePath is the worktree root itself, so a cwd deeper inside
  // the worktree truncates to <repo>/.claude/worktrees/<name>.
  const markerIndex = cwd.indexOf(WORKTREES_PATH_MARKER);
  if (markerIndex > 0) {
    const afterMarker = markerIndex + WORKTREES_PATH_MARKER.length;
    const worktreeName = cwd.slice(afterMarker).split(sep)[0] ?? '';
    return rememberWorktree(
      cwd,
      {
        repoRootPath: cwd.slice(0, markerIndex),
        worktreePath: cwd.slice(0, afterMarker) + worktreeName,
      },
      now,
    );
  }
  let current = cwd;
  for (let depth = 0; depth < GIT_SEARCH_MAX_DEPTH; depth += 1) {
    const repoRootPath = repoRootOfLinkedCheckout(current);
    if (repoRootPath !== undefined) {
      return rememberWorktree(cwd, { worktreePath: current, repoRootPath }, now);
    }
    // A `.git` directory is a main checkout, and the climb stops there: a
    // repository inside a worktree is its own repository, not part of the
    // outer one.
    if (existsSync(join(current, GIT_ENTRY))) break;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return rememberWorktree(cwd, null, now);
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
