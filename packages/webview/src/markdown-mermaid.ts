import DOMPurify from 'dompurify';

type MermaidState = { ok: true; svg: string } | { ok: false; message: string };
type MermaidTheme = 'dark' | 'default';

export const MERMAID_LANG = 'mermaid';
/** Upper bound on the summed length of cached SVGs; least recently used entries go first. */
export const MERMAID_CACHE_MAX_CHARS = 32 * 1024 * 1024;
const PLACEHOLDER_CLASS = 'mermaid-diagram';
const OPENING_FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Diagram results by theme and source hash; Map order is recency (oldest first). */
const resolved = new Map<string, MermaidState>();
let resolvedChars = 0;
const pending = new Set<string>();
interface Subscriber {
  referencedKeys: () => ReadonlySet<string>;
  notify: () => void;
}
const subscribers = new Set<Subscriber>();
/** Key to source for the parse in progress (parses are synchronous). */
let activeReferences: Map<string, string> | null = null;
let renderQueue: Promise<void> = Promise.resolve();
let nextRenderId = 0;
let themeObserver: MutationObserver | null = null;

/** Sanitizer for mermaid output only; foreignObject labels carry HTML. */
const svgPurifier = DOMPurify(window);
const SVG_PURIFY_CONFIG = {
  USE_PROFILES: { svg: true, svgFilters: true, html: true },
  ADD_TAGS: ['foreignObject'],
  HTML_INTEGRATION_POINTS: { foreignobject: true },
};

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function unescapeHtml(value: string): string {
  return value.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/** cyrb53 string hash; the key also carries the source length. */
function hashSource(source: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < source.length; i++) {
    const ch = source.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}-${source.length.toString(36)}`;
}

/** Mermaid theme for the current VS Code theme (body classes vscode-dark, vscode-light, vscode-high-contrast). */
export function currentMermaidTheme(): MermaidTheme {
  const classes = document.body.classList;
  if (classes.contains('vscode-light') || classes.contains('vscode-high-contrast-light')) return 'default';
  return 'dark';
}

function cacheKey(theme: MermaidTheme, source: string): string {
  return `${theme}:${hashSource(source)}`;
}

function stateChars(state: MermaidState): number {
  return state.ok ? state.svg.length : state.message.length;
}

function storeResolved(key: string, state: MermaidState): void {
  const previous = resolved.get(key);
  if (previous !== undefined) resolvedChars -= stateChars(previous);
  resolved.delete(key);
  resolved.set(key, state);
  resolvedChars += stateChars(state);
  for (const [oldKey, entry] of resolved) {
    if (resolvedChars <= MERMAID_CACHE_MAX_CHARS || oldKey === key) break;
    resolvedChars -= stateChars(entry);
    resolved.delete(oldKey);
  }
}

function notifyKey(key: string): void {
  for (const subscriber of subscribers) {
    if (subscriber.referencedKeys().has(key)) subscriber.notify();
  }
}

function watchTheme(): void {
  if (themeObserver !== null || typeof MutationObserver === 'undefined') return;
  themeObserver = new MutationObserver(() => {
    for (const subscriber of subscribers) {
      if (subscriber.referencedKeys().size > 0) subscriber.notify();
    }
  });
  themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
}

/** Subscribes a Markdown view; notify runs when a referenced diagram resolves or the theme changes. */
export function subscribeMermaidUpdates(referencedKeys: () => ReadonlySet<string>, notify: () => void): () => void {
  watchTheme();
  const subscriber = { referencedKeys, notify };
  subscribers.add(subscriber);
  return () => subscribers.delete(subscriber);
}

/** Runs a synchronous parse and returns the diagrams (key to source) its renderer referenced. */
export function collectMermaidReferences<T>(parse: () => T): { result: T; references: Map<string, string> } {
  const previous = activeReferences;
  const references = new Map<string, string>();
  activeReferences = references;
  try {
    return { result: parse(), references };
  } finally {
    activeReferences = previous;
  }
}

/**
 * True when a fenced-code token's raw text ends with a closing fence. marked
 * reports a code token for an unclosed fence as well, so closure is read from
 * the raw text: the last line must repeat the opening fence character at
 * least as many times.
 */
export function isClosedFence(raw: string): boolean {
  const lines = raw.replace(/\s+$/, '').split('\n');
  const opening = OPENING_FENCE.exec(lines[0] ?? '');
  if (opening === null || lines.length < 2) return false;
  const fence = opening[1] as string;
  const last = (lines[lines.length - 1] as string).trim();
  return last.length >= fence.length && last === (fence[0] as string).repeat(last.length);
}

function codeBlock(source: string): string {
  return `<pre><code class="language-${MERMAID_LANG}">${escapeHtml(source)}\n</code></pre>\n`;
}

/**
 * HTML for a fenced code block. A closed mermaid fence with a rendered diagram
 * becomes a placeholder that injectMermaidSvg() fills after sanitizing; while
 * loading, or on failure, it is a code block (with the parse error beneath it
 * on failure). Returns false to leave open fences and other languages to marked.
 */
export function renderMermaidCode(lang: string | undefined, raw: string, source: string): string | false {
  if (lang?.trim().split(/\s+/)[0] !== MERMAID_LANG) return false;
  if (!isClosedFence(raw)) return false;
  const key = cacheKey(currentMermaidTheme(), source);
  activeReferences?.set(key, source);
  const state = resolved.get(key);
  if (state === undefined) return codeBlock(source);
  storeResolved(key, state);
  if (state.ok) return `<div class="${PLACEHOLDER_CLASS}" data-mermaid-key="${escapeHtml(key)}"></div>\n`;
  return `${codeBlock(source)}<div class="mermaid-error" role="alert">${escapeHtml(state.message)}</div>\n`;
}

/** Fills diagram placeholders in already-sanitized HTML with the cached, separately sanitized SVG. */
export function injectMermaidSvg(sanitizedHtml: string): string {
  if (!sanitizedHtml.includes(PLACEHOLDER_CLASS)) return sanitizedHtml;
  return sanitizedHtml.replace(
    new RegExp(`<div class="${PLACEHOLDER_CLASS}" data-mermaid-key="([^"]*)"></div>`, 'g'),
    (whole, escapedKey: string) => {
      const state = resolved.get(unescapeHtml(escapedKey));
      return state?.ok === true ? `<div class="${PLACEHOLDER_CLASS}">${state.svg}</div>` : whole;
    },
  );
}

