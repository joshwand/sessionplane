// Files under a session's working directory, for the composer's @-mention
// picker.
//
// This lives in the daemon rather than in the VS Code client because the cwd
// a session runs in is not the folder the client has open: a worktree session,
// a session in another repo, and later a session on a remote host all have a
// workdir only the daemon can read. Answering here also means one ranking, so
// two clients cannot disagree about which file a query means.

import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { FILE_SEARCH_LIMIT, type FileSuggestion } from '@sessionplane/protocol';

export { FILE_SEARCH_LIMIT };

/**
 * How many files one walk lists before it stops. A walk that reaches this has
 * seen enough of the tree to rank a query against; the answer says
 * `truncated` so the picker can tell the user typing more will narrow it.
 */
export const FILE_SCAN_LIMIT = 20_000;

/**
 * Directories never walked into. These are the tool-owned trees that dwarf a
 * repo's own files and that nobody mentions in a prompt; skipping them is what
 * makes a full walk affordable per keystroke.
 *
 * This is not a .gitignore reader: an ignored build directory that is not
 * named here still shows up. Honoring .gitignore properly is its own piece of
 * work. Neither are VS Code's own files.exclude/search.exclude settings read
 * — they belong to a client's window, and the directory being walked need not
 * be in any window at all.
 */
export const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  '.venv',
  '__pycache__',
  '.mypy_cache',
  '.pytest_cache',
  '.gradle',
  '.next',
  '.turbo',
  '.cache',
]);

/**
 * Where SessionPlane puts the worktrees it manages, relative to a repo root. Each
 * one is a full second checkout of the repo, so walking into it from the main
 * checkout would offer every file twice and mention paths belonging to another
 * session's cwd.
 */
export const MANAGED_WORKTREES_RELATIVE = '.claude/worktrees';

/** True for the managed-worktrees directory of the walked root or of any repo inside it. */
function isManagedWorktreesDir(relative: string): boolean {
  return (
    relative === MANAGED_WORKTREES_RELATIVE || relative.endsWith(`/${MANAGED_WORKTREES_RELATIVE}`)
  );
}

/** How long a listing of one cwd is reused before the tree is walked again. */
export const FILE_LIST_CACHE_TTL_MS = 5_000;

/**
 * How many directories keep a cached listing. One listing can hold
 * FILE_SCAN_LIMIT paths, so an unbounded map would grow with every session cwd
 * a long-lived daemon is ever asked about. The oldest entry goes first;
 * dropping one only costs the next query for that directory a fresh walk.
 */
export const FILE_LIST_CACHE_MAX_ROOTS = 32;

export interface FileListing {
  /** Paths relative to the walked root, with forward slashes. */
  relatives: string[];
  /** True when the walk stopped at FILE_SCAN_LIMIT rather than finishing. */
  truncated: boolean;
}

export interface FileSearchResult {
  files: FileSuggestion[];
  /** True when matches were dropped: over the limit, or the walk was cut short. */
  truncated: boolean;
  /** The cap that produced `files`, so a picker can say "first N". */
  limit: number;
}

/** The last path segment of a relative or absolute path. */
function basenameOf(path: string): string {
  const cut = path.lastIndexOf('/');
  return cut === -1 ? path : path.slice(cut + 1);
}

/**
 * The query as the picker means it: no leading @, forward slashes, trimmed.
 * Case is left alone here; matching lowercases both sides.
 */
export function normalizeFileQuery(query: string): string {
  return query.trim().replace(/^@+/, '').replace(/\\/g, '/');
}

/**
 * How well a path answers a query. Lower sorts first; undefined means the
 * candidate does not match at all. The query is expected already normalized
 * and lowercased.
 */
function score(relative: string, query: string): number | undefined {
  if (query.length === 0) return 3;
  const haystack = relative.toLowerCase();
  const name = basenameOf(haystack);
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  if (name.includes(query)) return 2;
  // A query with a directory part is matched against the whole relative path,
  // so "src/chat" finds packages/extension/src/chat-panel.ts.
  if (haystack.includes(query)) return 3;
  return undefined;
}

/**
 * Rank and cap a listing against a query.
 *
 * Ties break on the shorter path first — a file nearer the root is more often
 * the one meant — then alphabetically, so the same query always produces the
 * same list.
 */
