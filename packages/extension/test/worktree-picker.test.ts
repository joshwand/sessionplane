// The new-session location pick: which rows a repo with worktrees offers, and
// what the pick resolves to for sessions.create.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { window } from '../test/vscode-stub.js';

import {
  WORKTREE_PREF_KEY,
  type LocationItem,
  type PickableWorktree,
  type PreferenceStore,
  type WorktreePrefs,
  pickSessionLocation,
  repoPathForWorktreeList,
  worktreeChoiceItems,
} from '../src/worktree-picker.js';

const DEFAULT_QUICK_PICK = window.showQuickPick;

/** A globalState stand-in over a plain object. */
function prefStore(initial: WorktreePrefs = {}): PreferenceStore & { stored: WorktreePrefs } {
  const state: { stored: WorktreePrefs } = { stored: initial };
  return {
    get stored() {
      return state.stored;
    },
    get<T>(key: string, defaultValue: T): T {
      return key === WORKTREE_PREF_KEY ? (state.stored as unknown as T) : defaultValue;
    },
    update(key: string, value: unknown): Thenable<void> {
      if (key === WORKTREE_PREF_KEY) state.stored = value as WorktreePrefs;
      return Promise.resolve();
    },
  };
}

function worktree(overrides: Partial<PickableWorktree> = {}): PickableWorktree {
  return {
    name: 'abc123',
    path: '/repos/alpha/.claude/worktrees/abc123',
    branch: 'worktree-abc123',
    head: '0123456789abcdef',
    dirty: false,
    prunable: false,
    sessionIds: [],
    ...overrides,
  };
}

/** Point showQuickPick at a chooser, recording every set of items it is offered. */
function driveQuickPick(
  choose: (items: LocationItem[]) => LocationItem | undefined,
): { offered: LocationItem[][] } {
  const offered: LocationItem[][] = [];
  window.showQuickPick = (items: unknown): Promise<unknown> => {
    const list = items as LocationItem[];
    offered.push(list);
    return Promise.resolve(choose(list));
  };
  return { offered };
}

/** A directory that looks like a checkout root, so the picker treats it as a repo. */
function gitDir(root: string, path: string, asWorktree = false): string {
  const full = join(root, path);
  mkdirSync(full, { recursive: true });
  if (asWorktree) writeFileSync(join(full, '.git'), 'gitdir: /elsewhere\n');
  else mkdirSync(join(full, '.git'), { recursive: true });
  return full;
}

describe('repoPathForWorktreeList', () => {
  it('reads the repo root out of a managed worktree path', () => {
    expect(repoPathForWorktreeList('/repos/alpha/.claude/worktrees/abc123')).toBe('/repos/alpha');
  });

  it('reads it out of a directory deeper inside the worktree', () => {
    expect(repoPathForWorktreeList('/repos/alpha/.claude/worktrees/abc123/packages/x')).toBe(
      '/repos/alpha',
    );
  });

  it('leaves an ordinary checkout path alone', () => {
    expect(repoPathForWorktreeList('/repos/alpha')).toBe('/repos/alpha');
  });
});

describe('worktreeChoiceItems', () => {
  const repoPath = '/repos/alpha';

  it('offers only main checkout, new worktree and the preferences when there are none', () => {
    const items = worktreeChoiceItems({ cwd: repoPath, repoPath, worktrees: [] });
    expect(items.filter((i) => i.location !== undefined).map((i) => i.label)).toEqual([
      '$(repo) Main checkout',
      '$(git-branch) New worktree',
      '$(pin) Always for this project',
      '$(pinned) Never for this project',
    ]);
    expect(items.some((i) => i.label === 'Existing worktrees')).toBe(false);
  });

  it('offers an existing worktree, and picking it runs there without cutting a new one', () => {
    const items = worktreeChoiceItems({
      cwd: repoPath,
      repoPath,
      worktrees: [worktree()],
    });
    const row = items.find((i) => i.label === '$(git-branch) worktree-abc123');
    expect(row?.location).toEqual({
      cwd: '/repos/alpha/.claude/worktrees/abc123',
      worktree: false,
    });
    expect(items.some((i) => i.label === 'Existing worktrees')).toBe(true);
  });

  it('notes dirt and session count on the detail line', () => {
    const items = worktreeChoiceItems({
      cwd: repoPath,
      repoPath,
      worktrees: [worktree({ dirty: true, sessionIds: ['s1', 's2'] })],
    });
    const row = items.find((i) => i.label === '$(git-branch) worktree-abc123');
    expect(row?.detail).toBe(
      '/repos/alpha/.claude/worktrees/abc123 · uncommitted changes · 2 sessions',
    );
  });

  it('drops a worktree whose directory is gone', () => {
    const items = worktreeChoiceItems({
      cwd: repoPath,
      repoPath,
      worktrees: [worktree({ prunable: true })],
    });
    expect(items.some((i) => i.label.includes('worktree-abc123'))).toBe(false);
  });

  it('names a detached worktree by directory and short head', () => {
    const items = worktreeChoiceItems({
      cwd: repoPath,
      repoPath,
      worktrees: [worktree({ branch: '' })],
    });
    const row = items.find((i) => i.label === '$(git-branch) abc123');
    expect(row?.description).toBe('detached at 01234567');
  });

  it('leads with the worktree the user picked as the project folder', () => {
    const other = worktree({ name: 'zzz999', path: '/repos/alpha/.claude/worktrees/zzz999' });
    const items = worktreeChoiceItems({
      cwd: '/repos/alpha/.claude/worktrees/abc123',
      repoPath,
      worktrees: [other, worktree()],
    });
    const existing = items.filter((i) => i.detail !== undefined);
    expect(existing[0]?.detail).toContain('abc123');
    expect(existing[0]?.detail).toContain('current folder');
  });

  it('points main checkout at the repo root even when a worktree was picked', () => {
    const items = worktreeChoiceItems({
      cwd: '/repos/alpha/.claude/worktrees/abc123',
      repoPath,
      worktrees: [],
    });
    expect(items[0]?.location).toEqual({ cwd: repoPath, worktree: false });
  });
});

