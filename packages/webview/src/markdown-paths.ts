import { onHostMessage, vscodeApi } from './bridge.js';

/** Characters that end a candidate token: whitespace, quotes, brackets. */
const TOKEN_PATTERN = /[^\s"'`<>()[\]{}]+/g;
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;
const LINE_COL_SUFFIX = /:([1-9]\d*)(?::([1-9]\d*))?$/;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
/** Slash-separated segments, or a bare name that ends in an alphabetic extension. */
const PATH_SHAPE = /^(?:[\w.@+~-]*\/)*[\w.@+~-]+$/;
const BARE_FILENAME = /^[\w@+-][\w.@+-]*\.[A-Za-z][\w]*$/;
/** A slash path needs at least one word character so "/" and "../" are skipped. */
const PATH_WITH_NAME = /\w/;
/** A directory may be written with one trailing slash; the candidate sent to the host omits it. */
const TRAILING_SLASH = /\/$/;
/** Text inside these is already a link, a code block, a diagram, or an image placeholder. */
const UNLINKABLE_ANCESTORS = 'a, pre, svg, [data-retry-image]';
const MAX_PATHS_PER_REQUEST = 100;
/** A missing answer is re-requested after this long, since the file may have been created since. */
export const MISSING_RETRY_MS = 10_000;

export interface PathMatch {
  /** Candidate sent to the host (suffix and trailing punctuation removed). */
  path: string;
  line?: number;
  col?: number;
  /** Offset of the matched text (candidate plus any line suffix) within the scanned text. */
  start: number;
  end: number;
}

type CacheEntry = 'pending' | { missingSince: number } | { abs: string };

// One webview panel hosts one session, so a module-level cache is scoped to a single cwd.
const cache = new Map<string, CacheEntry>();
const listeners = new Set<() => void>();
let requestCounter = 0;
let subscribed = false;
const inflight = new Set<string>();

/** Finds path-looking tokens in plain text. */
export function findPathMatches(text: string): PathMatch[] {
  const out: PathMatch[] = [];
  for (const token of text.matchAll(TOKEN_PATTERN)) {
    const trimmed = token[0].replace(TRAILING_PUNCTUATION, '');
    if (trimmed === '' || URL_SCHEME.test(trimmed)) continue;
    const suffix = LINE_COL_SUFFIX.exec(trimmed);
    const written = suffix === null ? trimmed : trimmed.slice(0, suffix.index);
    const isDirectoryForm = suffix === null && TRAILING_SLASH.test(written);
    const path = isDirectoryForm ? written.slice(0, -1) : written;
    if (isDirectoryForm) {
      if (!PATH_SHAPE.test(path) || !PATH_WITH_NAME.test(path)) continue;
    } else if (!PATH_SHAPE.test(path) || !(path.includes('/') ? PATH_WITH_NAME.test(path) : BARE_FILENAME.test(path))) continue;
    const match: PathMatch = { path, start: token.index, end: token.index + trimmed.length };
    if (suffix !== null) {
      match.line = Number(suffix[1]);
      if (suffix[2] !== undefined) match.col = Number(suffix[2]);
    }
    out.push(match);
  }
  return out;
}

export function resolvedPath(path: string): string | undefined {
  const entry = cache.get(path);
  return typeof entry === 'object' && 'abs' in entry ? entry.abs : undefined;
}

export function subscribePathUpdates(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function ensureSubscribed(): void {
  if (subscribed) return;
  subscribed = true;
  onHostMessage((message) => {
    if (message?.type !== 'pathsResolved' || !inflight.delete(message.requestId)) return;
    const asked = requested.get(message.requestId) ?? [];
    requested.delete(message.requestId);
    const resolved = message.unavailable === true ? undefined : (message.resolved ?? {});
    const now = Date.now();
    for (const path of asked) {
      if (resolved === undefined) {
        cache.delete(path);
        continue;
      }
      const abs = Object.hasOwn(resolved, path) ? resolved[path] : undefined;
      cache.set(path, typeof abs === 'string' ? { abs } : { missingSince: now });
    }
    for (const listener of [...listeners]) listener();
  });
}
const requested = new Map<string, string[]>();

/** Asks the host about candidates that have no cached or pending answer. */
export function requestPaths(paths: Iterable<string>): void {
  const now = Date.now();
  const fresh = [...new Set(paths)].filter((p) => {
    const entry = cache.get(p);
    return entry === undefined || (typeof entry === 'object' && 'missingSince' in entry && now - entry.missingSince >= MISSING_RETRY_MS);
  });
  if (fresh.length === 0) return;
  ensureSubscribed();
  for (let i = 0; i < fresh.length; i += MAX_PATHS_PER_REQUEST) {
    const batch = fresh.slice(i, i + MAX_PATHS_PER_REQUEST);
    const requestId = `paths-${++requestCounter}`;
    for (const p of batch) cache.set(p, 'pending');
    inflight.add(requestId);
    requested.set(requestId, batch);
    vscodeApi().postMessage({ type: 'resolvePaths', requestId, paths: batch });
  }
}

/** Test hook: forget all cached and in-flight state. */
export function resetPathCache(): void {
  cache.clear();
  inflight.clear();
  requested.clear();
}

export function hrefFor(abs: string, line?: number, col?: number): string {
  const encoded = abs.split('/').map(encodeURIComponent).join('/');
  return `${encoded}${line === undefined ? '' : `:${line}${col === undefined ? '' : `:${col}`}`}`;
}

/** Candidates found in linkable text of sanitized HTML (outside links and fenced code). */
export function collectCandidates(html: string): string[] {
  const out = new Set<string>();
  walk(parse(html), (text) => {
    for (const m of findPathMatches(text.data)) out.add(m.path);
  });
  return [...out];
}

/** Wraps verified paths in anchors the Markdown click handler opens. */
export function linkifyPaths(html: string): string {
  const root = parse(html);
  walk(root, (text) => {
    const doc = text.ownerDocument;
    const parent = text.parentElement;
    const matches = findPathMatches(text.data).filter((m) => resolvedPath(m.path) !== undefined);
    if (matches.length === 0) return;
    const anchorFor = (m: PathMatch): HTMLAnchorElement => {
      const a = doc.createElement('a');
      a.setAttribute('href', hrefFor(resolvedPath(m.path)!, m.line, m.col));
      return a;
    };
    const first = matches[0]!;
    if (parent?.tagName === 'CODE' && matches.length === 1 && first.start === 0 && first.end === text.data.length && parent.childNodes.length === 1) {
      const a = anchorFor(first);
      parent.replaceWith(a);
      a.append(parent);
      return;
    }
    const frag = doc.createDocumentFragment();
    let at = 0;
    for (const m of matches) {
      frag.append(doc.createTextNode(text.data.slice(at, m.start)));
      const a = anchorFor(m);
      a.textContent = text.data.slice(m.start, m.end);
      frag.append(a);
      at = m.end;
    }
    frag.append(doc.createTextNode(text.data.slice(at)));
    text.replaceWith(frag);
  });
  return root.innerHTML;
}

function parse(html: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html;
  return root;
}

function walk(root: HTMLElement, visit: (text: Text) => void): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
    if (!(n.parentElement?.closest(UNLINKABLE_ANCESTORS) ?? null)) texts.push(n as Text);
  }
  texts.forEach(visit);
}
