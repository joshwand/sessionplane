import DOMPurify from 'dompurify';
import { stripDisallowedImageSources } from './markdown-images.js';

type MermaidState = { ok: true; svg: string } | { ok: false; message: string };
type MermaidTheme = 'dark' | 'default';

export const MERMAID_LANG = 'mermaid';
/** Upper bound on the summed length of cached SVGs; least recently used entries go first. */
export const MERMAID_CACHE_MAX_CHARS = 32 * 1024 * 1024;
/** Rendered diagrams per Markdown view; later ones stay code blocks. */
export const MERMAID_MAX_DIAGRAMS_PER_VIEW = 20;
/** A render that takes longer than this is recorded as an error and the queue moves on. */
export const MERMAID_RENDER_TIMEOUT_MS = 10_000;
const RENDER_TIMEOUT_MESSAGE = 'diagram took too long to render';
const PLACEHOLDER_CLASS = 'mermaid-diagram';
const PLACEHOLDER_KEY_ATTR = 'data-mermaid-key';
const MERMAID_ATTR_PREFIX = 'data-mermaid-';
/** Mermaid's default secure list plus the options that can inject CSS, so %%{init}%% cannot change them. */
const MERMAID_SECURE_KEYS = ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering', 'maxEdges', 'themeCSS', 'themeVariables', 'fontFamily'];
const SVG_IMAGE_HREF_ATTRS = ['href', 'xlink:href'];
/** Per-load secret carried by real placeholders; agent text cannot know it. */
const PLACEHOLDER_TOKEN = (() => {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
})();
const PLACEHOLDER_VALUE_PREFIX = `${PLACEHOLDER_TOKEN}:`;
const OPENING_FENCE = /^ {0,3}(`{3,}|~{3,})/;
const CLOSING_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

/** Diagram results by theme and source hash; Map order is recency (oldest first). */
const resolved = new Map<string, MermaidState>();
let resolvedChars = 0;
let cacheMaxChars = MERMAID_CACHE_MAX_CHARS;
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
svgPurifier.addHook('afterSanitizeAttributes', (node) => {
  stripDisallowedImageSources(node);
  if (node.localName !== 'image') return;
  for (const name of SVG_IMAGE_HREF_ATTRS) {
    const value = node.getAttribute(name);
    if (value !== null && !/^data:image\//i.test(value.trim())) node.removeAttribute(name);
  }
});

/** Hook for the main purifier: drops data-mermaid-* attributes that lack the per-load token. */
export function dropForgedMermaidAttribute(_node: Element, data: { attrName: string; attrValue: string; keepAttr: boolean }): void {
  if (data.attrName.startsWith(MERMAID_ATTR_PREFIX) && !data.attrValue.startsWith(PLACEHOLDER_VALUE_PREFIX)) data.keepAttr = false;
}
const SVG_PURIFY_CONFIG = {
  USE_PROFILES: { svg: true, svgFilters: true, html: true },
  ADD_TAGS: ['foreignObject'],
  HTML_INTEGRATION_POINTS: { foreignobject: true },
};

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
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
  const pinned = new Set<string>();
  for (const subscriber of subscribers) for (const referenced of subscriber.referencedKeys()) pinned.add(referenced);
  for (const [oldKey, entry] of resolved) {
    if (resolvedChars <= cacheMaxChars) break;
    if (oldKey === key || pinned.has(oldKey)) continue;
    resolvedChars -= stateChars(entry);
    resolved.delete(oldKey);
  }
}

/** Overrides the cache size cap; used by tests. resetMermaidCache() restores the default. */
export function setMermaidCacheMaxChars(maxChars: number): void {
  cacheMaxChars = maxChars;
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
  const closing = CLOSING_FENCE.exec((lines[lines.length - 1] as string).replace(/\r$/, ''));
  if (closing === null) return false;
  const last = closing[1] as string;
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
  if (activeReferences !== null && !activeReferences.has(key)) {
    if (activeReferences.size >= MERMAID_MAX_DIAGRAMS_PER_VIEW) {
      return `${codeBlock(source)}<div class="mermaid-error">diagram not rendered: this message has too many diagrams</div>\n`;
    }
    activeReferences.set(key, source);
  }
  const state = resolved.get(key);
  if (state === undefined) return codeBlock(source);
  storeResolved(key, state);
  if (state.ok) return `<div class="${PLACEHOLDER_CLASS}" ${PLACEHOLDER_KEY_ATTR}="${PLACEHOLDER_VALUE_PREFIX}${escapeHtml(key)}"></div>\n`;
  return `${codeBlock(source)}<div class="mermaid-error" role="alert">${escapeHtml(state.message)}</div>\n`;
}

/** Fills diagram placeholders in already-sanitized HTML with the cached, separately sanitized SVG. */
export function injectMermaidSvg(sanitizedHtml: string): string {
  if (!sanitizedHtml.includes(PLACEHOLDER_KEY_ATTR)) return sanitizedHtml;
  const template = document.createElement('template');
  template.innerHTML = sanitizedHtml;
  const selector = `div.${PLACEHOLDER_CLASS}[${PLACEHOLDER_KEY_ATTR}]`;
  for (const placeholder of Array.from(template.content.querySelectorAll(selector))) {
    const value = placeholder.getAttribute(PLACEHOLDER_KEY_ATTR) ?? '';
    if (!value.startsWith(PLACEHOLDER_VALUE_PREFIX)) continue;
    const state = resolved.get(value.slice(PLACEHOLDER_VALUE_PREFIX.length));
    if (state?.ok !== true) continue;
    const svg = document.createElement('template');
    svg.innerHTML = state.svg;
    placeholder.removeAttribute(PLACEHOLDER_KEY_ATTR);
    placeholder.replaceChildren(svg.content);
  }
  return template.innerHTML;
}

interface MermaidApi {
  initialize: (config: Record<string, unknown>) => void;
  render: (id: string, source: string) => Promise<{ svg: string }>;
}

type MermaidLoader = () => Promise<MermaidApi>;
const defaultLoader: MermaidLoader = async () => (await import('mermaid')).default as unknown as MermaidApi;
let loader: MermaidLoader = defaultLoader;
let loading: Promise<MermaidApi> | null = null;

/** Replaces the mermaid module loader; used by tests. resetMermaidCache() restores the default. */
export function setMermaidLoader(replacement: MermaidLoader): void {
  loader = replacement;
  loading = null;
}

/** Loads mermaid once; a failed load is forgotten so a later render retries. */
function loadMermaid(): Promise<MermaidApi> {
  if (loading === null) {
    const attempt = loader();
    loading = attempt;
    attempt.catch(() => {
      if (loading === attempt) loading = null;
    });
  }
  return loading;
}

function withTimeout<T>(work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(RENDER_TIMEOUT_MESSAGE)), MERMAID_RENDER_TIMEOUT_MS);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

async function renderOne(key: string, source: string): Promise<void> {
  const theme: MermaidTheme = key.startsWith('dark:') ? 'dark' : 'default';
  const id = `mermaid-${++nextRenderId}`;
  let mermaid: MermaidApi;
  try {
    mermaid = await loadMermaid();
  } catch {
    // The module did not load; leave the diagram uncached so a later render retries.
    pending.delete(key);
    return;
  }
  try {
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme, secure: MERMAID_SECURE_KEYS });
    const { svg } = await withTimeout(mermaid.render(id, source));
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
  cacheMaxChars = MERMAID_CACHE_MAX_CHARS;
  loader = defaultLoader;
  loading = null;
  pending.clear();
}
