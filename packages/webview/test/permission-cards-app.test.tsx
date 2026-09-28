import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { Session } from '@vsagent/protocol';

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
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 800 });
});

afterEach(() => {
  cleanup();
  posted.length = 0;
});

function session(overrides: Partial<Session> = {}): Session {
  return {
    sessionId: 's1',
    project: { rootPath: '/repo', name: 'repo' },
    title: 'Session',
    status: 'running',
    liveness: 'attached',
    lastActivityAt: '2026-09-28T00:00:00.000Z',
    transcriptPath: '/tmp/s1.jsonl',
    ...overrides,
  };
}

function dispatch(message: HostMessage): void {
  act(() => window.dispatchEvent(new MessageEvent('message', { data: message })));
}

describe('permission card reconciliation', () => {
  it('replaces pending permissions from a resubscribe snapshot instead of appending', () => {
    render(<App />);
    dispatch({ type: 'snapshot', session: session(), items: [] });
    dispatch({ type: 'permission', requestId: 'r1', toolName: 'Bash', input: { command: 'ls' } });
    expect(screen.getByText('Waiting on you')).toBeTruthy();

    // A reconnect's snapshot carries the daemon's authoritative pending set.
    // An empty list here means the daemon resolved everything while this
    // client was disconnected, so the stale card must not survive the resync.
    dispatch({ type: 'snapshot', session: session(), items: [], pendingPermissions: [] });
    expect(screen.queryByText('Waiting on you')).toBeNull();

    // A different pending request in the resync snapshot replaces, not adds.
    dispatch({
      type: 'snapshot',
      session: session(),
      items: [],
      pendingPermissions: [{ requestId: 'r2', toolName: 'Write', input: { path: 'a.ts' } }],
    });
    expect(screen.getByText('Waiting on you')).toBeTruthy();
    expect(screen.getByText(/Write/)).toBeTruthy();
  });

  it('drops the card once the session reports idle, done, or error, even without a permissionResolved broadcast', () => {
    render(<App />);
    dispatch({ type: 'snapshot', session: session(), items: [] });
    dispatch({ type: 'permission', requestId: 'r1', toolName: 'AskUserQuestion', input: {} });
    expect(screen.getByText('Waiting on you')).toBeTruthy();

    dispatch({ type: 'session', session: session({ status: 'error' }) });
    expect(screen.queryByText('Waiting on you')).toBeNull();
  });

  it('keeps pending permission cards when snapshot omits pendingPermissions (older daemon)', () => {
    render(<App />);
    dispatch({ type: 'snapshot', session: session(), items: [] });
    dispatch({ type: 'permission', requestId: 'r1', toolName: 'Bash', input: { command: 'ls' } });
    expect(screen.getByText('Waiting on you')).toBeTruthy();

    // A snapshot from an older daemon without pendingPermissions field arrives
    // while the session is still running. The card should remain.
    dispatch({ type: 'snapshot', session: session(), items: [] });
    expect(screen.getByText('Waiting on you')).toBeTruthy();
  });
});
