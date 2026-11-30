// Where a new session should run: the repo's main checkout, a fresh worktree,
// or one of the worktrees the repo already has. The last of those is what
// stops a worktree path from having to be typed by hand.

import { existsSync } from 'node:fs';
import { join, sep } from 'node:path';

import * as vscode from 'vscode';

/** globalState key: map of absolute repo root path -> worktree preference. */
export const WORKTREE_PREF_KEY = 'sessionplane.worktreePreferences';

export type WorktreePreference = 'always' | 'never';
export type WorktreePrefs = Record<string, WorktreePreference>;

/**
 * The path segment SessionPlane's managed worktrees sit under. The daemon writes
 * them to <repo>/.claude/worktrees/<name> and lists only worktrees under that
 * prefix, so the same convention read backwards gives the repo root of a
 * managed worktree without asking the daemon or shelling out to git.
 */
export const WORKTREES_PATH_MARKER = `${sep}.claude${sep}worktrees${sep}`;

/** The `.git` entry a checkout root carries: a directory in a main checkout, a file in a worktree. */
const GIT_ENTRY = '.git';

/** One entry of the worktrees.list result, narrowed to what the picker shows. */
export interface PickableWorktree {
  name: string;
  path: string;
  branch: string;
  head: string;
  dirty: boolean;
  prunable: boolean;
  sessionIds: string[];
}

/** Where a new session should run, in the shape sessions.create takes. */
export interface SessionLocation {
  cwd: string;
  /** True asks the daemon to cut a fresh worktree under cwd's repo. */
  worktree: boolean;
}

/** Just enough of vscode.Memento for the preference store; a test passes its own. */
export interface PreferenceStore {
  get<T>(key: string, defaultValue: T): T;
  update(key: string, value: unknown): Thenable<void>;
}

/** A picker row, carrying either a location to use or a preference to remember. */
export interface LocationItem extends vscode.QuickPickItem {
  location?: SessionLocation;
  remember?: WorktreePreference;
}

/** Characters of a commit id shown when a checkout has no branch to name it by. */
export const SHORT_HEAD_LENGTH = 8;

/**
 * The repo root to ask worktrees.list about. A managed worktree's own path
 * names the repo it belongs to, and asking the daemon about the worktree
 * itself would list the worktrees *it* contains — none — rather than its
 * siblings.
 */
export function repoPathForWorktreeList(cwd: string): string {
  const markerIndex = cwd.indexOf(WORKTREES_PATH_MARKER);
  return markerIndex > 0 ? cwd.slice(0, markerIndex) : cwd;
}

/** Sessions already known to be working in a worktree, phrased for a detail line. */
function sessionsNote(count: number): string | undefined {
  if (count === 0) return undefined;
  return count === 1 ? '1 session' : `${count} sessions`;
}

/** The rows offered for a git repo, in the order they are shown. */
export function worktreeChoiceItems(args: {
  /** The folder the user picked, which may itself be a worktree. */
  cwd: string;
  /** Root of the repo behind cwd. */
  repoPath: string;
  worktrees: PickableWorktree[];
}): LocationItem[] {
  const items: LocationItem[] = [
    {
      label: '$(repo) Main checkout',
      description: args.repoPath,
      location: { cwd: args.repoPath, worktree: false },
    },
    {
      label: '$(git-branch) New worktree',
      description: 'isolated checkout under .claude/worktrees',
      location: { cwd: args.repoPath, worktree: true },
    },
  ];
  // A prunable worktree has no directory left to run in.
  const existing = args.worktrees.filter((w) => !w.prunable);
  // The folder the user came from leads, so picking it again is one keystroke.
  existing.sort((a, b) => Number(b.path === args.cwd) - Number(a.path === args.cwd));
  if (existing.length > 0) {
    items.push({ label: 'Existing worktrees', kind: vscode.QuickPickItemKind.Separator });
    for (const worktree of existing) {
      const notes = [
        worktree.path === args.cwd ? 'current folder' : undefined,
        worktree.dirty ? 'uncommitted changes' : undefined,
        sessionsNote(worktree.sessionIds.length),
      ].filter((note): note is string => note !== undefined);
      items.push({
        // A detached-HEAD worktree reports an empty branch; name it by its
        // directory and short head instead.
        label: `$(git-branch) ${worktree.branch === '' ? worktree.name : worktree.branch}`,
        description:
          worktree.branch === ''
            ? `detached at ${worktree.head.slice(0, SHORT_HEAD_LENGTH)}`
            : worktree.name,
        detail: [worktree.path, ...notes].join(' · '),
        location: { cwd: worktree.path, worktree: false },
      });
    }
  }
  items.push(
    { label: 'Remember for this project', kind: vscode.QuickPickItemKind.Separator },
    {
      label: '$(pin) Always for this project',
      description: 'always use a new worktree; remembered for this project',
      location: { cwd: args.repoPath, worktree: true },
      remember: 'always',
    },
    {
      label: '$(pinned) Never for this project',
      description: 'always use the main checkout; remembered for this project',
      location: { cwd: args.repoPath, worktree: false },
      remember: 'never',
    },
  );
  return items;
}

/**
 * Ask where a new session should work. Non-git folders answer themselves. A
 * stored always/never preference answers for the repo's own root without
 * prompting, but not when the user picked a worktree to start in: that choice
 * was made about the project, and the folder in hand is a more specific
 * request than it. Returns null when the pick was dismissed.
 */
export async function pickSessionLocation(args: {
  cwd: string;
  prefs: PreferenceStore;
  /** Managed worktrees of a repo; failures are the caller's to swallow. */
  listWorktrees: (repoPath: string) => Promise<PickableWorktree[]>;
}): Promise<SessionLocation | null> {
  const { cwd } = args;
  if (!existsSync(join(cwd, GIT_ENTRY))) return { cwd, worktree: false };
  const repoPath = repoPathForWorktreeList(cwd);
  const stored = args.prefs.get<WorktreePrefs>(WORKTREE_PREF_KEY, {})[repoPath];
  if (stored !== undefined && cwd === repoPath) {
    return { cwd: repoPath, worktree: stored === 'always' };
  }
  let worktrees: PickableWorktree[] = [];
  try {
    worktrees = await args.listWorktrees(repoPath);
  } catch {
    // The daemon could not list them; main checkout and new worktree still work.
  }
  const choice = await vscode.window.showQuickPick(
    worktreeChoiceItems({ cwd, repoPath, worktrees }),
    { placeHolder: 'Where should this session work?', matchOnDetail: true, ignoreFocusOut: true },
  );
  if (choice?.location === undefined) return null;
  if (choice.remember !== undefined) {
    const prefs = args.prefs.get<WorktreePrefs>(WORKTREE_PREF_KEY, {});
    await args.prefs.update(WORKTREE_PREF_KEY, { ...prefs, [repoPath]: choice.remember });
  }
  return choice.location;
}