describe('pickSessionLocation', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sessionplane-picker-'));
  });

  afterEach(() => {
    window.showQuickPick = DEFAULT_QUICK_PICK;
  });

  it('does not prompt for a folder that is not a checkout root', async () => {
    const plain = join(root, 'plain');
    mkdirSync(plain, { recursive: true });
    driveQuickPick(() => {
      throw new Error('should not have prompted');
    });
    await expect(
      pickSessionLocation({
        cwd: plain,
        prefs: prefStore(),
        listWorktrees: () => Promise.reject(new Error('should not have been asked')),
      }),
    ).resolves.toEqual({ cwd: plain, worktree: false });
  });

  it('lists the repo behind a worktree, not the worktree itself', async () => {
    const repo = gitDir(root, 'alpha');
    const inner = gitDir(root, join('alpha', '.claude', 'worktrees', 'abc123'), true);
    const asked: string[] = [];
    driveQuickPick((items) => items.find((i) => i.detail?.startsWith(inner) === true));
    const location = await pickSessionLocation({
      cwd: inner,
      prefs: prefStore(),
      listWorktrees: (repoPath) => {
        asked.push(repoPath);
        return Promise.resolve([worktree({ path: inner })]);
      },
    });
    expect(asked).toEqual([repo]);
    expect(location).toEqual({ cwd: inner, worktree: false });
  });

  it('still offers main checkout and a new worktree when the daemon cannot list', async () => {
    const repo = gitDir(root, 'alpha');
    const { offered } = driveQuickPick((items) => items[0]);
    const location = await pickSessionLocation({
      cwd: repo,
      prefs: prefStore(),
      listWorktrees: () => Promise.reject(new Error('daemon down')),
    });
    expect(location).toEqual({ cwd: repo, worktree: false });
    expect(offered[0]?.filter((i) => i.location !== undefined)).toHaveLength(4);
  });

  it('keeps the picker open when focus moves elsewhere', async () => {
    const repo = gitDir(root, 'alpha');
    let options: { ignoreFocusOut?: boolean } | undefined;
    window.showQuickPick = ((_items: unknown, opts: { ignoreFocusOut?: boolean }) => {
      options = opts;
      return Promise.resolve(undefined);
    }) as typeof window.showQuickPick;
    await pickSessionLocation({ cwd: repo, prefs: prefStore(), listWorktrees: () => Promise.resolve([]) });
    expect(options?.ignoreFocusOut).toBe(true);
  });

  it('returns null when the pick is dismissed', async () => {
    const repo = gitDir(root, 'alpha');
    driveQuickPick(() => undefined);
    await expect(
      pickSessionLocation({
        cwd: repo,
        prefs: prefStore(),
        listWorktrees: () => Promise.resolve([]),
      }),
    ).resolves.toBeNull();
  });

  it('remembers a preference and answers from it next time', async () => {
    const repo = gitDir(root, 'alpha');
    const prefs = prefStore();
    driveQuickPick((items) => items.find((i) => i.remember === 'always'));
    const first = await pickSessionLocation({
      cwd: repo,
      prefs,
      listWorktrees: () => Promise.resolve([]),
    });
    expect(first).toEqual({ cwd: repo, worktree: true });
    expect(prefs.stored[repo]).toBe('always');

    driveQuickPick(() => {
      throw new Error('a stored preference should not prompt');
    });
    await expect(
      pickSessionLocation({ cwd: repo, prefs, listWorktrees: () => Promise.resolve([]) }),
    ).resolves.toEqual({ cwd: repo, worktree: true });
  });

  it('prompts anyway when the folder in hand is a worktree', async () => {
    gitDir(root, 'alpha');
    const inner = gitDir(root, join('alpha', '.claude', 'worktrees', 'abc123'), true);
    const repo = join(root, 'alpha');
    const { offered } = driveQuickPick((items) => items[0]);
    const location = await pickSessionLocation({
      cwd: inner,
      prefs: prefStore({ [repo]: 'never' }),
      listWorktrees: () => Promise.resolve([worktree({ path: inner })]),
    });
    expect(offered).toHaveLength(1);
    expect(location).toEqual({ cwd: repo, worktree: false });
  });
});
