import { MAX_INLINE_IMAGE_BYTES, type ImageReadResult } from './image-reader.js';
import { isAllowedRemoteImageUrl } from './remote-image-hosts.js';

/** Redirect hops followed before giving up; each hop is re-checked against the allowlist. */
export const MAX_IMAGE_REDIRECTS = 3;
/** Whole-request budget, covering redirects and the body download. */
export const REMOTE_IMAGE_TIMEOUT_MS = 10_000;

/** SVG is shown through <img>, which does not execute scripts. */
/** Remote image fetches running at once across all panels; the rest wait in FIFO order. */
export const MAX_CONCURRENT_IMAGE_FETCHES = 4;
const HTTPS_DEFAULT_PORT = '443';

const ALLOWED_IMAGE_TYPES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml']);
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
const BYTES_PER_MB = 1024 * 1024;
const SIZE_LIMIT_REASON = `larger than the ${Math.round(MAX_INLINE_IMAGE_BYTES / BYTES_PER_MB)} MB limit`;

export type FetchFunction = (url: string, init: RequestInit) => Promise<Response>;

export interface RemoteImageOptions {
  /** Current validated allowlist, read by the caller at request time. */
  hosts: readonly string[];
  fetchImpl?: FetchFunction;
  timeoutMs?: number;
  maxBytes?: number;
  /** Checked when a queued request reaches the front; true drops it without fetching. */
  isCancelled?: () => boolean;
}

let activeFetches = 0;
const waiting: Array<() => void> = [];

/** Resolves when a fetch slot is held; the caller must call releaseSlot() afterwards. */
function acquireSlot(): Promise<void> {
  if (activeFetches < MAX_CONCURRENT_IMAGE_FETCHES) {
    activeFetches++;
    return Promise.resolve();
  }
  return new Promise((resolve) => waiting.push(resolve));
}

function releaseSlot(): void {
  const next = waiting.shift();
  if (next === undefined) activeFetches--;
  else next();
}

/** The parsed URL if it is https on a listed host; otherwise the reason it is refused. */
function checkAllowed(raw: string, hosts: readonly string[]): URL | string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'not a valid URL';
  }
  if (url.protocol !== 'https:') return 'only https images are loaded';
  if (url.port !== '' && url.port !== HTTPS_DEFAULT_PORT) return 'only the default https port is allowed';
  if (url.username !== '' || url.password !== '') return 'URLs with credentials are refused';
  if (!isAllowedRemoteImageUrl(url, hosts)) return `${url.hostname} is not in sessionplane.remoteImageHosts`;
  return url;
}

async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array | 'too-large'> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return 'too-large';
  if (response.body === null) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return 'too-large';
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** Fetches an allow-listed https image (no credentials) and returns it as a data: URI or a readable reason. */
export async function fetchRemoteImageAsDataUri(rawUrl: string, options: RemoteImageOptions): Promise<ImageReadResult> {
  await acquireSlot();
  try {
    if (options.isCancelled?.() === true) return { ok: false, reason: 'cancelled' };
    return await fetchWithinSlot(rawUrl, options);
  } finally {
    releaseSlot();
  }
}

async function fetchWithinSlot(rawUrl: string, options: RemoteImageOptions): Promise<ImageReadResult> {
  const fetchImpl: FetchFunction = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const maxBytes = options.maxBytes ?? MAX_INLINE_IMAGE_BYTES;
  const timeoutMs = options.timeoutMs ?? REMOTE_IMAGE_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let target = checkAllowed(rawUrl, options.hosts);
    for (let hops = 0; ; hops++) {
      if (typeof target === 'string') return { ok: false, reason: target };
      const response = await fetchImpl(target.href, {
        redirect: 'manual',
        credentials: 'omit',
        signal: controller.signal,
        headers: { accept: [...ALLOWED_IMAGE_TYPES].join(', ') },
      });
      if (REDIRECT_STATUSES.has(response.status)) {
        await discard(response);
        if (hops >= MAX_IMAGE_REDIRECTS) return { ok: false, reason: 'too many redirects' };
        const location = response.headers.get('location');
        if (location === null) return { ok: false, reason: 'redirect without a Location header' };
        let next: URL;
        try {
          next = new URL(location, target);
        } catch {
          return { ok: false, reason: 'redirect to an invalid URL' };
        }
        const checked = checkAllowed(next.href, options.hosts);
        target = typeof checked === 'string' ? `redirect refused: ${checked}` : checked;
        continue;
      }
      if (!response.ok) {
        await discard(response);
        return { ok: false, reason: `server returned HTTP ${response.status}` };
      }
      const type = (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
      if (!ALLOWED_IMAGE_TYPES.has(type)) {
        await discard(response);
        return { ok: false, reason: type === '' ? 'response has no image content type' : `not an image (${type})` };
      }
      const bytes = await readCapped(response, maxBytes);
      if (bytes === 'too-large') return { ok: false, reason: SIZE_LIMIT_REASON };
      return { ok: true, dataUri: `data:${type};base64,${Buffer.from(bytes).toString('base64')}` };
    }
  } catch (error) {
    if (controller.signal.aborted) return { ok: false, reason: `timed out after ${Math.round(timeoutMs / 1000)} s` };
    return { ok: false, reason: `could not be fetched (${error instanceof Error ? error.message : 'error'})` };
  } finally {
    clearTimeout(timer);
  }
}
