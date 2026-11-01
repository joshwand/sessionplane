import { onHostMessage, vscodeApi } from './bridge.js';

type ImageState = { ok: true; dataUri: string } | { ok: false; reason: string; failedAt: number };

export const DATA_IMAGE_URI = /^data:image\/(?:png|jpe?g|gif|webp|svg\+xml)[;,]/i;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const WINDOWS_DRIVE_PATH = /^[a-z]:[\\/]/i;
const REMOTE_URL = /^https?:\/\//i;
const HTTPS_URL = /^https:\/\//i;

/** A failed read is requested again on a later render once this much time has passed. */
export const IMAGE_RETRY_INTERVAL_MS = 2000;
/** A request with no reply after this long is treated as lost and may be re-sent. */
export const IMAGE_REQUEST_TIMEOUT_MS = 10_000;
/** Upper bound on the summed length of cached data URIs; least recently used entries go first. */
export const IMAGE_CACHE_MAX_CHARS = 64 * 1024 * 1024;
let cacheMaxChars = IMAGE_CACHE_MAX_CHARS;

/** Overrides the cache size cap; used by tests. resetImageCache() restores the default. */
export function setImageCacheMaxChars(maxChars: number): void {
  cacheMaxChars = maxChars;
}

/** Host reads keyed by the file path as written in the Markdown, or by the URL for allowed remote images; Map order is recency (oldest first). */
const resolved = new Map<string, ImageState>();
let resolvedChars = 0;
/** Pending reads by path. */
const inFlight = new Map<string, { requestId: string; startedAt: number }>();
interface Subscriber {
  referencedPaths: () => ReadonlySet<string>;
  notify: () => void;
}
const subscribers = new Set<Subscriber>();
let nextRequestId = 0;
let hostListenerInstalled = false;
/** Paths referenced by the parse in progress (parses are synchronous). */
let activeReferences: Set<string> | null = null;

function stateChars(state: ImageState): number {
  return state.ok ? state.dataUri.length : 0;
}

function storeResolved(path: string, state: ImageState): void {
  const previous = resolved.get(path);
  if (previous !== undefined) resolvedChars -= stateChars(previous);
  resolved.delete(path);
  resolved.set(path, state);
  resolvedChars += stateChars(state);
  for (const [key, entry] of resolved) {
    if (resolvedChars <= cacheMaxChars || key === path) break;
    resolvedChars -= stateChars(entry);
    resolved.delete(key);
  }
}

