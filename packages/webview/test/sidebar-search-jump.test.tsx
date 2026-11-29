// B43 increment 4: clicking, or pressing Enter on, a transcript search hit
// posts `openSession` with the record's uuid/cursor as a jump target — the
// wiring the chat panel host and App.tsx (see jump-app.test.tsx) resolve into
// an actual scroll. Results mode itself (increment 3) is covered elsewhere;
// this is only the row's own lead-out, which had no rendered-component test
// before this increment.

import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { SearchHit } from '@sessionplane/protocol';

import { Sidebar } from '../src/sidebar/Sidebar.js';
import type { SidebarHostMessage, SidebarViewMessage } from '../src/sidebar/bridge.js';

const posted: SidebarViewMessage[] = [];

beforeEach(() => {
  posted.length = 0;
  (globalThis as { acquireVsCodeApi?: unknown }).acquireVsCodeApi = () => ({
    postMessage: (message: SidebarViewMessage) => posted.push(message),
  });
});

afterEach(() => {
  cleanup();
});

function push(message: SidebarHostMessage): void {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data: message }));
  });
}

function hit(overrides: Partial<SearchHit> = {}): SearchHit {
  return {
    sessionId: 'a',
    projectPath: '/repos/alpha',
    sessionTitle: 'session a',
    uuid: 'rec-1',
    timestamp: '2026-08-20T00:00:00.000Z',
    field: 'assistant',
    snippet: 'the answer is over there',
    ranges: [[4, 6]],
    cursor: '4096',
    score: 1,
    ...overrides,
  };
}

/** Types a query and presses Enter, the way a person runs a transcript search. */
function search(query: string): void {
  fireEvent.click(document.querySelector('.sidebar-search-open') as HTMLElement);
  const input = document.querySelector('.sidebar-search-input') as HTMLInputElement;
  fireEvent.change(input, { target: { value: query } });
  fireEvent.keyDown(input, { key: 'Enter' });
}

/** The requestId the last searchTranscripts call carried, for echoing an answer back. */
function lastSearchRequestId(): string {
  const message = [...posted]
    .reverse()
    .find((m): m is Extract<SidebarViewMessage, { type: 'searchTranscripts' }> =>
      m.type === 'searchTranscripts',
    );
  if (message === undefined) throw new Error('no searchTranscripts call was posted');
  return message.requestId;
}

function hitRow(): HTMLElement {
  const row = document.querySelector('.sidebar-hit') as HTMLElement | null;
  if (row === null) throw new Error('no hit row rendered');
  return row;
}

describe('a search hit leads to its record (B43 increment 4)', () => {
  it('posts the uuid and cursor as a jump target on click, the core jump path', () => {
    render(<Sidebar />);
    // The status placeholder ("Connecting…") stands in for the whole list
    // until a first sessions push clears it — results mode included.
    push({ type: 'sessions', sessions: [] });
    search('answer');
    push({
      type: 'searchResults',
      requestId: lastSearchRequestId(),
      query: 'answer',
      hits: [hit()],
      stats: { filesScanned: 1, filesTotal: 1, elapsedMs: 5, truncated: false },
    });

    fireEvent.click(hitRow());

    expect(posted).toContainEqual({
      type: 'openSession',
      sessionId: 'a',
      jump: { uuid: 'rec-1', cursor: '4096' },
    });
  });

  it('sends the same jump target from Enter as from a click', () => {
    render(<Sidebar />);
    // The status placeholder ("Connecting…") stands in for the whole list
    // until a first sessions push clears it — results mode included.
    push({ type: 'sessions', sessions: [] });
    search('answer');
    push({
      type: 'searchResults',
      requestId: lastSearchRequestId(),
      query: 'answer',
      hits: [hit()],
      stats: { filesScanned: 1, filesTotal: 1, elapsedMs: 5, truncated: false },
    });

    hitRow().focus();
    fireEvent.keyDown(hitRow(), { key: 'Enter' });

    expect(posted).toContainEqual({
      type: 'openSession',
      sessionId: 'a',
      jump: { uuid: 'rec-1', cursor: '4096' },
    });
  });

  it('opens plainly for a title match, which names no record to jump to', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [] });
    search('session');
    push({
      type: 'searchResults',
      requestId: lastSearchRequestId(),
      query: 'session',
      hits: [hit({ field: 'title', uuid: '', snippet: 'session a', ranges: [] })],
      stats: { filesScanned: 1, filesTotal: 1, elapsedMs: 5, truncated: false },
    });

    fireEvent.click(hitRow());

    const opens = posted.filter((m) => m.type === 'openSession');
    expect(opens).toEqual([{ type: 'openSession', sessionId: 'a' }]);
  });
});
