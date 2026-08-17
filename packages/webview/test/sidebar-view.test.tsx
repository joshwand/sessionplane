// The sidebar view end to end inside jsdom: the ready handshake it opens with,
// what it renders as the host pushes state, and what a row click posts back.

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Session } from '@vsagent/protocol';

import { Sidebar } from '../src/sidebar/Sidebar.js';
import type { SidebarHostMessage, SidebarViewMessage } from '../src/sidebar/bridge.js';

const posted: SidebarViewMessage[] = [];

beforeEach(() => {
  posted.length = 0;
  // The bridge caches the handle it acquires, so this must be in place before
  // the first render of the suite.
  (globalThis as { acquireVsCodeApi?: unknown }).acquireVsCodeApi = () => ({
    postMessage: (message: SidebarViewMessage) => posted.push(message),
  });
});

afterEach(cleanup);

const DAY_MS = 86_400_000;

/**
 * Last active days ago, so the fixture sits in its project group only: a
 * session active today is deliberately listed twice, under Today as well, and
 * a duplicated title would make every text query here ambiguous.
 */
function session(sessionId: string, overrides: Partial<Session> = {}): Session {
  return {
    sessionId,
    project: { rootPath: '/repos/alpha', name: 'alpha' },
    title: `session ${sessionId}`,
    status: 'running',
    liveness: 'live',
    lastActivityAt: new Date(Date.now() - 3 * DAY_MS).toISOString(),
    transcriptPath: `/transcripts/${sessionId}.jsonl`,
    ...overrides,
  };
}

/** Delivers one host push the way the extension host's postMessage does. */
function push(message: SidebarHostMessage): void {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data: message }));
  });
}

describe('Sidebar', () => {
  it('opens with the ready handshake, so the host pushes what it already holds', () => {
    render(<Sidebar />);
    expect(posted).toEqual([{ type: 'ready' }]);
  });

  it('shows the connecting state before the host has answered', () => {
    render(<Sidebar />);
    expect(screen.getByText('Connecting to daemon…')).toBeDefined();
  });

  it('renders the reconnecting state in place of the list', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    expect(screen.queryByText('session a')).not.toBeNull();

    push({ type: 'status', text: 'Reconnecting to daemon…' });
    expect(screen.getByText('Reconnecting to daemon…')).toBeDefined();
    expect(screen.queryByText('session a')).toBeNull();
  });

  it('renders the missing-bundle state', () => {
    render(<Sidebar />);
    push({ type: 'status', text: 'daemon bundle missing — run pnpm build' });
    expect(screen.getByText('daemon bundle missing — run pnpm build')).toBeDefined();
  });

  it('renders the pushed sessions under their project, and takes upserts on top', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    expect(screen.getByText('alpha')).toBeDefined();
    expect(screen.getByText('session a')).toBeDefined();

    push({ type: 'sessionUpsert', session: session('b') });
    expect(screen.getByText('session b')).toBeDefined();

    push({ type: 'sessionUpsert', session: session('a', { title: 'renamed' }) });
    expect(screen.queryByText('session a')).toBeNull();
    expect(screen.getByText('renamed')).toBeDefined();
  });

  it('asks the host to open the session behind a clicked row', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    posted.length = 0;

    fireEvent.click(screen.getByText('session a'));
    expect(posted).toEqual([{ type: 'openSession', sessionId: 'a' }]);
  });

  it('re-renders against a scope the host pushes', () => {
    render(<Sidebar />);
    push({ type: 'workspaceRoots', roots: ['/repos/beta'] });
    push({ type: 'sessions', sessions: [session('a')] });
    expect(screen.queryByText('session a')).not.toBeNull();

    push({ type: 'scope', scope: 'workspace' });
    expect(screen.queryByText('session a')).toBeNull();
  });
});
