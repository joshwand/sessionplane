// Recognising the checkout a session's cwd sits in. SessionPlane's own worktrees
// live at <repo>/.claude/worktrees/<name> and are settled by the path alone,
// but a worktree made outside SessionPlane — `git worktree add` in a terminal, put
// wherever the user wanted it — has nothing in its path to recognise. What it
// does have is a `.git` file naming the repo's git directory, which is what
// this reads. Without it such a session registers under its own cwd and the
// sidebar lists it as a project beside the repo it is a checkout of.

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WORKTREE_CACHE_TTL_MS, clearWorktreeCache, locateWorktree } from '../src/worktree.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-wt-detect-'));

/** The repository the worktrees below are checkouts of. */
const REPO = join(fixtureRoot, 'repo');
/** A worktree git made for that repo, nowhere near it on disk. */
const EXTERNAL = join(fixtureRoot, 'elsewhere', 'feature-x');
/** A second one, linked with the relative gitdir git writes for near neighbours. */
const RELATIVE = join(fixtureRoot, 'relative-wt');
/** A submodule: a `.git` file too, and not a checkout of the parent. */
const SUBMODULE = join(REPO, 'vendor', 'lib');
/**
 * A submodule checked out inside a linked worktree. git scopes its git
 * directory to the worktree that holds it — verified against git 2.51.0, which
 * writes `<repo>/.git/worktrees/<name>/modules/<sub>` — so the path carries
 * the worktree marker while naming a repository that is not the parent.
 */
const SUBMODULE_IN_WORKTREE = join(EXTERNAL, 'vendor', 'nested');
/** A repository of its own that happens to sit inside a worktree. */
const NESTED_REPO = join(EXTERNAL, 'fixtures', 'inner');

function writeGitLink(checkout: string, gitDir: string): void {
  mkdirSync(checkout, { recursive: true });
  writeFileSync(join(checkout, '.git'), `gitdir: ${gitDir}\n`);
}

beforeAll(() => {
  mkdirSync(join(REPO, '.git', 'worktrees', 'feature-x'), { recursive: true });
  mkdirSync(join(REPO, '.git', 'worktrees', 'relative-wt'), { recursive: true });
  mkdirSync(join(REPO, '.git', 'modules', 'vendor', 'lib'), { recursive: true });
  mkdirSync(join(EXTERNAL, 'packages', 'daemon', 'src'), { recursive: true });

  writeGitLink(EXTERNAL, join(REPO, '.git', 'worktrees', 'feature-x'));
  // git writes the gitdir relative when the checkout is close enough for that
  // to be shorter, and it only means anything read against the checkout.
  writeGitLink(RELATIVE, join('..', 'repo', '.git', 'worktrees', 'relative-wt'));
  writeGitLink(SUBMODULE, join(REPO, '.git', 'modules', 'vendor', 'lib'));
  mkdirSync(join(REPO, '.git', 'worktrees', 'feature-x', 'modules', 'vendor', 'nested'), {
    recursive: true,
  });
  writeGitLink(
    SUBMODULE_IN_WORKTREE,
    join(REPO, '.git', 'worktrees', 'feature-x', 'modules', 'vendor', 'nested'),
  );
  mkdirSync(join(NESTED_REPO, '.git'), { recursive: true });
});

beforeEach(() => {
  // The lookup is cached per cwd for the daemon's life, so each case has to
  // start from an unread cache rather than from another case's answer.
  clearWorktreeCache();
});

afterAll(() => {
  rmSync(fixtureRoot, { recursive: true, force: true });
});

