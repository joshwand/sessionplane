import { act, cleanup, fireEvent, render } from '@testing-library/react';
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

function cold(sessionId = 'closed', overrides: Partial<Session> = {}): Session {
  return {
    sessionId,
    project: { rootPath: '/repo', name: 'repo' },
    title: 'Closed session',
    status: 'done',
    liveness: 'cold',
    lastActivityAt: '2026-09-21T00:00:00.000Z',
    transcriptPath: `/tmp/${sessionId}.jsonl`,
    ...overrides,
  };
}

function dispatch(message: HostMessage): void {
  act(() => window.dispatchEvent(new MessageEvent('message', { data: message })));
}

describe('closed-session hydration', () => {
  it('renders recovered context and composer facts without resuming, and rolls a rejected optimistic picker choice back to the latest session truth', () => {
    const { container } = render(<App />);
    dispatch({
      type: 'snapshot',
      session: cold('closed', {
        model: 'claude-sonnet-5',
        permissionMode: 'plan',
        contextUsage: { usedTokens: 42_000, maxTokens: 200_000 },
      }),
      items: [],
    });

    expect(container.querySelector('.metric-context')?.textContent).toBe('42k / 200k · 21% ctx');
    expect(container.querySelector('.context-meter')?.textContent).toBe('42k / 200k · 21%');
    expect((container.querySelector('#model-select') as HTMLSelectElement).value).toBe('claude-sonnet-5');
    expect((container.querySelector('#permission-mode') as HTMLSelectElement).value).toBe('plan');

    fireEvent.change(container.querySelector('#permission-mode') as HTMLSelectElement, {
      target: { value: 'auto' },
    });
    expect(posted).toContainEqual({ type: 'setPermissionMode', mode: 'auto' });
    dispatch({ type: 'session', session: cold('closed', { permissionMode: 'plan' }) });
    expect((container.querySelector('#permission-mode') as HTMLSelectElement).value).toBe('auto');
    // A different authoritative update may arrive before the optimistic RPC
    // refuses. It must become the rollback target without displacing the
    // pending choice on screen.
    dispatch({ type: 'session', session: cold('closed', { permissionMode: 'dontAsk' }) });
    expect((container.querySelector('#permission-mode') as HTMLSelectElement).value).toBe('auto');
    dispatch({ type: 'permissionModeFailed', mode: 'auto', message: 'Session changed elsewhere.' });
    expect((container.querySelector('#permission-mode') as HTMLSelectElement).value).toBe('dontAsk');

    fireEvent.click(container.querySelector('.settings-toggle') as HTMLButtonElement);
    expect(posted).toContainEqual({ type: 'getSettings' });
    dispatch({
      type: 'settings',
      cwd: '/repo',
      entries: [],
      overrides: { model: 'claude-sonnet-5', permissionMode: 'plan' },
    });
    expect(container.querySelector('.settings-group-title')?.textContent).toBe('Session settings');
    expect(container.textContent).toContain('claude-sonnet-5');
  });
});
