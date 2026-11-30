// A prompt that was typed and not sent must still exist somewhere the user can
// see it. These drive App with the three failures the extension actually posts
// (see packages/extension/test/chat-panel-send-failure.test.ts, which proves
// each error kind produces exactly these messages) and check the text survives.

import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { Session, SessionStatus } from '@sessionplane/protocol';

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

/**
 * The exact wording the extension posts for each failure mode, from
 * sendFailureMessage in packages/extension/src/task-errors.ts. The webview
 * treats all three the same way; they are listed out so a mode that stops
 * being reported would show up as a gap here.
 */
const FAILURES = {
  rejected: 'That message was not sent. attachment 1: unreadable',
  noRunner:
    'This session has no running agent, so the message was not sent. Try again to restart it.',
  daemonGone: 'Could not send the message: connect ECONNREFUSED /tmp/sessionplane.sock',
} as const;

const baseSession: Session = {
  sessionId: 's1',
  project: { rootPath: '/Users/test/alpha', name: 'alpha' },
  title: 'Send failure test',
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

function start(status: SessionStatus = 'idle'): HTMLElement {
  const { container } = render(<App />);
  dispatch({ type: 'snapshot', session: { ...baseSession, status }, items: [] });
  return container;
}

function textarea(container: HTMLElement): HTMLTextAreaElement {
  return container.querySelector('textarea') as HTMLTextAreaElement;
}

function type(container: HTMLElement, value: string): void {
  fireEvent.change(textarea(container), { target: { value } });
}

function submit(container: HTMLElement): void {
  fireEvent.keyDown(textarea(container), { key: 'Enter' });
}

function sends(): string[] {
  return posted.filter((m) => m.type === 'send').map((m) => (m as { text: string }).text);
}

describe('a prompt the host could not send', () => {
  for (const [mode, message] of Object.entries(FAILURES)) {
    it(`comes back to the composer when the send fails: ${mode}`, () => {
      const container = start('idle');
      type(container, 'the prompt I do not want to retype');
      submit(container);
      expect(sends()).toEqual(['the prompt I do not want to retype']);
      expect(textarea(container).value).toBe('');
      dispatch({ type: 'sendFailed', message });
      expect(textarea(container).value).toBe('the prompt I do not want to retype');
      expect(container.querySelector('.error-banner')?.textContent).toContain(message);
    });
  }

  it('exists exactly once: restored to the composer, not also left in the queue', () => {
    const container = start('idle');
    type(container, 'only copy');
    submit(container);
    dispatch({ type: 'sendFailed', message: FAILURES.daemonGone });
    expect(textarea(container).value).toBe('only copy');
    expect(container.querySelector('.message-queue')).toBeNull();
  });

  it('can be sent again straight from the composer', () => {
    const container = start('idle');
    type(container, 'second attempt');
    submit(container);
    dispatch({ type: 'sendFailed', message: FAILURES.noRunner });
    submit(container);
    expect(sends()).toEqual(['second attempt', 'second attempt']);
  });

  it('is edited before the retry, since the composer owns it again', () => {
    const container = start('idle');
    type(container, 'wrong path');
    submit(container);
    dispatch({ type: 'sendFailed', message: FAILURES.rejected });
    type(container, 'right path');
    submit(container);
    expect(sends()).toEqual(['wrong path', 'right path']);
  });

  it('comes back even though the user queued another message behind it', () => {
    const container = start('idle');
    type(container, 'first thing');
    submit(container);
    // The send has not been acknowledged, so this one queues rather than
    // going out; the first is still the composer's to get back.
    type(container, 'second thing');
    submit(container);
    expect(sends()).toEqual(['first thing']);
    dispatch({ type: 'sendFailed', message: FAILURES.daemonGone });
    expect(textarea(container).value).toBe('first thing');
    expect(container.querySelector('.message-queue-item')?.textContent).toContain('second thing');
  });

  it('does not claim a message a second time once the queue owns it', () => {
    // The first refusal is turned down because the user has a draft, so the
    // message stays in the queue. Releasing it from there and failing again
    // must not pull it out from under the queue: the same message keeps its
    // id, so a claim left standing from the first send would still match.
    const container = start('idle');
    type(container, 'first thing');
    submit(container);
    type(container, 'a new draft');
    dispatch({ type: 'sendFailed', message: FAILURES.daemonGone });
    expect(container.querySelector('.message-queue-item')?.textContent).toContain('first thing');
    type(container, '');
    act(() => {
      fireEvent.click(container.querySelector('.message-queue-resume') as Element);
    });
    expect(sends()).toEqual(['first thing', 'first thing']);
    dispatch({ type: 'sendFailed', message: FAILURES.daemonGone });
    expect(textarea(container).value).toBe('');
    expect(container.querySelector('.message-queue-item')?.textContent).toContain('first thing');
  });

  it('stays in the queue when the failed message came from the queue, not the composer', () => {
    // A message the queue released has a row of its own to go back to; taking
    // it into the composer would move it out from under the user instead.
    const container = start('running');
    type(container, 'queued one');
    submit(container);
    dispatch({ type: 'session', session: { ...baseSession, status: 'idle' } });
    expect(sends()).toEqual(['queued one']);
    dispatch({ type: 'sendFailed', message: FAILURES.daemonGone });
    expect(textarea(container).value).toBe('');
    expect(container.querySelector('.message-queue-item')?.textContent).toContain('queued one');
  });
});
