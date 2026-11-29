// The plan card wired into the real App (D11). The card's collapse rule is
// derived at the App level and handed down a context, so the unit tests over
// `openTodoIds` and `PlanCard` can both pass while the wiring between them is
// missing. These render the actual App and drive it with host messages.

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { ChatItem, Session, TodoEntry } from '@sessionplane/protocol';

import { App } from '../src/App.js';
import type { HostMessage, ViewMessage } from '../src/bridge.js';

const posted: ViewMessage[] = [];

beforeAll(() => {
  (globalThis as Record<string, unknown>)['acquireVsCodeApi'] = () => ({
    postMessage: (message: ViewMessage) => posted.push(message),
  });
  (globalThis as Record<string, unknown>)['ResizeObserver'] ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  // The virtualizer sizes itself from offsetWidth/offsetHeight, which jsdom
  // always reports as 0; without a viewport it renders no rows at all.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => 600,
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get: () => 800,
  });
});

afterEach(() => {
  cleanup();
  posted.length = 0;
});

const session: Session = {
  sessionId: 's1',
  project: { rootPath: '/Users/test/alpha', name: 'alpha' },
  title: 'Plan card test',
  status: 'running',
  liveness: 'warm',
  lastActivityAt: '2026-08-13T00:00:00.000Z',
  transcriptPath: '/tmp/s1.jsonl',
};

function entries(done: number, total: number): TodoEntry[] {
  return Array.from({ length: total }, (_, i) => ({
    content: `step ${i}`,
    activeForm: `doing step ${i}`,
    status: i < done ? ('completed' as const) : i === done ? ('in_progress' as const) : ('pending' as const),
  }));
}

function todoItem(id: string, done: number, total: number): ChatItem {
  return { kind: 'todo', id, entries: entries(done, total) };
}

function dispatch(message: HostMessage): void {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data: message }));
  });
}

describe('the plan card in the running App', () => {
  it('draws the only checklist as an open card with its count', () => {
    const { container } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [todoItem('p1', 1, 4)] });

    expect(container.querySelectorAll('.plan-checklist-items')).toHaveLength(1);
    expect(container.querySelector('.plan-checklist-count')?.textContent).toBe('1 of 4 done');
    expect(container.querySelectorAll('.plan-entry')).toHaveLength(4);
  });

  it('collapses the previous card and opens the new one as the turn writes it', () => {
    const { container } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [todoItem('p1', 1, 4)] });
    dispatch({ type: 'append', item: todoItem('p2', 2, 4) });

    // One open checklist, and the revision behind it reduced to its line.
    expect(container.querySelectorAll('.plan-checklist-items')).toHaveLength(1);
    expect(container.querySelector('.plan-checklist-count')?.textContent).toBe('2 of 4 done');
    const collapsed = [...container.querySelectorAll('.plan-superseded')].map((n) => n.textContent);
    expect(collapsed).toEqual(['Plan updated · 1 of 4 done']);
  });

  it('keeps exactly one card open across a run of revisions', () => {
    const { container } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [todoItem('p1', 0, 3)] });
    dispatch({ type: 'append', item: todoItem('p2', 1, 3) });
    dispatch({ type: 'append', item: todoItem('p3', 2, 3) });
    dispatch({ type: 'append', item: todoItem('p4', 3, 3) });

    expect(container.querySelectorAll('.plan-checklist-items')).toHaveLength(1);
    expect(container.querySelector('.plan-checklist-count')?.textContent).toBe('3 of 3 done');
    expect(container.querySelectorAll('.plan-superseded')).toHaveLength(3);
  });

  it('retires the open card when the substrate clears its checklist', () => {
    const { container } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [todoItem('p1', 1, 4)] });
    dispatch({ type: 'append', item: { kind: 'todo', id: 'p2', entries: [] } });

    // No list is in force any more, and nothing still claims one is.
    expect(container.querySelectorAll('.plan-checklist-items')).toHaveLength(0);
    const lines = [...container.querySelectorAll('.plan-superseded')].map((n) => n.textContent);
    expect(lines).toEqual(['Plan updated · 1 of 4 done', 'Plan cleared']);
  });

  it('takes no room in a conversation that never wrote a checklist', () => {
    const { container } = render(<App />);
    dispatch({
      type: 'snapshot',
      session,
      items: [
        { kind: 'user', id: 'u1', text: 'go' },
        { kind: 'assistant-text', id: 'a1', text: 'done' },
      ],
    });

    expect(container.querySelectorAll('.plan-checklist')).toHaveLength(0);
    expect(container.querySelectorAll('.plan-superseded')).toHaveLength(0);
  });

  it('reopens the right card when an earlier page is prepended above it', () => {
    const { container } = render(<App />);
    dispatch({
      type: 'snapshot',
      session,
      items: [todoItem('new-1', 3, 4)],
      earlier: { cursor: '4096' },
    });
    dispatch({
      type: 'earlier',
      items: [todoItem('old-1', 0, 4), todoItem('old-2', 1, 4)],
    });

    // The prepended page is older, so the card already on screen stays current.
    expect(container.querySelector('.plan-checklist-count')?.textContent).toBe('3 of 4 done');
    expect(container.querySelectorAll('.plan-checklist-items')).toHaveLength(1);
    expect(container.querySelectorAll('.plan-superseded')).toHaveLength(2);
  });
});
