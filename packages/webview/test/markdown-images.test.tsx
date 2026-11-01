import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Markdown } from '../src/markdown.js';
import { IMAGE_REQUEST_TIMEOUT_MS, IMAGE_RETRY_INTERVAL_MS, resetImageCache, setImageCacheMaxChars } from '../src/markdown-images.js';

const postMessage = vi.fn();
const PNG_URI = 'data:image/png;base64,iVBORw0KGgo=';

beforeAll(() => {
  (globalThis as Record<string, unknown>)['acquireVsCodeApi'] = () => ({ postMessage });
});
beforeEach(() => {
  postMessage.mockClear();
  resetImageCache();
});
afterEach(cleanup);

function hostReply(requestId: string, result: { ok: true; dataUri: string } | { ok: false; reason: string }): void {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'imageResult', requestId, ...result } }));
  });
}

function imageRequests(): Array<{ requestId: string; path: string }> {
  return postMessage.mock.calls.map((call) => call[0]).filter((m) => m.type === 'readImage');
}

function fetchRequests(): Array<{ requestId: string; url: string }> {
  return postMessage.mock.calls.map((call) => call[0]).filter((m) => m.type === 'fetchImage');
}

describe('markdown images', () => {
  // Must stay the first test: no Markdown has rendered yet, so only a listener installed at module load keeps the list.
  it('keeps a remote image host list that arrives before any Markdown renders', () => {
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { data: { type: 'remoteImageHosts', hosts: ['img.example.com'] } }));
    });
    const view = render(<Markdown text="![a](https://img.example.com/a.png)" />);
    expect(fetchRequests()).toHaveLength(1);
    expect(view.container.querySelector('a')).toBeNull();
  });

  it('requests a local path once, shows a placeholder, then the image across re-renders', () => {
    const view = render(<Markdown text="![chart](/tmp/chart.png)" />);
    expect(view.container.textContent).toContain('chart: loading image');
    const [request] = imageRequests();
    expect(request?.path).toBe('/tmp/chart.png');
    view.rerender(<Markdown text="![chart](/tmp/chart.png) more" />);
    view.rerender(<Markdown text="![chart](/tmp/chart.png) more text" />);
    expect(imageRequests()).toHaveLength(1);
    hostReply(request!.requestId, { ok: true, dataUri: PNG_URI });
    expect(view.container.querySelector('img')?.getAttribute('src')).toBe(PNG_URI);
    view.rerender(<Markdown text="![chart](/tmp/chart.png) more text again" />);
    expect(view.container.querySelector('img')?.getAttribute('src')).toBe(PNG_URI);
    expect(imageRequests()).toHaveLength(1);
  });

  it('requests a workspace-relative path as written', () => {
    render(<Markdown text="![shot](docs/My%20Shot.png)" />);
    expect(imageRequests()[0]?.path).toBe('docs/My Shot.png');
  });

  it('shows the host reason for a failed read', () => {
    const view = render(<Markdown text="![gone](/tmp/gone.png)" />);
    hostReply(imageRequests()[0]!.requestId, { ok: false, reason: 'file not found' });
    expect(view.container.querySelector('img')).toBeNull();
    expect(view.container.textContent).toContain('gone: file not found');
  });

  it('renders data: image URIs without asking the host', () => {
    const view = render(<Markdown text={`![inline](${PNG_URI})`} />);
    expect(view.container.querySelector('img')?.getAttribute('src')).toBe(PNG_URI);
    expect(imageRequests()).toEqual([]);
  });

  it('does not fetch remote images; shows alt text as a link', () => {
    const view = render(<Markdown text="![logo](https://example.com/logo.png)" />);
    expect(view.container.querySelector('img')).toBeNull();
    expect(view.container.querySelector('a')?.getAttribute('href')).toBe('https://example.com/logo.png');
    expect(view.container.querySelector('a')?.textContent).toBe('logo (https://example.com/logo.png)');
    expect(imageRequests()).toEqual([]);
  });

  describe('remote image host allowlist', () => {
    const sendHosts = (hosts: string[]): void => {
      act(() => {
        window.dispatchEvent(new MessageEvent('message', { data: { type: 'remoteImageHosts', hosts } }));
      });
    };

    it('requests an allowed https image through the host and renders the data URI', () => {
      sendHosts(['img.example.com']);
      const view = render(<Markdown text="![a](https://img.example.com/a.png)" />);
      expect(view.container.textContent).toContain('a: loading image');
      const [request] = fetchRequests();
      expect(request?.url).toBe('https://img.example.com/a.png');
      expect(imageRequests()).toEqual([]);
      hostReply(request!.requestId, { ok: true, dataUri: PNG_URI });
      expect(view.container.querySelector('img')?.getAttribute('src')).toBe(PNG_URI);
      view.rerender(<Markdown text="![a](https://img.example.com/a.png) again" />);
      expect(fetchRequests()).toHaveLength(1);
    });

    it('shows the host reason for a failed fetch and retries on click', () => {
      sendHosts(['img.example.com']);
      const view = render(<Markdown text="![a](https://img.example.com/a.png)" />);
      hostReply(fetchRequests()[0]!.requestId, { ok: false, reason: 'not an image (text/html)' });
      const retry = view.container.querySelector('[data-retry-image]');
      expect(retry?.textContent).toContain('a: not an image (text/html)');
      fireEvent.click(retry!);
      expect(fetchRequests()).toHaveLength(2);
    });

    it('never requests a host that is not allowed and leaves a link', () => {
      sendHosts(['img.example.com']);
      const view = render(<Markdown text="![b](https://other.example.com/b.png) ![c](http://img.example.com/c.png)" />);
      expect(view.container.querySelector('img')).toBeNull();
      const links = [...view.container.querySelectorAll('a')].map((a) => a.textContent);
      expect(links).toEqual(['b (https://other.example.com/b.png)', 'c (http://img.example.com/c.png)']);
      expect(fetchRequests()).toEqual([]);
      expect(imageRequests()).toEqual([]);
    });

    it('applies the allowlist to a percent-encoded https href', () => {
      sendHosts(['img.example.com']);
      const view = render(<Markdown text="![d](https%3A%2F%2Fother.example.com%2Fd.png) ![e](https%3A%2F%2Fimg.example.com%2Fe.png)" />);
      const links = [...view.container.querySelectorAll('a')].map((a) => a.textContent);
      expect(links).toEqual(['d (https://other.example.com/d.png)']);
      expect(fetchRequests().map((r) => r.url)).toEqual(['https://img.example.com/e.png']);
      expect(imageRequests()).toEqual([]);
    });

    it('loads an image after its host is added to an already rendered view', () => {
      const view = render(<Markdown text="![a](https://img.example.com/a.png)" />);
      expect(view.container.querySelector('a')).not.toBeNull();
      expect(fetchRequests()).toEqual([]);
      sendHosts(['img.example.com']);
      const [request] = fetchRequests();
      expect(request?.url).toBe('https://img.example.com/a.png');
      hostReply(request!.requestId, { ok: true, dataUri: PNG_URI });
      expect(view.container.querySelector('img')?.getAttribute('src')).toBe(PNG_URI);
    });

    it('matches wildcard entries on subdomains only and compares the parsed hostname', () => {
      sendHosts(['*.cdn.example']);
      render(<Markdown text="![a](https://x.cdn.example/a.png) ![b](https://cdn.example/b.png) ![c](https://x.cdn.example.evil.test/c.png) ![d](https://evil.test/@x.cdn.example/d.png) ![e](https://user@example.invalid/e.png)" />);
      expect(fetchRequests().map((r) => r.url)).toEqual(['https://x.cdn.example/a.png']);
    });

    it('strips remote src from raw HTML images even for allowed hosts, and srcset everywhere', () => {
      sendHosts(['img.example.com']);
      const view = render(<Markdown text={'<img src="https://img.example.com/a.png" srcset="https://evil.example/b.png 2x"> <img src="https://evil.example/a.png"> <img src="http://img.example.com/a.png">'} />);
      const images = view.container.querySelectorAll('img');
      expect(images).toHaveLength(3);
      for (const image of images) {
        expect(image.hasAttribute('src')).toBe(false);
        expect(image.hasAttribute('srcset')).toBe(false);
      }
      expect(fetchRequests()).toEqual([]);
    });

    it('strips srcset from every element and removes source elements', () => {
      sendHosts(['img.example.com']);
      const view = render(<Markdown text={'<picture><source srcset="https://img.example.com/a.png"><img src="https://img.example.com/a.png"></picture> <div srcset="https://evil.example/x.png">t</div>'} />);
      expect(view.container.querySelector('source')).toBeNull();
      expect(view.container.querySelector('div[srcset]')).toBeNull();
      expect(view.container.querySelector('img')?.hasAttribute('src')).toBe(false);
    });

    it('turns a cached image back into a link when its host is removed', () => {
      sendHosts(['img.example.com']);
      const view = render(<Markdown text="![a](https://img.example.com/a.png)" />);
      hostReply(fetchRequests()[0]!.requestId, { ok: true, dataUri: PNG_URI });
      expect(view.container.querySelector('img')).not.toBeNull();
      sendHosts([]);
      expect(view.container.querySelector('img')).toBeNull();
      expect(view.container.querySelector('a')?.textContent).toBe('a (https://img.example.com/a.png)');
    });
  });

  it('refuses other schemes and sanitizes script payloads', () => {
    const view = render(<Markdown text={'![f](file:///etc/passwd) ![x](javascript:alert(1)) ![d](data:text/html,<script>alert(1)</script>)'} />);
    expect(view.container.querySelector('img')).toBeNull();
    expect(view.container.querySelector('script')).toBeNull();
    expect(imageRequests()).toEqual([]);
    expect(view.container.textContent).toContain('f: this image source is not loaded');
  });

  it('treats Windows drive paths as file paths', () => {
    render(<Markdown text="![a](C:\\tmp\\x.png) ![b](C:/tmp/y.png)" />);
    expect(imageRequests().map((r) => r.path)).toEqual(['C:\\tmp\\x.png', 'C:/tmp/y.png']);
  });

  it('strips non-data sources from raw HTML images', () => {
    const view = render(<Markdown text={`<img src="https://evil.example/a.png" srcset="https://evil.example/b.png 2x"> <img src="${PNG_URI}">`} />);
    const images = view.container.querySelectorAll('img');
    expect(images).toHaveLength(2);
    expect(images[0]?.hasAttribute('src')).toBe(false);
    expect(images[0]?.hasAttribute('srcset')).toBe(false);
    expect(images[1]?.getAttribute('src')).toBe(PNG_URI);
  });

  it('does not re-parse messages without images when an image resolves', () => {
    const plain = render(<Markdown text="plain" />);
    const withImage = render(<Markdown text="![c](/tmp/c.png)" />);
    const node = plain.container.querySelector('.markdown p');
    hostReply(imageRequests()[0]!.requestId, { ok: true, dataUri: PNG_URI });
    expect(plain.container.querySelector('.markdown p')).toBe(node);
    expect(withImage.container.querySelector('img')).not.toBeNull();
  });

  it('evicts the least recently used image once the cache exceeds its size cap', () => {
    const imageChars = 1000;
    setImageCacheMaxChars(Math.floor(imageChars * 2.5));
    const big = (name: string) => ({ ok: true as const, dataUri: `data:image/png;base64,${name.repeat(imageChars)}` });
    for (const name of ['A', 'B', 'C']) {
      const view = render(<Markdown text={`![${name}](/tmp/${name}.png)`} />);
      const request = imageRequests().find((r) => r.path === `/tmp/${name}.png`)!;
      view.unmount();
      hostReply(request.requestId, big(name));
    }
    postMessage.mockClear();
    render(<Markdown text="![C](/tmp/C.png)" />);
    expect(imageRequests()).toEqual([]);
    render(<Markdown text="![A](/tmp/A.png)" />);
    expect(imageRequests().map((r) => r.path)).toEqual(['/tmp/A.png']);
  });

  describe('failures', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('retries a failed read on a render after the retry interval, not before', () => {
      const view = render(<Markdown text="![g](/tmp/g.png)" />);
      hostReply(imageRequests()[0]!.requestId, { ok: false, reason: 'file not found' });
      view.rerender(<Markdown text="![g](/tmp/g.png) a" />);
      expect(imageRequests()).toHaveLength(1);
      vi.advanceTimersByTime(IMAGE_RETRY_INTERVAL_MS + 1);
      view.rerender(<Markdown text="![g](/tmp/g.png) b" />);
      expect(imageRequests()).toHaveLength(2);
    });

    it('re-sends a request whose reply never arrived after the timeout', () => {
      const view = render(<Markdown text="![l](/tmp/l.png)" />);
      vi.advanceTimersByTime(IMAGE_REQUEST_TIMEOUT_MS - 1);
      view.rerender(<Markdown text="![l](/tmp/l.png) a" />);
      expect(imageRequests()).toHaveLength(1);
      vi.advanceTimersByTime(2);
      view.rerender(<Markdown text="![l](/tmp/l.png) b" />);
      expect(imageRequests()).toHaveLength(2);
    });

    it('retries when the failure placeholder is clicked, with an accessible label', () => {
      const view = render(<Markdown text="![g](/tmp/g.png)" />);
      hostReply(imageRequests()[0]!.requestId, { ok: false, reason: 'file not found' });
      const button = view.container.querySelector('[role="button"]')!;
      expect(button.getAttribute('aria-label')).toBe('Retry loading image g');
      fireEvent.click(button);
      expect(imageRequests()).toHaveLength(2);
      hostReply(imageRequests()[1]!.requestId, { ok: true, dataUri: PNG_URI });
      expect(view.container.querySelector('img')?.getAttribute('src')).toBe(PNG_URI);
    });
  });
});
