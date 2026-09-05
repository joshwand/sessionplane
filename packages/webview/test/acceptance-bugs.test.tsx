import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { ChatItemView } from '../src/blocks.js';
import { SessionProvider } from '../src/provider.js';
import { SessionSearch } from '../src/SessionSearch.js';
import { editedPaths } from '../src/SessionHeader.js';
import type { ChatItem } from '@vsagent/protocol';

const postMessage = vi.fn();
beforeAll(() => { (globalThis as Record<string, unknown>)['acquireVsCodeApi'] = () => ({ postMessage }); });
beforeEach(() => postMessage.mockClear());
afterEach(cleanup);
it('renders all Codex files as diff cards with file navigation', () => {
  const item: ChatItem = { kind: 'tool', id: 'edit', name: 'fileChange', input: { changes: ['raw'] }, status: 'ok', files: [
    { filePath: '/repo/a', structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-before', '+after'] }] },
    { filePath: '/repo/b', diffText: 'new content' },
  ] };
  const view = render(<SessionProvider value="codex"><ChatItemView item={item} /></SessionProvider>);
  expect(view.container.querySelectorAll('.diff-card')).toHaveLength(2);
  expect(view.container.querySelector('.tool-input')).toBeNull();
  expect(view.getByText('+after')).toBeDefined();
  expect(view.getByText('new content')).toBeDefined();
  expect(view.container.querySelector('.open-diff')).toBeNull();
  fireEvent.click(view.getAllByText('open file')[1]!);
  expect(postMessage).toHaveBeenCalledWith({ type: 'openFile', path: '/repo/b' });
  expect([...editedPaths([item])]).toEqual(['/repo/a', '/repo/b']);
});
it('shows a named Codex lane, updates status, and opens the child conversation', () => {
  const item: Extract<ChatItem, { kind: 'subagent' }> = { kind: 'subagent', id: 'activity', agentId: 'child', agentType: 'Codex', description: 'Reviewer', status: 'pending', items: [] };
  const view = render(<SessionProvider value="codex"><ChatItemView item={item} /></SessionProvider>);
  expect(view.getByText('Reviewer')).toBeDefined();
  expect(view.getByText('running')).toBeDefined();
  expect(view.queryByText('Open transcript')).toBeNull();
  fireEvent.click(view.getByText('Open agent conversation'));
  expect(postMessage).toHaveBeenCalledWith({ type: 'openSession', sessionId: 'child' });
  view.rerender(<SessionProvider value="codex"><ChatItemView item={{ ...item, status: 'ok' }} /></SessionProvider>);
  expect(view.getByText('completed')).toBeDefined();
});
it('searches, ignores stale responses, reports partial results, and jumps to a match', () => {
  const jump = vi.fn();
  const view = render(<SessionSearch onJump={jump} />);
  fireEvent.click(view.getByText('Search this session'));
  fireEvent.change(view.getByLabelText('Search session messages'), { target: { value: 'needle' } });
  fireEvent.click(view.getByText('Search', { exact: true }));
  const { requestId } = postMessage.mock.calls.at(-1)![0];
  expect(postMessage).toHaveBeenLastCalledWith({ type: 'searchSession', query: 'needle', requestId });
  act(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'sessionSearchError', requestId: requestId - 1, message: 'stale' } })));
  expect(view.queryByText('stale')).toBeNull();
  act(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'sessionSearchResult', requestId, result: {
    hits: [{ uuid: 'old-message', snippet: 'needle here', field: 'assistant' }], stats: { truncated: true }, warnings: ['Some history unavailable'],
  } } })));
  expect(view.getByText('1 results (partial results)')).toBeDefined();
  expect(view.getByRole('alert').textContent).toBe('Some history unavailable');
  fireEvent.click(view.getByText(/needle here/));
  expect(jump).toHaveBeenCalledWith('old-message');
});
