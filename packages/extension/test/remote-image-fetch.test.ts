import { describe, expect, it } from 'vitest';

import { MAX_CONCURRENT_IMAGE_FETCHES, MAX_IMAGE_REDIRECTS, fetchRemoteImageAsDataUri, type FetchFunction } from '../src/remote-image-fetch.js';

const HOSTS = ['img.example.com', '*.cdn.example.org'];
const PNG_BYTES = Uint8Array.from([137, 80, 78, 71]);
const PNG_DATA_URI = `data:image/png;base64,${Buffer.from(PNG_BYTES).toString('base64')}`;

function image(type = 'image/png', body: BodyInit = PNG_BYTES, headers: Record<string, string> = {}): Response {
  return new Response(body, { status: 200, headers: { 'content-type': type, ...headers } });
}
function redirect(location: string): Response {
  return new Response(null, { status: 302, headers: { location } });
}
function scripted(...responses: Response[]): { fetchImpl: FetchFunction; urls: string[]; inits: RequestInit[] } {
  const urls: string[] = [];
  const inits: RequestInit[] = [];
  const queue = [...responses];
  const fetchImpl: FetchFunction = (url, init) => {
    urls.push(url);
    inits.push(init);
    const next = queue.shift();
    return next === undefined ? Promise.reject(new Error('unexpected fetch')) : Promise.resolve(next);
  };
  return { fetchImpl, urls, inits };
}