function notifyPath(path: string): void {
  for (const subscriber of subscribers) {
    if (subscriber.referencedPaths().has(path)) subscriber.notify();
  }
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function installHostListener(): void {
  if (hostListenerInstalled) return;
  hostListenerInstalled = true;
  onHostMessage((message) => {
    if (message.type === 'remoteImageHosts') {
      setRemoteImageHosts(message.hosts);
      for (const subscriber of subscribers) subscriber.notify();
      return;
    }
    if (message.type !== 'imageResult') return;
    for (const [path, pending] of inFlight) {
      if (pending.requestId !== message.requestId) continue;
      inFlight.delete(path);
      storeResolved(path, message.ok ? { ok: true, dataUri: message.dataUri } : { ok: false, reason: message.reason, failedAt: Date.now() });
      notifyPath(path);
      return;
    }
  });
}

/**
 * Subscribes a Markdown view to image results. The notify callback runs only
 * when a path returned by referencedPaths() resolves.
 */
export function subscribeImageUpdates(referencedPaths: () => ReadonlySet<string>, notify: () => void): () => void {
  installHostListener();
  const subscriber = { referencedPaths, notify };
  subscribers.add(subscriber);
  return () => subscribers.delete(subscriber);
}

/** Runs a synchronous parse and returns the image paths its renderer referenced. */
export function collectImageReferences<T>(parse: () => T): { result: T; paths: Set<string> } {
  const previous = activeReferences;
  const paths = new Set<string>();
  activeReferences = paths;
  try {
    return { result: parse(), paths };
  } finally {
    activeReferences = previous;
  }
}

/** Sends a read (or, for an allowed https URL, a fetch) for each key that is not cached, pending, or recently failed. */
export function requestImages(paths: Iterable<string>): void {
  installHostListener();
  const now = Date.now();
  for (const path of paths) {
    if (HTTPS_URL.test(path) && !isAllowedRemoteImage(path)) continue;
    const state = resolved.get(path);
    if (state?.ok === true) continue;
    if (state !== undefined && now - state.failedAt < IMAGE_RETRY_INTERVAL_MS) continue;
    const pending = inFlight.get(path);
    if (pending !== undefined && now - pending.startedAt < IMAGE_REQUEST_TIMEOUT_MS) continue;
    const requestId = `img-${++nextRequestId}`;
    inFlight.set(path, { requestId, startedAt: now });
    if (HTTPS_URL.test(path)) {
      vscodeApi().postMessage({ type: 'fetchImage', requestId, url: path });
    } else {
      vscodeApi().postMessage({ type: 'readImage', requestId, path });
    }
  }
}

/** Re-requests a failed image immediately and re-renders the views that show it. */
export function retryImage(path: string): void {
  resolved.delete(path);
  inFlight.delete(path);
  requestImages([path]);
  notifyPath(path);
}

function placeholder(alt: string, reason: string, retryPath?: string): string {
  const label = alt === '' ? 'image' : alt;
  const text = `[${escapeHtml(label)}: ${escapeHtml(reason)}]`;
  if (retryPath === undefined) return `<span class="markdown-image-placeholder">${text}</span>`;
  return `<span class="markdown-image-placeholder markdown-image-retry" role="button" tabindex="0" data-retry-image="${escapeHtml(retryPath)}" aria-label="Retry loading image ${escapeHtml(label)}">${text}</span>`;
}

let remoteImageHosts: readonly string[] = [];

/** Replaces the allowlist of hosts remote https images may load from; entries are lower-case hostnames or `*.hostname`. */
export function setRemoteImageHosts(hosts: readonly string[]): void {
  remoteImageHosts = hosts.map((host) => host.toLowerCase());
}

/** True when the URL is https and its parsed hostname equals an allowed host or is a subdomain of a `*.` entry. */
export function isAllowedRemoteImage(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const hostname = parsed.hostname.toLowerCase();
  return remoteImageHosts.some((entry) => (entry.startsWith('*.') ? hostname.endsWith(entry.slice(1)) && hostname.length > entry.length - 1 : hostname === entry));
}

/**
 * Removes any image source other than a data: image URI, strips `srcset` from every element,
 * and drops `<source>` elements. Remote images only ever reach the page as data: URIs from the host.
 */
export function stripDisallowedImageSources(node: Element): void {
  node.removeAttribute('srcset');
  if (node.tagName === 'SOURCE') {
    node.remove();
    return;
  }
  if (node.tagName !== 'IMG') return;
  const src = node.getAttribute('src');
  if (src !== null && DATA_IMAGE_URI.test(src)) return;
  node.removeAttribute('src');
}

function imageTag(src: string, alt: string, title: string | null | undefined): string {
  const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
  return `<img class="markdown-image" src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"${titleAttr}>`;
}

function decodePath(href: string): string {
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}

/**
 * HTML for a Markdown image. Data image URIs render directly; https URLs on allowed hosts are fetched by the
 * host and render from the returned data URI; other remote URLs are never requested (alt text and a link
 * instead); every other scheme is refused; anything else is a file path the host reads.
 * Sanitization happens afterwards.
 */
export function renderMarkdownImage(href: string, alt: string, title?: string | null): string {
  if (DATA_IMAGE_URI.test(href)) return imageTag(href, alt, title);
  let path: string;
  const decoded = decodePath(href);
  const remote = REMOTE_URL.test(href) ? href : REMOTE_URL.test(decoded) ? decoded : undefined;
  if (remote !== undefined) {
    if (!isAllowedRemoteImage(remote)) {
      return `<a href="${escapeHtml(remote)}">${escapeHtml(alt === '' ? remote : `${alt} (${remote})`)}</a>`;
    }
    path = remote;
  } else {
    if ((URL_SCHEME.test(href) && !WINDOWS_DRIVE_PATH.test(href)) || href.startsWith('//')) return placeholder(alt, 'this image source is not loaded');
    path = decoded;
  }
  activeReferences?.add(path);
  const state = resolved.get(path);
  if (state === undefined) return placeholder(alt, 'loading image');
  storeResolved(path, state);
  return state.ok ? imageTag(state.dataUri, alt, title) : placeholder(alt, state.reason, path);
}

/** Forgets resolved and pending reads; used by tests. */
export function resetImageCache(): void {
  resolved.clear();
  remoteImageHosts = [];
  resolvedChars = 0;
  cacheMaxChars = IMAGE_CACHE_MAX_CHARS;
  inFlight.clear();
}

// Installed at load so a host list posted right after `ready` is kept even before any Markdown mounts.
if (typeof window !== 'undefined') installHostListener();
