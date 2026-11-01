import { onHostMessage, vscodeApi } from './bridge.js';

type ImageState = { ok: true; dataUri: string } | { ok: false; reason: string };

const DATA_IMAGE_URI = /^data:image\/(?:png|jpe?g|gif|webp|svg\+xml)[;,]/i;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const REMOTE_URL = /^https?:\/\//i;

/** Resolved host reads, keyed by the path as written in the Markdown. */
const resolved = new Map<string, ImageState>();
/** Request id by path for reads that have not been answered yet. */
const inFlight = new Map<string, string>();
const listeners = new Set<() => void>();
let nextRequestId = 0;
let hostListenerInstalled = false;

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function installHostListener(): void {
  if (hostListenerInstalled) return;
  hostListenerInstalled = true;
  onHostMessage((message) => {
    if (message.type !== 'imageResult') return;
    for (const [path, requestId] of inFlight) {
      if (requestId !== message.requestId) continue;
      inFlight.delete(path);
      resolved.set(path, message.ok ? { ok: true, dataUri: message.dataUri } : { ok: false, reason: message.reason });
      for (const listener of listeners) listener();
      return;
    }
  });
}

/** Called when any image read completes, so Markdown views can re-render. */
export function subscribeImageUpdates(listener: () => void): () => void {
  installHostListener();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function requestImage(path: string): void {
  if (resolved.has(path) || inFlight.has(path)) return;
  installHostListener();
  const requestId = `img-${++nextRequestId}`;
  inFlight.set(path, requestId);
  vscodeApi().postMessage({ type: 'readImage', requestId, path });
}

function placeholder(alt: string, reason: string): string {
  const label = alt === '' ? 'image' : alt;
  return `<span class="markdown-image-placeholder">[${escapeHtml(label)}: ${escapeHtml(reason)}]</span>`;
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
 * HTML for a Markdown image. Data image URIs render directly; remote URLs are
 * never fetched (alt text and a link instead); every other scheme is refused;
 * anything else is a file path the host reads. Sanitization happens afterwards.
 */
export function renderMarkdownImage(href: string, alt: string, title?: string | null): string {
  if (DATA_IMAGE_URI.test(href)) return imageTag(href, alt, title);
  if (REMOTE_URL.test(href)) {
    return `<a href="${escapeHtml(href)}">${escapeHtml(alt === '' ? href : alt)}</a>`;
  }
  if (URL_SCHEME.test(href) || href.startsWith('//')) return placeholder(alt, 'this image source is not loaded');
  const path = decodePath(href);
  requestImage(path);
  const state = resolved.get(path);
  if (state === undefined) return placeholder(alt, 'loading image');
  return state.ok ? imageTag(state.dataUri, alt, title) : placeholder(alt, state.reason);
}

/** Forgets resolved and pending reads; used by tests. */
export function resetImageCache(): void {
  resolved.clear();
  inFlight.clear();
}
