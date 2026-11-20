import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Markdown } from '../src/markdown.js';
import { resetPathCache } from '../src/markdown-paths.js';

const postMessage = vi.fn();
beforeAll(() => {
  (globalThis as Record<string, unknown>)['acquireVsCodeApi'] = () => ({ postMessage });
});
beforeEach(() => {
  postMessage.mockClear();
  resetPathCache();
});
afterEach(cleanup);

function requests(): { requestId: string; paths: string[] }[] {
  return postMessage.mock.calls.map((c) => c[0]).filter((m) => m.type === 'resolvePaths');
}

function reply(requestId: string, resolved: Record<string, string>): void {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'pathsResolved', requestId, resolved } }));
  });
}

it('linkifies a prose path and an inline code path after a positive reply', () => {
  const view = render(<Markdown text={'See src/app.ts, and `lib/util.ts` too.'} />);
  const [req] = requests();
  expect([...req!.paths].sort()).toEqual(['lib/util.ts', 'src/app.ts']);
  expect(view.container.querySelector('a')).toBeNull();
  reply(req!.requestId, { 'src/app.ts': '/proj/src/app.ts', 'lib/util.ts': '/proj/lib/util.ts' });
  const anchors = [...view.container.querySelectorAll('a')];
  expect(anchors.map((a) => a.getAttribute('href'))).toEqual(['/proj/src/app.ts', '/proj/lib/util.ts']);
  expect(anchors[0]?.textContent).toBe('src/app.ts');
  expect(view.container.querySelector('a > code')?.textContent).toBe('lib/util.ts');
  expect(view.container.textContent).toContain('See src/app.ts, and');
});

it('leaves a missing path as plain text', () => {
  const view = render(<Markdown text={'Look at nope/file.ts now'} />);
  reply(requests()[0]!.requestId, {});
  expect(view.container.querySelector('a')).toBeNull();
});

it('does not touch existing links or fenced code', () => {
  const view = render(<Markdown text={'[src/app.ts](https://example.com) and\n\n```\nlib/util.ts\n```\n'} />);
  expect(requests()).toHaveLength(0);
  expect(view.container.querySelectorAll('a')).toHaveLength(1);
});

it('opens a :line:col suffix at that line using the resolved absolute path', () => {
  const view = render(<Markdown text={'See docs/notes/x.md:12:4 please'} />);
  const [req] = requests();
  expect(req?.paths).toEqual(["docs/notes/x.md"]);
  reply(req!.requestId, { "docs/notes/x.md": '/proj/docs/My Notes/x.md' });
  const anchor = view.container.querySelector('a')!;
  expect(anchor.getAttribute('href')).toBe('/proj/docs/My%20Notes/x.md:12:4');
  postMessage.mockClear();
  fireEvent.click(anchor);
  expect(postMessage).toHaveBeenCalledWith({ type: 'openFile', path: '/proj/docs/My Notes/x.md', line: 12 });
});

it('uses the absolute path from the reply for a relative candidate with a line', () => {
  const view = render(<Markdown text={'Fix `src/app.ts:7`.'} />);
  reply(requests()[0]!.requestId, { 'src/app.ts': '/proj/src/app.ts' });
  expect(view.container.querySelector('a')?.getAttribute('href')).toBe('/proj/src/app.ts:7');
});

it('does not treat URLs as paths', () => {
  render(<Markdown text={'Go to https://example.com/a/b.ts now'} />);
  expect(requests()).toHaveLength(0);
});

it('requests each candidate once across re-renders', () => {
  const view = render(<Markdown text={'See src/app.ts'} />);
  view.rerender(<Markdown text={'See src/app.ts'} />);
  view.rerender(<Markdown text={'See src/app.ts again, and src/app.ts'} />);
  expect(requests()).toHaveLength(1);
  reply(requests()[0]!.requestId, { 'src/app.ts': '/proj/src/app.ts' });
  render(<Markdown text={'Also src/app.ts'} />);
  expect(requests()).toHaveLength(1);
});
