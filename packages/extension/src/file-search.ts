// Workspace file search behind the composer's @-mention picker.
//
// The extension host is the only side that can see the workspace, so the
// webview asks for matches over the bridge. Everything here is kept free of
// the vscode module so it can be unit tested; chat-panel.ts does the actual
// findFiles call and hands the results in.

/** Most matches returned for one query. The webview is told this number. */
export const FILE_SEARCH_LIMIT = 50;

/**
 * How many paths findFiles is allowed to return before ranking. Larger than
 * the result limit because a glob can only match on the basename, so the best
 * match for a query with a directory in it may be well down the candidate
 * list. Hitting this ceiling makes the answer `truncated`.
 */
export const FILE_SEARCH_CANDIDATE_LIMIT = 2000;

/** Glob metacharacters, which a typed query is not allowed to smuggle in. */
const GLOB_SPECIAL = /[*?[\]{}!()]/;

/** One workspace file offered to the picker. */
export interface FileSuggestion {
  /** Absolute path, for opening the file and for building a mention. */
  path: string;
  /** Path relative to its workspace folder, prefixed with the folder name in a multi-root workspace. */
  relative: string;
  /** Final path segment, so the picker can show the file name apart from its directory. */
  name: string;
}

/** A path findFiles returned, before ranking. */
export interface FileCandidate {
  path: string;
  relative: string;
}

export interface FileSearchResult {
  files: FileSuggestion[];
  /**
   * True when matches were dropped: either more than `limit` matched, or the
   * search itself stopped at the candidate ceiling. A picker showing this
   * should say the list is partial and that typing more narrows it.
   */
  truncated: boolean;
  /** The cap that produced `files`, so the picker can say "first N". */
  limit: number;
}

/** The last path segment of a relative or absolute path. */
function basenameOf(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  const cut = normalized.lastIndexOf('/');
  return cut === -1 ? normalized : normalized.slice(cut + 1);
}

/**
 * The query as the picker means it: no leading @, forward slashes, trimmed.
 * Case is left alone here; matching lowercases both sides.
 */
export function normalizeFileQuery(query: string): string {
  return query.trim().replace(/^@+/, '').replace(/\\/g, '/');
}

/**
 * The include glob to search with.
 *
 * Only the query's last segment can go into the glob, because a glob `*` does
 * not cross a path separator: a query of "src/chat" has to be searched as
 * "chat" and have its directory part applied afterwards. The segment is cut at
 * the first glob metacharacter rather than escaped or stripped, so the glob
 * stays a superset of what the query means — stripping "[" out of "a[1]" would
 * search for a name that no file has.
 */
export function fileSearchGlob(query: string): string {
  const normalized = normalizeFileQuery(query);
  const lastSegment = normalized.slice(normalized.lastIndexOf('/') + 1);
  const special = GLOB_SPECIAL.exec(lastSegment);
  const searchable = special === null ? lastSegment : lastSegment.slice(0, special.index);
  return searchable.length === 0 ? '**/*' : `**/*${searchable}*`;
}

/**
 * The exclude glob to search with, built from the enabled keys of VS Code's
 * own exclude settings.
 *
 * findFiles applies `files.exclude` on its own when handed no exclude, but not
 * `search.exclude`, and there is no stable API that applies .gitignore — that
 * lives behind the proposed findFiles2. Folding the settings together here
 * gets the picker as close to the workbench's own search as the stable API
 * allows. Returns undefined when nothing is enabled, which leaves findFiles on
 * its files.exclude default.
 */
export function excludeGlob(...settings: readonly Record<string, unknown>[]): string | undefined {
  const patterns = new Set<string>();
  for (const setting of settings) {
    for (const [pattern, enabled] of Object.entries(setting)) {
      // A value can be an object with a `when` clause; those are conditional on
      // a sibling file existing, which this cannot evaluate, so they are left
      // to findFiles rather than applied unconditionally.
      if (enabled === true) patterns.add(pattern);
    }
  }
  if (patterns.size === 0) return undefined;
  return `{${[...patterns].join(',')}}`;
}

/**
 * How well a path answers a query. Lower sorts first; undefined means the
 * candidate does not match at all.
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
 * Rank and cap the candidates findFiles returned.
 *
 * Ties break on the shorter path first — a file nearer the workspace root is
 * more often the one meant — then alphabetically, so the same query always
 * produces the same list.
 */
export function rankFileMatches(
  candidates: readonly FileCandidate[],
  query: string,
  options: { limit?: number; candidatesTruncated?: boolean } = {},
): FileSearchResult {
  const limit = options.limit ?? FILE_SEARCH_LIMIT;
  const normalized = normalizeFileQuery(query).toLowerCase();
  const scored: { candidate: FileCandidate; score: number }[] = [];
  for (const candidate of candidates) {
    const value = score(candidate.relative, normalized);
    if (value !== undefined) scored.push({ candidate, score: value });
  }
  scored.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    const lengthDelta = a.candidate.relative.length - b.candidate.relative.length;
    if (lengthDelta !== 0) return lengthDelta;
    return a.candidate.relative.localeCompare(b.candidate.relative);
  });
  const kept = scored.slice(0, limit);
  return {
    files: kept.map(({ candidate }) => ({
      path: candidate.path,
      relative: candidate.relative,
      name: basenameOf(candidate.relative),
    })),
    truncated: (options.candidatesTruncated ?? false) || scored.length > limit,
    limit,
  };
}
