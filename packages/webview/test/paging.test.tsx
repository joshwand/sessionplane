// Backward paging in the chat view: the Load earlier button posts loadEarlier,
// and an 'earlier' host message prepends items without duplicate keys.

import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { ChatItem, Session } from '@vsagent/protocol';

import { App } from '../src/App.js';
import type { HostMessage, ViewMessage } from '../src/bridge.js';

const posted: ViewMessage[] = [];

beforeAll(() => {
  // The webview API and layout plumbing jsdom lacks: a postMessage recorder,
  // a no-op ResizeObserver, and a non-zero viewport rect so the virtualizer
  // renders rows.
  (globalThis as Record<string, unknown>)['acquireVsCodeApi'] = () => ({
    postMessage: (message: ViewMessage) => posted.push(message),
  });
  (globalThis as Record<string, unknown>)['ResizeObserver'] ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  // The virtualizer sizes its viewport and rows from offsetWidth/offsetHeight,
  // which jsdom always reports as 0; give every element a fixed size.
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
  title: 'Paging test',
  status: 'idle',
  liveness: 'cold',
  lastActivityAt: '2026-08-01T00:00:00.000Z',
  transcriptPath: '/tmp/s1.jsonl',
};

function userItem(id: string, text: string): ChatItem {
  return { kind: 'user', id, text };
}

function dispatch(message: HostMessage): void {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data: message }));
  });
}

describe('backward paging UI', () => {
  it('shows Load earlier only when the snapshot carries a cursor', () => {
    const { queryByText, rerender, unmount } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [userItem('u1', 'hello one')] });
    expect(queryByText(/Load earlier/)).toBeNull();
    unmount();
    void rerender;

    const { queryByText: query2 } = render(<App />);
    dispatch({
      type: 'snapshot',
      session,
      items: [userItem('u1', 'hello one')],
      earlier: { cursor: '4096' },
    });
    expect(query2(/Load earlier/)).not.toBeNull();
  });

  it('clicking the button posts loadEarlier with the cursor', () => {
    const { getByText } = render(<App />);
    dispatch({
      type: 'snapshot',
      session,
      items: [userItem('u2', 'latest prompt')],
      earlier: { cursor: '4096' },
    });
    fireEvent.click(getByText('Load earlier messages'));
    expect(posted).toContainEqual({ type: 'loadEarlier', cursor: '4096' });
    // The click flips the button into its loading state until the page lands.
    expect(getByText('Loading earlier messages…')).toBeDefined();
  });

  it('an earlier message prepends items without duplicate keys and updates the cursor', () => {
    const consoleError = vi.spyOn(console, 'error');
    const { getByText, queryAllByText, queryByText } = render(<App />);
    dispatch({
      type: 'snapshot',
      session,
      items: [userItem('u3', 'newest prompt')],
      earlier: { cursor: '4096' },
    });
    fireEvent.click(getByText('Load earlier messages'));
    dispatch({
      type: 'earlier',
      items: [userItem('u1', 'oldest prompt'), userItem('u2', 'middle prompt')],
      earlier: { cursor: '1024' },
    });

    // Prepended items render exactly once each, alongside the snapshot item.
    expect(queryAllByText('oldest prompt').length).toBe(1);
    expect(queryAllByText('middle prompt').length).toBe(1);
    expect(queryAllByText('newest prompt').length).toBe(1);
    // React logs an error for colliding virtualizer keys; there must be none.
    const keyWarnings = consoleError.mock.calls.filter((call) =>
      String(call[0]).includes('same key'),
    );
    expect(keyWarnings).toEqual([]);

    // A further page exhausts the transcript: no cursor, button disappears.
    fireEvent.click(getByText('Load earlier messages'));
    dispatch({ type: 'earlier', items: [userItem('u0', 'first ever prompt')] });
    expect(queryAllByText('first ever prompt').length).toBe(1);
    expect(queryByText(/Load earlier/)).toBeNull();
    consoleError.mockRestore();
  });

  it('an empty earlier page (error retry) keeps the button and a later prepend still works', () => {
    const { getByText, queryAllByText } = render(<App />);
    dispatch({
      type: 'snapshot',
      session,
      items: [userItem('u9', 'current prompt')],
      earlier: { cursor: '4096' },
    });

    // The extension's failure path reposts the same cursor with no items;
    // the button must survive and leave loading state for a retry.
    fireEvent.click(getByText('Load earlier messages'));
    dispatch({ type: 'earlier', items: [], earlier: { cursor: '4096' } });
    expect(getByText('Load earlier messages')).toBeDefined();
    expect(queryAllByText('current prompt').length).toBe(1);

    // The retry succeeds; the real page prepends normally.
    fireEvent.click(getByText('Load earlier messages'));
    dispatch({
      type: 'earlier',
      items: [userItem('u8', 'recovered prompt')],
      earlier: { cursor: '1024' },
    });
    expect(queryAllByText('recovered prompt').length).toBe(1);
    expect(queryAllByText('current prompt').length).toBe(1);
    expect(getByText('Load earlier messages')).toBeDefined();
  });
});
