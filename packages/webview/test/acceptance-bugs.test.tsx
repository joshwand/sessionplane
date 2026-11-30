import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { ChatItemView } from '../src/blocks.js';
import { SessionProvider } from '../src/provider.js';
import { DelegationProvider } from '../src/delegation.js';
import { editedPaths } from '../src/SessionHeader.js';
import type { ChatItem } from '@sessionplane/protocol';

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
it('renders hydrated Codex child content, stats, follow, and styled navigation', () => {
  const item: Extract<ChatItem, { kind: 'subagent' }> = {
    kind: 'subagent', id: 'activity', agentId: 'child', agentType: 'reviewer', description: 'Inspect cards', status: 'pending',
    summary: { stepCount: 1, toolNames: ['commandExecution'], status: 'ok' },
    items: [{ kind: 'assistant-text', id: 'answer', text: 'Inline child answer' }],
  };
  const view = render(<SessionProvider value="codex"><DelegationProvider value={{
    tasks: [], transcripts: {}, requestTranscript: vi.fn(), stopTask: vi.fn(),
  }}><ChatItemView item={item} /></DelegationProvider></SessionProvider>);
  expect(view.getByText('Inline child answer')).toBeDefined();
  expect(view.getByText('1 step')).toBeDefined();
  expect(view.getByText('Follow output')).toBeDefined();
  expect(view.getByText('Open agent conversation').className).toContain('delegation-control');
  view.rerender(<SessionProvider value="codex"><DelegationProvider value={{ tasks: [], transcripts: {}, requestTranscript: vi.fn(), stopTask: vi.fn() }}><ChatItemView item={{ ...item, status: 'ok' }} /></DelegationProvider></SessionProvider>);
  expect(view.getByText('completed')).toBeDefined();
});
it('does not let a stale Codex task row override a completed child item', () => {
  const item: Extract<ChatItem, { kind: 'subagent' }> = { kind: 'subagent', id: 'activity', agentId: 'child', agentType: 'Codex', description: 'done', status: 'ok', items: [] };
  const view = render(<SessionProvider value="codex"><DelegationProvider value={{
    tasks: [{ taskId: 'child', kind: 'subagent', label: 'done', state: 'running' }], transcripts: {}, requestTranscript: vi.fn(), stopTask: vi.fn(),
  }}><ChatItemView item={item} /></DelegationProvider></SessionProvider>);
  expect(view.getByText('completed')).toBeDefined();
  expect(view.queryByText('Follow output')).toBeNull();
});
