import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Markdown } from '../src/markdown.js';

const postMessage = vi.fn();
beforeAll(() => {
  (globalThis as Record<string, unknown>)['acquireVsCodeApi'] = () => ({ postMessage });
});
beforeEach(() => postMessage.mockClear());
afterEach(cleanup);

it.each([
  ['/Users/dev/docs/codex-acceptance.md:42', '/Users/dev/docs/codex-acceptance.md', 42],
  ['/tmp/readme.md', '/tmp/readme.md', undefined],
  ['/tmp/My%20Project/readme.md:3', '/tmp/My Project/readme.md', 3],
  ['/tmp/readme.md#L12', '/tmp/readme.md', 12],
  ['/tmp/100%.md', '/tmp/100%.md', undefined],
  ['/tmp/name%3A42', '/tmp/name:42', undefined],
])('opens %s through the editor bridge', (href, path, line) => {
  const view = render(<Markdown text={`[**checklist**](<${href}>)`} />);
  const click = new MouseEvent('click', { bubbles: true, cancelable: true });
  fireEvent(view.getByText('checklist'), click);
  expect(click.defaultPrevented).toBe(true);
  expect(postMessage).toHaveBeenCalledTimes(1);
  expect(postMessage).toHaveBeenCalledWith({ type: 'openFile', path, ...(line === undefined ? {} : { line }) });
});

it.each(['https://example.com/docs:42', '//example.com/docs', 'mailto:user@example.invalid', '#section'])('does not intercept %s as a local file', (href) => {
  const view = render(<Markdown text={`[website](${href})`} />);
  // Prevent jsdom navigation after checking the Markdown handler's behavior.
  let intercepted: boolean | undefined;
  view.container.addEventListener('click', (event) => {
    intercepted = event.defaultPrevented;
    event.preventDefault();
  });
  fireEvent.click(view.getByText('website'));
  expect(intercepted).toBe(false);
  expect(postMessage).not.toHaveBeenCalled();
});

it('preserves sanitization of unsafe links and HTML', () => {
  const view = render(<Markdown text={'<a href="javascript:alert(1)">unsafe</a><img src="x" onerror="alert(1)"><script>alert(1)</script>'} />);
  expect(view.getByText('unsafe').getAttribute('href')).toBeNull();
  expect(view.container.querySelector('[onerror], script')).toBeNull();
  fireEvent.click(view.getByText('unsafe'));
  expect(postMessage).not.toHaveBeenCalled();
});
