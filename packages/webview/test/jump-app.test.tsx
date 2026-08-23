// B43 increment 4: jump-to-hit wired into the real App. A `jumpTo` host
// message is what the chat panel host posts once it has resolved a search
// hit's session and forwarded the record's uuid/cursor; the panel itself
// (App.tsx) is what locates the record among loaded rows, pages backward for
// one that is not loaded yet, and marks the row it lands on.

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { ChatItem, Session } from '@vsagent/protocol';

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
  title: 'Jump test',
  status: 'idle',
  liveness: 'cold',
  lastActivityAt: '2026-08-01T00:00:00.000Z',
  transcriptPath: '/tmp/s1.jsonl',
};

function dispatch(message: HostMessage): void {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data: message }));
  });
}

describe('jump to a search hit (B43 increment 4)', () => {
  it('marks the row already loaded, the core jump path, with no paging needed', () => {
    const { container } = render(<App />);
    dispatch({
      type: 'snapshot',
      session,
      items: [
        { kind: 'user', id: 'u1', text: 'first' },
        { kind: 'assistant-text', id: 'a1:0', text: 'the answer is over there' },
        { kind: 'user', id: 'u2', text: 'second' },
      ],
    });
    dispatch({ type: 'jumpTo', uuid: 'a1', cursor: '9999' });
    const row = container.querySelector('.jump-highlight');
    expect(row).not.toBeNull();
    expect(row?.textContent).toContain('the answer is over there');
    // Nothing to page for — the record was already on screen.
    expect(posted.some((m) => m.type === 'loadEarlier')).toBe(false);
  });

  it('pages backward for a record not yet loaded, and marks it once it lands', () => {
    render(<App />);
    dispatch({
      type: 'snapshot',
      session,
      items: [{ kind: 'user', id: 'u-tail', text: 'tail' }],
      earlier: { cursor: '2000' },
    });
    dispatch({ type: 'jumpTo', uuid: 'u-earlier', cursor: '500' });
    // The loaded window has no such record, and there is an earlier cursor —
    // the panel asks for the next page itself, unprompted by a button.
    expect(posted).toContainEqual({ type: 'loadEarlier', cursor: '2000' });
    const earlierItem: ChatItem = { kind: 'user', id: 'u-earlier', text: 'earlier' };
    dispatch({ type: 'earlier', items: [earlierItem] });
    const row = document.querySelector('.jump-highlight');
    expect(row).not.toBeNull();
    expect(row?.textContent).toContain('earlier');
  });

  it('gives up once the loaded window reaches the start of the transcript', () => {
    render(<App />);
    dispatch({
      type: 'snapshot',
      session,
      items: [{ kind: 'user', id: 'u-tail', text: 'tail' }],
      earlier: { cursor: '2000' },
    });
    dispatch({ type: 'jumpTo', uuid: 'nowhere', cursor: '0' });
    expect(posted).toContainEqual({ type: 'loadEarlier', cursor: '2000' });
    // No further earlier cursor: this was the start of the transcript, and
    // the record named was never in it.
    dispatch({ type: 'earlier', items: [{ kind: 'user', id: 'u-other', text: 'other' }] });
    expect(document.querySelector('.jump-highlight')).toBeNull();
    // Having given up, it does not ask for a page that does not exist.
    expect(posted.filter((m) => m.type === 'loadEarlier')).toHaveLength(1);
  });
});
