// The queue as the user drives it: composer submits while a turn runs, the
// queue stack renders, and the drain rules hold end to end through App's
// session.updated handling.

import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { Session, SessionStatus } from '@vsagent/protocol';

import { App } from '../src/App.js';
import type { HostMessage, ViewMessage } from '../src/bridge.js';
import { queuePreview } from '../src/MessageQueue.js';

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

const baseSession: Session = {
  sessionId: 's1',
  project: { rootPath: '/Users/test/alpha', name: 'alpha' },
  title: 'Queue test',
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

function setStatus(status: SessionStatus): void {
  dispatch({ type: 'session', session: { ...baseSession, status } });
}

function sends(): string[] {
  return posted.filter((m) => m.type === 'send').map((m) => (m as { text: string }).text);
}

function type(container: HTMLElement, text: string): void {
  const textarea = container.querySelector('textarea');
  expect(textarea).not.toBeNull();
  fireEvent.change(textarea!, { target: { value: text } });
  fireEvent.keyDown(textarea!, { key: 'Enter' });
}

function startRunning(status: SessionStatus = 'running'): HTMLElement {
  const { container } = render(<App />);
  dispatch({ type: 'snapshot', session: { ...baseSession, status }, items: [] });
  return container;
}

describe('composer queueing', () => {
  it('sends straight through when the session is idle', () => {
    const container = startRunning('idle');
    type(container, 'hello');
    expect(sends()).toEqual(['hello']);
    expect(container.querySelector('.message-queue')).toBeNull();
  });

  it('queues instead of sending while a turn runs, and shows the stack', () => {
    const container = startRunning();
    type(container, 'first queued');
    type(container, 'second queued');
    expect(sends()).toEqual([]);
    const rows = container.querySelectorAll('.message-queue-item');
    expect(rows.length).toBe(2);
    expect(rows[0]?.textContent).toContain('first queued');
    expect(rows[1]?.textContent).toContain('second queued');
  });

  it('labels the submit button Queue while the session is busy', () => {
    const container = startRunning();
    const button = container.querySelector('.composer-button.send');
    expect(button?.textContent).toContain('Queue');
    expect(button?.getAttribute('title')).toBe('Queue for the next turn (Enter)');
  });

  it('drains one message per turn yield', () => {
    const container = startRunning();
    type(container, 'first queued');
    type(container, 'second queued');
    setStatus('idle');
    expect(sends()).toEqual(['first queued']);
    setStatus('running');
    setStatus('idle');
    expect(sends()).toEqual(['first queued', 'second queued']);
    expect(container.querySelector('.message-queue')).toBeNull();
  });

  it('holds the queue after an interrupt', () => {
    const container = startRunning();
    type(container, 'first queued');
    const interrupt = container.querySelector('.composer-button.interrupt');
    expect(interrupt).not.toBeNull();
    fireEvent.click(interrupt!);
    expect(posted).toContainEqual({ type: 'interrupt' });
    setStatus('idle');
    expect(sends()).toEqual([]);
    expect(container.querySelector('.message-queue-held')?.textContent).toContain('held');
  });

  it('the held queue continues when the user asks it to', () => {
    const container = startRunning();
    type(container, 'first queued');
    fireEvent.click(container.querySelector('.composer-button.interrupt')!);
    setStatus('idle');
    fireEvent.click(container.querySelector('.message-queue-resume')!);
    expect(sends()).toEqual(['first queued']);
  });

  it('does not drain into a session that is waiting on a prompt', () => {
    const container = startRunning();
    type(container, 'first queued');
    setStatus('needs-input');
    expect(sends()).toEqual([]);
    expect(container.querySelectorAll('.message-queue-item').length).toBe(1);
    // Answering the prompt lets the turn resume and then yield, which drains.
    setStatus('running');
    setStatus('idle');
    expect(sends()).toEqual(['first queued']);
  });

  it('removes a single queued message', () => {
    const container = startRunning();
    type(container, 'keep me');
    type(container, 'drop me');
    const removes = container.querySelectorAll('.message-queue-remove');
    fireEvent.click(removes[1]!);
    const rows = container.querySelectorAll('.message-queue-item');
    expect(rows.length).toBe(1);
    expect(rows[0]?.textContent).toContain('keep me');
  });

  it('clears the whole queue', () => {
    const container = startRunning();
    type(container, 'one');
    type(container, 'two');
    fireEvent.click(container.querySelector('.message-queue-clear')!);
    expect(container.querySelector('.message-queue')).toBeNull();
    setStatus('idle');
    expect(sends()).toEqual([]);
  });

  it('a failed send holds the rest of the queue', () => {
    const container = startRunning();
    type(container, 'one');
    type(container, 'two');
    setStatus('idle');
    expect(sends()).toEqual(['one']);
    dispatch({ type: 'sendFailed', message: 'daemon unreachable' });
    setStatus('running');
    setStatus('idle');
    expect(sends()).toEqual(['one']);
    expect(container.querySelector('.message-queue-held')).not.toBeNull();
  });
});

describe('queued message previews', () => {
  it('collapses newlines so a multi-line message stays one row', () => {
    expect(queuePreview('first line\n\n  second line ')).toBe('first line second line');
  });

  it('elides a long message', () => {
    const preview = queuePreview('y'.repeat(300));
    expect(preview.length).toBe(160);
    expect(preview.endsWith('…')).toBe(true);
  });

  it('sends the full text even when the preview is elided', () => {
    const container = startRunning();
    const long = 'z'.repeat(300);
    type(container, long);
    setStatus('idle');
    expect(sends()).toEqual([long]);
  });
});

describe('interrupt control', () => {
  it('is absent while no turn is running', () => {
    const container = startRunning('idle');
    expect(container.querySelector('.composer-button.interrupt')).toBeNull();
  });

  it('names the turn it stops', () => {
    const container = startRunning();
    const interrupt = container.querySelector('.composer-button.interrupt');
    expect(interrupt?.textContent).toBe('Interrupt turn');
    expect(interrupt?.getAttribute('title')).toBe('Interrupt turn (Esc)');
  });
});