describe('locateWorktree', () => {
  it('reads the repo out of a worktree git made outside SessionPlane', () => {
    expect(locateWorktree(EXTERNAL)).toEqual({ worktreePath: EXTERNAL, repoRootPath: REPO });
  });

  it('finds the checkout root from a cwd deep inside the worktree', () => {
    expect(locateWorktree(join(EXTERNAL, 'packages', 'daemon', 'src'))).toEqual({
      worktreePath: EXTERNAL,
      repoRootPath: REPO,
    });
  });

  it('resolves a relative gitdir against the checkout that names it', () => {
    expect(locateWorktree(RELATIVE)).toEqual({ worktreePath: RELATIVE, repoRootPath: REPO });
  });

  it('leaves a submodule alone: its git dir is under modules, not worktrees', () => {
    expect(locateWorktree(SUBMODULE)).toBeUndefined();
  });

  // The marker alone is not enough to tell these apart: a submodule inside a
  // worktree nests under the worktree's own git directory, so its path carries
  // the marker while naming a different repository. Grouping it with the
  // parent repo would file a session under a repo it is not a checkout of.
  it('leaves a submodule inside a worktree alone, marker in its path or not', () => {
    expect(locateWorktree(SUBMODULE_IN_WORKTREE)).toBeUndefined();
  });

  it('says nothing about a main checkout, whose .git is a directory', () => {
    expect(locateWorktree(REPO)).toBeUndefined();
    expect(locateWorktree(join(REPO, 'src'))).toBeUndefined();
  });

  it('stops at a repository nested inside a worktree, which is its own repo', () => {
    expect(locateWorktree(NESTED_REPO)).toBeUndefined();
  });

  it('says nothing about a directory in no repository at all', () => {
    expect(locateWorktree(join(fixtureRoot, 'loose'))).toBeUndefined();
  });

  // The path convention answers for SessionPlane's own worktrees with no
  // filesystem call, which is also what lets it answer for one whose
  // directory has since been removed.
  it('recognises a managed worktree by its path, with nothing on disk', () => {
    const managed = join('/nowhere', 'proj', '.claude', 'worktrees', 'ab12', 'packages');
    expect(locateWorktree(managed)).toEqual({
      worktreePath: join('/nowhere', 'proj', '.claude', 'worktrees', 'ab12'),
      repoRootPath: join('/nowhere', 'proj'),
    });
  });

  it('answers an empty cwd — a transcript that recorded none — with nothing', () => {
    expect(locateWorktree('')).toBeUndefined();
  });

  it('remembers an answer, so a list pass over many sessions reads disk once', () => {
    const first = locateWorktree(EXTERNAL);
    rmSync(join(EXTERNAL, '.git'));
    expect(locateWorktree(EXTERNAL)).toEqual(first);
    // Restore for whatever runs after this, and prove the cache was the only
    // reason the answer survived.
    clearWorktreeCache();
    expect(locateWorktree(EXTERNAL)).toBeUndefined();
    writeGitLink(EXTERNAL, join(REPO, '.git', 'worktrees', 'feature-x'));
  });

  // A scratch path people reuse — removed and re-added against another repo —
  // is the case a permanent answer gets wrong, and a daemon runs for days.
  it('reads the directory again once its answer has stood long enough', () => {
    const reused = join(fixtureRoot, 'scratch');
    writeGitLink(reused, join(REPO, '.git', 'worktrees', 'feature-x'));
    const clock = Date.now();
    expect(locateWorktree(reused, clock)).toEqual({
      worktreePath: reused,
      repoRootPath: REPO,
    });
    // The same path, now a checkout of somewhere else entirely.
    const otherRepo = join(fixtureRoot, 'other-repo');
    mkdirSync(join(otherRepo, '.git', 'worktrees', 'scratch'), { recursive: true });
    writeGitLink(reused, join(otherRepo, '.git', 'worktrees', 'scratch'));
    expect(locateWorktree(reused, clock + WORKTREE_CACHE_TTL_MS - 1)).toEqual({
      worktreePath: reused,
      repoRootPath: REPO,
    });
    expect(locateWorktree(reused, clock + WORKTREE_CACHE_TTL_MS)).toEqual({
      worktreePath: reused,
      repoRootPath: otherRepo,
    });
  });

  it('ignores a .git file that names nothing', () => {
    const broken = join(fixtureRoot, 'broken');
    mkdirSync(broken, { recursive: true });
    writeFileSync(join(broken, '.git'), 'not a gitdir line\n');
    expect(locateWorktree(broken)).toBeUndefined();
  });
});

/** A worktree reached through a symlinked parent, as /tmp is on macOS. */
describe('locateWorktree on a symlinked path', () => {
  it('keeps the cwd it was given as the worktree root', () => {
    const linked = join(fixtureRoot, 'linked');
    try {
      symlinkSync(join(fixtureRoot, 'elsewhere'), linked, 'dir');
    } catch {
      return; // no symlink privilege here; the case is not what is under test
    }
    clearWorktreeCache();
    expect(locateWorktree(join(linked, 'feature-x'))).toEqual({
      worktreePath: join(linked, 'feature-x'),
      repoRootPath: REPO,
    });
  });
});
