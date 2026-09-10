import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { HostMessage } from '../src/bridge.js';
import { App } from '../src/App.js';

beforeAll(() => {
  (globalThis as Record<string, unknown>)['acquireVsCodeApi'] = () => ({ postMessage: () => undefined });
  (globalThis as Record<string, unknown>)['ResizeObserver'] ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 800 });
});

afterEach(cleanup);

function dispatch(message: HostMessage): void {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data: message }));
  });
}

function start(): HTMLElement {
  const { container } = render(<App />);
  dispatch({
    type: 'snapshot',
    session: {
      sessionId: 's1', project: { rootPath: '/tmp', name: 'tmp' }, title: 'Streaming typography',
      status: 'running', liveness: 'attached', lastActivityAt: '2026-09-10T00:00:00.000Z',
    },
    items: [],
  });
  return container;
}

describe('streaming response typography', () => {
  it('uses the completed assistant item class once Markdown starts streaming', () => {
    const container = start();
    dispatch({ type: 'delta', channel: 'text', textDelta: 'A live **answer**' });

    expect(container.querySelector('.live-item.assistant')?.textContent).toContain('A live answer');
  });

  it('keeps a thinking-only stream out of the assistant prose style', () => {
    const container = start();
    dispatch({ type: 'delta', channel: 'thinking', textDelta: 'Reasoning…' });

    expect(container.querySelector('.live-item.assistant')).toBeNull();
    expect(container.querySelector('.live-thinking')?.textContent).toBe('Reasoning…');
  });
});