interface MermaidApi {
  initialize: (config: Record<string, unknown>) => void;
  render: (id: string, source: string) => Promise<{ svg: string }>;
}

async function renderOne(key: string, source: string): Promise<void> {
  const theme: MermaidTheme = key.startsWith('dark:') ? 'dark' : 'default';
  const id = `mermaid-${++nextRenderId}`;
  try {
    const mermaid = (await import('mermaid')).default as unknown as MermaidApi;
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme });
    const { svg } = await mermaid.render(id, source);
    storeResolved(key, { ok: true, svg: svgPurifier.sanitize(svg, SVG_PURIFY_CONFIG) });
  } catch (error) {
    storeResolved(key, { ok: false, message: error instanceof Error ? error.message : String(error) });
  } finally {
    // A failed render can leave its scratch element in the document.
    document.getElementById(`d${id}`)?.remove();
    pending.delete(key);
  }
  notifyKey(key);
}

/** Renders each referenced diagram that is not cached or pending; renders run one at a time. */
export function requestMermaid(references: ReadonlyMap<string, string>): void {
  for (const [key, source] of references) {
    if (resolved.has(key) || pending.has(key)) continue;
    pending.add(key);
    renderQueue = renderQueue.then(() => renderOne(key, source));
  }
}

/** Forgets cached and pending diagrams; used by tests. */
export function resetMermaidCache(): void {
  resolved.clear();
  resolvedChars = 0;
  pending.clear();
}
