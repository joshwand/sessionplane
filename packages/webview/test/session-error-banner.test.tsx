// B13: a failed run has to say what failed. The daemon puts the substrate's
// text on the session record as statusDetail; the chat panel is where the user
// reads it.

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { Session } from '@sessionplane/protocol';

import { App } from '../src/App.js';
import type { HostMessage, ViewMessage } from '../src/bridge.js';

beforeAll(() => {
  (globalThis as Record<string, unknown>)['acquireVsCodeApi'] = () => ({
    postMessage: (_message: ViewMessage) => undefined,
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

afterEach(cleanup);

const FAILURE = 'Error: SDK transport closed unexpectedly (code 1)';

const baseSession: Session = {
  sessionId: 's1',
  project: { rootPath: '/Users/test/alpha', name: 'alpha' },
  title: 'Error banner test',
  status: 'idle',
  liveness: 'attached',
  lastActivityAt: '2026-08-01T00:00:00.000Z',
  transcriptPath: '/tmp/s1.jsonl',
};

function dispatch(message: HostMessage): void {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data: message }));
  });
}

function banner(container: HTMLElement): string | undefined {
  return container.querySelector('.session-error')?.textContent ?? undefined;
}

describe('session error banner', () => {
  it('shows the daemon\'s reason for a failed run and clears it when the session is driven again', () => {
    const { container } = render(<App />);
    dispatch({ type: 'session', session: baseSession });
    expect(banner(container)).toBeUndefined();

    dispatch({
      type: 'session',
      session: { ...baseSession, status: 'error', statusDetail: FAILURE },
    });
    expect(banner(container)).toContain(FAILURE);

    // The daemon drops statusDetail once the session is driven again.
    dispatch({ type: 'session', session: { ...baseSession, status: 'running' } });
    expect(banner(container)).toBeUndefined();
  });

  it('shows the reason even after the failed runner detached and the status went cold', () => {
    const { container } = render(<App />);
    dispatch({
      type: 'session',
      session: { ...baseSession, status: 'unknown', liveness: 'cold', statusDetail: FAILURE },
    });
    expect(banner(container)).toContain(FAILURE);
  });
});
