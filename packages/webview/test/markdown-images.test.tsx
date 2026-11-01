import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Markdown } from '../src/markdown.js';
import { resetImageCache } from '../src/markdown-images.js';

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

describe('markdown images', () => {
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
    expect(view.container.querySelector('a')?.textContent).toBe('logo');
    expect(imageRequests()).toEqual([]);
  });

  it('refuses other schemes and sanitizes script payloads', () => {
    const view = render(<Markdown text={'![f](file:///etc/passwd) ![x](javascript:alert(1)) ![d](data:text/html,<script>alert(1)</script>)'} />);
    expect(view.container.querySelector('img')).toBeNull();
    expect(view.container.querySelector('script')).toBeNull();
    expect(imageRequests()).toEqual([]);
    expect(view.container.textContent).toContain('f: this image source is not loaded');
  });
});