describe('fetchRemoteImageAsDataUri', () => {
  it('returns a data URI for an allowed host and sends no credentials', async () => {
    const s = scripted(image());
    const result = await fetchRemoteImageAsDataUri('https://img.example.com/a.png', { hosts: HOSTS, fetchImpl: s.fetchImpl });
    expect(result).toEqual({ ok: true, dataUri: PNG_DATA_URI });
    expect(s.inits[0]).toMatchObject({ redirect: 'manual', credentials: 'omit' });
  });

  it('accepts a content type with parameters', async () => {
    const s = scripted(image('image/svg+xml; charset=utf-8', '<svg/>'));
    const result = await fetchRemoteImageAsDataUri('https://img.example.com/a.svg', { hosts: HOSTS, fetchImpl: s.fetchImpl });
    expect(result.ok && result.dataUri.startsWith('data:image/svg+xml;base64,')).toBe(true);
  });

  it('refuses a host that is not listed without fetching', async () => {
    const s = scripted(image());
    const result = await fetchRemoteImageAsDataUri('https://evil.example.net/a.png', { hosts: HOSTS, fetchImpl: s.fetchImpl });
    expect(result).toEqual({ ok: false, reason: 'evil.example.net is not in sessionplane.remoteImageHosts' });
    expect(s.urls).toEqual([]);
  });

  it('refuses http without fetching', async () => {
    const s = scripted(image());
    const result = await fetchRemoteImageAsDataUri('http://img.example.com/a.png', { hosts: HOSTS, fetchImpl: s.fetchImpl });
    expect(result).toEqual({ ok: false, reason: 'only https images are loaded' });
    expect(s.urls).toEqual([]);
  });

  it('follows a redirect to another listed host, including a relative one', async () => {
    const s = scripted(redirect('https://a.cdn.example.org/b.png'), redirect('/c.png'), image());
    const result = await fetchRemoteImageAsDataUri('https://img.example.com/a.png', { hosts: HOSTS, fetchImpl: s.fetchImpl });
    expect(result.ok).toBe(true);
    expect(s.urls).toEqual(['https://img.example.com/a.png', 'https://a.cdn.example.org/b.png', 'https://a.cdn.example.org/c.png']);
  });

  it('refuses a redirect to an unlisted host or to http', async () => {
    const unlisted = scripted(redirect('https://evil.example.net/x.png'), image());
    const first = await fetchRemoteImageAsDataUri('https://img.example.com/a.png', { hosts: HOSTS, fetchImpl: unlisted.fetchImpl });
    expect(first).toEqual({ ok: false, reason: 'redirect refused: evil.example.net is not in sessionplane.remoteImageHosts' });
    expect(unlisted.urls).toHaveLength(1);
    const plain = scripted(redirect('http://img.example.com/x.png'), image());
    const second = await fetchRemoteImageAsDataUri('https://img.example.com/a.png', { hosts: HOSTS, fetchImpl: plain.fetchImpl });
    expect(second).toEqual({ ok: false, reason: 'redirect refused: only https images are loaded' });
  });

  it('gives up after too many redirects', async () => {
    const hops = Array.from({ length: MAX_IMAGE_REDIRECTS + 1 }, () => redirect('https://img.example.com/next.png'));
    const s = scripted(...hops, image());
    const result = await fetchRemoteImageAsDataUri('https://img.example.com/a.png', { hosts: HOSTS, fetchImpl: s.fetchImpl });
    expect(result).toEqual({ ok: false, reason: 'too many redirects' });
    expect(s.urls).toHaveLength(MAX_IMAGE_REDIRECTS + 1);
  });

  it('rejects an oversize Content-Length before reading the body', async () => {
    const s = scripted(image('image/png', PNG_BYTES, { 'content-length': '100' }));
    const result = await fetchRemoteImageAsDataUri('https://img.example.com/a.png', { hosts: HOSTS, fetchImpl: s.fetchImpl, maxBytes: 10 });
    expect(result).toEqual({ ok: false, reason: 'larger than the 10 MB limit' });
  });

  it('aborts a stream that exceeds the cap without a Content-Length', async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) { controller.enqueue(new Uint8Array(8)); },
      cancel() { cancelled = true; },
    });
    const s = scripted(new Response(stream, { status: 200, headers: { 'content-type': 'image/png' } }));
    const result = await fetchRemoteImageAsDataUri('https://img.example.com/a.png', { hosts: HOSTS, fetchImpl: s.fetchImpl, maxBytes: 20 });
    expect(result).toEqual({ ok: false, reason: 'larger than the 10 MB limit' });
    expect(cancelled).toBe(true);
  });

  it('rejects a response that is not an allowed image type', async () => {
    const html = scripted(image('text/html', '<p>hi</p>'));
    expect(await fetchRemoteImageAsDataUri('https://img.example.com/a.png', { hosts: HOSTS, fetchImpl: html.fetchImpl }))
      .toEqual({ ok: false, reason: 'not an image (text/html)' });
    const missing = scripted(new Response(PNG_BYTES, { status: 200 }));
    const result = await fetchRemoteImageAsDataUri('https://img.example.com/a.png', { hosts: HOSTS, fetchImpl: missing.fetchImpl });
    expect(result.ok).toBe(false);
  });

  it('reports an HTTP error status', async () => {
    const s = scripted(new Response('no', { status: 404 }));
    const result = await fetchRemoteImageAsDataUri('https://img.example.com/a.png', { hosts: HOSTS, fetchImpl: s.fetchImpl });
    expect(result).toEqual({ ok: false, reason: 'server returned HTTP 404' });
  });

  it('times out a request that never answers', async () => {
    const fetchImpl: FetchFunction = (_url, init) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    });
    const result = await fetchRemoteImageAsDataUri('https://img.example.com/a.png', { hosts: HOSTS, fetchImpl, timeoutMs: 20 });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toMatch(/^timed out/);
  });

  it('reports a network failure', async () => {
    const fetchImpl: FetchFunction = () => Promise.reject(new Error('ECONNRESET'));
    const result = await fetchRemoteImageAsDataUri('https://img.example.com/a.png', { hosts: HOSTS, fetchImpl });
    expect(result).toEqual({ ok: false, reason: 'could not be fetched (ECONNRESET)' });
  });

  it('refuses non-default ports and embedded credentials, initially and on redirect', async () => {
    for (const url of ['https://img.example.com:8443/a.png', 'https://user@example.invalid/a.png', 'https://user:user@example.invalid/a.png']) {
      const s = scripted(image());
      const result = await fetchRemoteImageAsDataUri(url, { hosts: HOSTS, fetchImpl: s.fetchImpl });
      expect(result.ok).toBe(false);
      expect(s.urls).toEqual([]);
    }
    const ok = scripted(image());
    expect((await fetchRemoteImageAsDataUri('https://img.example.com:443/a.png', { hosts: HOSTS, fetchImpl: ok.fetchImpl })).ok).toBe(true);
    for (const target of ['https://img.example.com:8443/b.png', 'https://u:user@example.invalid/b.png']) {
      const s = scripted(redirect(target), image());
      const result = await fetchRemoteImageAsDataUri('https://img.example.com/a.png', { hosts: HOSTS, fetchImpl: s.fetchImpl });
      expect(result.ok).toBe(false);
      expect(s.urls).toEqual(['https://img.example.com/a.png']);
    }
  });

  it('limits simultaneous fetches, queues the rest, drops cancelled ones and starts the timeout at fetch start', async () => {
    let inFlight = 0;
    let peak = 0;
    let started = 0;
    const fetchImpl: FetchFunction = async () => {
      started++;
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 10));
      inFlight--;
      return image();
    };
    const results = await Promise.all(
      Array.from({ length: 10 }, () => fetchRemoteImageAsDataUri('https://img.example.com/a.png', { hosts: HOSTS, fetchImpl, timeoutMs: 35 })),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(peak).toBe(MAX_CONCURRENT_IMAGE_FETCHES);
    expect(started).toBe(10);

    started = 0;
    let cancelled = false;
    const batch = Array.from({ length: 6 }, (_, i) =>
      fetchRemoteImageAsDataUri('https://img.example.com/a.png', { hosts: HOSTS, fetchImpl, isCancelled: () => i >= 4 && cancelled }),
    );
    cancelled = true;
    const out = await Promise.all(batch);
    expect(started).toBe(4);
    expect(out.slice(4)).toEqual([{ ok: false, reason: 'cancelled' }, { ok: false, reason: 'cancelled' }]);
  });
});
