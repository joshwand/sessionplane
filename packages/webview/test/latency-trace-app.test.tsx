// The composer always sends a UUID clientMessageId; latency marks are posted
// only when the host says tracing is on.

import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { Session } from '@sessionplane/protocol';

import { App } from '../src/App.js';
import type { HostMessage, ViewMessage } from '../src/bridge.js';

const posted: ViewMessage[] = [];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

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
  (globalThis as Record<string, unknown>)['requestAnimationFrame'] = (cb: () => void) => {
    cb();
    return 0;
  };
});

afterEach(() => {
  cleanup();
  posted.length = 0;
});

const session: Session = {
  sessionId: 's1',
  project: { rootPath: '/Users/test/alpha', name: 'alpha' },
  title: 't',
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

function sendOne(traceConfig: boolean | undefined): void {
  const { container } = render(<App />);
  if (traceConfig !== undefined) dispatch({ type: 'traceConfig', latencyTrace: traceConfig });
  dispatch({ type: 'snapshot', session, items: [] });
  const box = container.querySelector('textarea') as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: 'hello' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  dispatch({ type: 'append', item: { kind: 'user', id: 'authoritative-1', text: 'hello' } });
}

describe('send clientMessageId and latency trace', () => {
  it('sends a UUID clientMessageId and no latencyTrace when tracing is off', () => {
    sendOne(undefined);
    const sends = posted.filter((m) => m.type === 'send');
    expect(sends).toHaveLength(1);
    expect((sends[0] as { clientMessageId: string }).clientMessageId).toMatch(UUID);
    expect(posted.some((m) => m.type === 'latencyTrace')).toBe(false);
  });

  it('sends no latencyTrace when the host explicitly disables tracing', () => {
    sendOne(false);
    expect(posted.some((m) => m.type === 'latencyTrace')).toBe(false);
  });

  it('posts one latencyTrace with W0..W3 keyed by the clientMessageId when tracing is on', () => {
    sendOne(true);
    const send = posted.find((m) => m.type === 'send') as { clientMessageId: string };
    const traces = posted.filter((m) => m.type === 'latencyTrace') as Extract<ViewMessage, { type: 'latencyTrace' }>[];
    expect(traces).toHaveLength(1);
    expect(traces[0]?.id).toBe(send.clientMessageId);
    expect(Object.keys(traces[0]?.marks ?? {}).sort()).toEqual(['W0', 'W1', 'W2', 'W3']);
    expect(traces[0]?.appendedItemId).toBe('authoritative-1');
  });
});
