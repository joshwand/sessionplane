// The queue as the user drives it: composer submits while a turn runs, the
// queue stack renders, and the drain rules hold end to end through App's
// session.updated handling.

import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { Session, SessionStatus } from '@sessionplane/protocol';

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

/** A full turn: the send is acknowledged by running, then the turn yields. */
function runAndYield(): void {
  setStatus('running');
  setStatus('idle');
}

function queueRows(container: HTMLElement): string[] {
  return [...container.querySelectorAll('.message-queue-item')].map((r) => r.textContent ?? '');
}

/** Queue rows still waiting to be sent, i.e. everything but the in-flight one. */
function pendingRows(container: HTMLElement): string[] {
  return [...container.querySelectorAll('.message-queue-item:not(.sending)')].map((r) =>
    (r.textContent ?? '').replace('✎', '').replace('✕', ''),
  );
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

  it('keeps Queue and offers interrupt-and-send for a running draft', () => {
    const container = startRunning();
    const textarea = container.querySelector('textarea')!;
    fireEvent.change(textarea, { target: { value: 'replace this turn' } });
    expect(container.querySelector('.composer-button.send')?.textContent).toContain('Queue');
    const replace = container.querySelector('.composer-button.interrupt-and-send');
    expect(replace?.textContent).toContain('Interrupt and send');
    fireEvent.click(replace!);
    expect(posted).toContainEqual({ type: 'interruptAndSend', text: 'replace this turn', clientMessageId: expect.any(String) });
    expect((container.querySelector('textarea') as HTMLTextAreaElement).value).toBe('');
    dispatch({ type: 'interruptAndSendAccepted' });
    expect(container.querySelector('.message-queue')).toBeNull();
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

  it('shows the released message as sending until the session acknowledges it', () => {
    const container = startRunning();
    type(container, 'first queued');
    type(container, 'second queued');
    setStatus('idle');
    // The head is out but unacknowledged, so it stays visible rather than
    // vanishing from every surface at once.
    expect(queueRows(container)[0]).toContain('sending…');
    expect(queueRows(container)[0]).toContain('first queued');
    setStatus('running');
    expect(queueRows(container).some((r) => r.includes('sending…'))).toBe(false);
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

  it('replaces Send next with interrupt-and-send for a queued head', () => {
    const container = startRunning();
    type(container, 'queued replacement');
    const replace = container.querySelector('.message-queue-interrupt-and-send');
    expect(replace?.textContent).toContain('Interrupt and send');
    fireEvent.click(replace!);
    expect(posted).toContainEqual({ type: 'interruptAndSend', text: 'queued replacement', clientMessageId: expect.any(String) });
    dispatch({ type: 'interruptAndSendAccepted' });
    expect(container.querySelector('.message-queue')).toBeNull();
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

  it('edits a queued message: pulls it into the composer and drops it from the queue', () => {
    const container = startRunning();
    type(container, 'first queued');
    type(container, 'second queued');
    const editButtons = container.querySelectorAll('.message-queue-edit');
    expect(editButtons.length).toBe(2);
    fireEvent.click(editButtons[0]!); // the row for 'first queued'
    expect(pendingRows(container)).toEqual(['second queued']);
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.value).toBe('first queued');
    // The edited text is the user's draft now, not still-queued text: sending
    // it goes out fresh, behind the message that was already waiting.
    fireEvent.change(textarea, { target: { value: 'first queued, edited' } });
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(pendingRows(container)).toEqual(['second queued', 'first queued, edited']);
  });

  it('re-queues a draft already in the composer rather than losing it to an edit', () => {
    const container = startRunning();
    type(container, 'already queued');
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    // The user has started a new message, unsent, when they click Edit on
    // the older one.
    fireEvent.change(textarea, { target: { value: 'unsent draft' } });
    fireEvent.click(container.querySelector('.message-queue-edit')!);
    // The edited message is now the draft...
    expect(textarea.value).toBe('already queued');
    // ...and the draft that was displaced went to the back of the queue
    // instead of vanishing.
    expect(pendingRows(container)).toEqual(['unsent draft']);
  });

  it('offers no edit control on the row already released to the host', () => {
    const container = startRunning();
    type(container, 'first queued');
    type(container, 'second queued');
    setStatus('idle');
    // 'first queued' is now the sending row: visible, but the host already
    // has it. Only 'second queued' — still actually queued — offers Edit.
    expect(queueRows(container)[0]).toContain('sending…');
    expect(container.querySelectorAll('.message-queue-edit').length).toBe(1);
  });

  it('fails safe when a release beats a queued edit click: the stale control is inert', () => {
    const container = startRunning();
    type(container, 'first queued');
    type(container, 'second queued');
    // Grab the edit control for the head row while both are still queued...
    const staleEdit = container.querySelectorAll('.message-queue-edit')[0]!;
    // ...then let the turn yield, which releases that same message to the
    // host before the click is ever fired.
    setStatus('idle');
    expect(sends()).toEqual(['first queued']);
    // The stale reference is no longer part of the rendered tree (the row is
    // now the sending header, which renders no edit control), so firing the
    // click on it cannot reach the handler.
    fireEvent.click(staleEdit);
    expect(sends()).toEqual(['first queued']); // no duplicate send
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.value).toBe(''); // composer draft untouched
    expect(pendingRows(container)).toEqual(['second queued']); // queue intact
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

  it('a failed send keeps the message and holds the rest of the queue', () => {
    const container = startRunning();
    type(container, 'alpha');
    type(container, 'beta');
    setStatus('idle');
    expect(sends()).toEqual(['alpha']);
    dispatch({ type: 'sendFailed', message: 'daemon unreachable' });
    // alpha left the textarea and the daemon refused it, so the queue is the
    // only place it can still exist.
    expect(pendingRows(container)).toEqual(['alpha', 'beta']);
    runAndYield();
    expect(sends()).toEqual(['alpha']);
    expect(container.querySelector('.message-queue-held')).not.toBeNull();
  });

  it('says which cause put the queue on hold', () => {
    const container = startRunning();
    type(container, 'one');
    dispatch({ type: 'sendFailed', message: 'daemon unreachable' });
    expect(container.querySelector('.message-queue-held')?.textContent).toBe(
      'held after a failed send',
    );
  });

  it('a stranded queue keeps a working release control', () => {
    // running -> done never produces a turn yield, so without this control the
    // messages would sit there with only Remove and Clear all.
    const container = startRunning();
    type(container, 'stranded');
    setStatus('done');
    expect(sends()).toEqual([]);
    const resume = container.querySelector('.message-queue-resume') as HTMLButtonElement;
    expect(resume.disabled).toBe(false);
    fireEvent.click(resume);
    expect(sends()).toEqual(['stranded']);
  });

  it('offers interrupt-and-send instead of a disabled release control while the session is busy', () => {
    const container = startRunning();
    type(container, 'one');
    expect(container.querySelector('.message-queue-resume')).not.toBeNull();
    expect(container.querySelector('.message-queue-interrupt-and-send')).not.toBeNull();
  });

  it('sends what was typed, never a queued message in its place', () => {
    const container = startRunning();
    type(container, 'queued earlier');
    setStatus('done');
    type(container, 'typed just now');
    expect(sends()).toEqual(['typed just now']);
    expect(pendingRows(container)).toEqual(['queued earlier']);
  });

  it('does not start several turns from a burst of returns on an idle session', () => {
    const container = startRunning('idle');
    type(container, 'one');
    type(container, 'two');
    type(container, 'three');
    expect(sends()).toEqual(['one']);
    expect(pendingRows(container)).toEqual(['two', 'three']);
    runAndYield();
    expect(sends()).toEqual(['one', 'two']);
  });

  it('treats a resubscribe snapshot as a restatement, not a turn yield', () => {
    // The extension re-posts a snapshot to every panel after a daemon
    // reconnect. Reading that as running -> idle would send a message the user
    // never released, into a session the send path would silently resume.
    const container = startRunning();
    type(container, 'queued while running');
    dispatch({ type: 'snapshot', session: { ...baseSession, status: 'idle' }, items: [] });
    expect(sends()).toEqual([]);
    expect(pendingRows(container)).toEqual(['queued while running']);
    // A real transition from the restated status still drains.
    runAndYield();
    expect(sends()).toEqual(['queued while running']);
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