export function rankFileMatches(
  root: string,
  listing: FileListing,
  query: string,
  options: { limit?: number } = {},
): FileSearchResult {
  const limit = options.limit ?? FILE_SEARCH_LIMIT;
  const normalized = normalizeFileQuery(query).toLowerCase();
  const scored: { relative: string; score: number }[] = [];
  for (const relative of listing.relatives) {
    const value = score(relative, normalized);
    if (value !== undefined) scored.push({ relative, score: value });
  }
  scored.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    const lengthDelta = a.relative.length - b.relative.length;
    if (lengthDelta !== 0) return lengthDelta;
    return a.relative.localeCompare(b.relative);
  });
  const kept = scored.slice(0, limit);
  return {
    files: kept.map(({ relative }) => ({
      path: join(root, relative),
      relative,
      name: basenameOf(relative),
    })),
    truncated: listing.truncated || scored.length > limit,
    limit,
  };
}

/**
 * Every file under `root`, breadth-first, as paths relative to it.
 *
 * Breadth-first so a walk cut short at the scan limit still holds the files
 * nearest the root, which are the ones a query most often means. Only real
 * files are listed: a dirent that is a symlink is neither descended nor
 * offered, which is what keeps a link loop from hanging the walk.
 *
 * A directory that cannot be read is skipped rather than failing the walk —
 * one unreadable subtree should not empty the picker. Tool-owned trees and
 * the managed-worktrees directory are not entered at all.
 */
export async function listFiles(root: string, scanLimit = FILE_SCAN_LIMIT): Promise<FileListing> {
  const relatives: string[] = [];
  let queue: string[] = [''];
  while (queue.length > 0) {
    const next: string[] = [];
    for (const dir of queue) {
      let entries;
      try {
        entries = await readdir(dir.length === 0 ? root : join(root, dir), {
          withFileTypes: true,
        });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const relative = dir.length === 0 ? entry.name : `${dir}/${entry.name}`;
        if (entry.isDirectory()) {
          if (!SKIPPED_DIRECTORIES.has(entry.name) && !isManagedWorktreesDir(relative)) {
            next.push(relative);
          }
          continue;
        }
        if (!entry.isFile()) continue;
        relatives.push(relative);
        if (relatives.length >= scanLimit) return { relatives, truncated: true };
      }
    }
    queue = next;
  }
  return { relatives, truncated: false };
}

/**
 * Listings kept briefly per directory, since the picker asks again on every
 * keystroke and a repo does not change between two of them. Entries are held
 * for FILE_LIST_CACHE_TTL_MS and re-walked after that, so a file created
 * mid-typing shows up within a few seconds rather than never.
 */
export class FileIndex {
  private readonly cached = new Map<string, { at: number; listing: FileListing }>();
  /**
   * Walks already under way, keyed by root. The picker asks again on every
   * keystroke, and a walk of a large tree outlives the gap between two of
   * them; without this, each keystroke would start its own full walk of the
   * same directory.
   */
  private readonly walking = new Map<string, Promise<FileListing>>();

  constructor(
    private readonly ttlMs = FILE_LIST_CACHE_TTL_MS,
    private readonly now: () => number = Date.now,
    private readonly maxRoots = FILE_LIST_CACHE_MAX_ROOTS,
  ) {}

  async listing(root: string): Promise<FileListing> {
    const hit = this.cached.get(root);
    if (hit !== undefined && this.now() - hit.at < this.ttlMs) return hit.listing;
    const inFlight = this.walking.get(root);
    if (inFlight !== undefined) return inFlight;
    const walk = listFiles(root)
      .then((listing) => {
        this.remember(root, listing);
        return listing;
      })
      .finally(() => this.walking.delete(root));
    this.walking.set(root, walk);
    return walk;
  }

  /** Match a query against `root`, walking it or reusing a recent listing. */
  async search(
    root: string,
    query: string,
    options: { limit?: number } = {},
  ): Promise<FileSearchResult> {
    return rankFileMatches(root, await this.listing(root), query, options);
  }

  /** Drop a cached listing, so the next search walks the tree again. */
  invalidate(root?: string): void {
    if (root === undefined) this.cached.clear();
    else this.cached.delete(root);
  }

  /** Store a listing, evicting the oldest entry once the map is full. */
  private remember(root: string, listing: FileListing): void {
    // Re-inserting moves a root to the end of the map's insertion order, so
    // the first key is always the least recently walked one.
    this.cached.delete(root);
    this.cached.set(root, { at: this.now(), listing });
    while (this.cached.size > this.maxRoots) {
      const oldest = this.cached.keys().next();
      if (oldest.done === true) break;
      this.cached.delete(oldest.value);
    }
  }
}
