// B43 increment 5: the results header's field toggles. Tool output and
// thinking blocks are what they widen the search into, alongside the
// defaults (title, prompt text, assistant text, tool inputs); a press
// re-runs the search in place, the way a scope-chip press does. See
// sidebar-search-jump.test.tsx for the increment-4 precedent this mirrors.

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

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

/** Types a query and presses Enter, the way a person runs a transcript search. */
function search(query: string): void {
  fireEvent.click(document.querySelector('.sidebar-search-open') as HTMLElement);
  const input = document.querySelector('.sidebar-search-input') as HTMLInputElement;
  fireEvent.change(input, { target: { value: query } });
  fireEvent.keyDown(input, { key: 'Enter' });
}

function searchTranscriptsMessages(): Extract<SidebarViewMessage, { type: 'searchTranscripts' }>[] {
  return posted.filter(
    (m): m is Extract<SidebarViewMessage, { type: 'searchTranscripts' }> =>
      m.type === 'searchTranscripts',
  );
}

function lastSearchRequestId(): string {
  const message = searchTranscriptsMessages().at(-1);
  if (message === undefined) throw new Error('no searchTranscripts call was posted');
  return message.requestId;
}

function fieldsGroup(): HTMLElement | null {
  return document.querySelector('.sidebar-search-fields');
}

function toggleButton(label: string): HTMLElement {
  const button = screen.getByRole('button', { name: label });
  return button;
}

describe('search field toggles (B43 increment 5)', () => {
  it('are absent from the plain session list', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [] });
    expect(fieldsGroup()).toBeNull();
  });

  it('appear once a search has results, thinking on and tool output off by default', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [] });
    search('answer');
    push({
      type: 'searchResults',
      requestId: lastSearchRequestId(),
      query: 'answer',
      hits: [],
      stats: { filesScanned: 1, filesTotal: 1, elapsedMs: 5, truncated: false },
    });

    expect(fieldsGroup()).not.toBeNull();
    expect(toggleButton('Thinking').getAttribute('aria-pressed')).toBe('true');
    expect(toggleButton('Tool output').getAttribute('aria-pressed')).toBe('false');
  });

  it('a press re-runs the search with the flipped toggle, everything else held', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [] });
    search('answer');
    push({
      type: 'searchResults',
      requestId: lastSearchRequestId(),
      query: 'answer',
      hits: [],
      stats: { filesScanned: 1, filesTotal: 1, elapsedMs: 5, truncated: false },
    });
    const before = searchTranscriptsMessages().length;

    fireEvent.click(toggleButton('Tool output'));

    const calls = searchTranscriptsMessages();
    expect(calls).toHaveLength(before + 1);
    const last = calls.at(-1);
    expect(last?.query).toBe('answer');
    expect(last?.fields).toEqual({ toolOutputs: true, thinking: true });
    expect(toggleButton('Tool output').getAttribute('aria-pressed')).toBe('true');
  });

  it('has no toggle to press before the first search, so typing alone posts nothing', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [] });
    // The toggles only render in results mode, so there is no control here to
    // press at all — confirmed by asserting the group stays absent through
    // opening the field and typing. What the toggles default to before they
    // are ever touched is covered by the next test instead: the first search
    // that could run carries whatever the header's toggles are already set to.
    fireEvent.click(document.querySelector('.sidebar-search-open') as HTMLElement);
    const input = document.querySelector('.sidebar-search-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'answer' } });
    expect(fieldsGroup()).toBeNull();
    expect(searchTranscriptsMessages()).toHaveLength(0);
  });

  it('the first search, before any toggle is touched, carries the default fields', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [] });
    search('answer');

    const last = searchTranscriptsMessages().at(-1);
    expect(last?.fields).toEqual({ toolOutputs: false, thinking: true });
  });

  it('a toggle set during one search survives leaving and re-entering results mode', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [] });
    search('answer');
    push({
      type: 'searchResults',
      requestId: lastSearchRequestId(),
      query: 'answer',
      hits: [],
      stats: { filesScanned: 1, filesTotal: 1, elapsedMs: 5, truncated: false },
    });
    fireEvent.click(toggleButton('Tool output'));
    push({
      type: 'searchResults',
      requestId: lastSearchRequestId(),
      query: 'answer',
      hits: [],
      stats: { filesScanned: 1, filesTotal: 1, elapsedMs: 5, truncated: false },
    });

    // Escape once: back to the list, but the field stays open with its text —
    // a second Escape is what closes it (see the "Sidebar search" describe
    // block above). Enter from there runs the search again.
    const input = document.querySelector('.sidebar-search-input') as HTMLInputElement;
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.keyDown(input, { key: 'Enter' });

    const last = searchTranscriptsMessages().at(-1);
    expect(last?.fields).toEqual({ toolOutputs: true, thinking: true });
  });
});
