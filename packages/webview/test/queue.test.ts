// The composer queue state machine: ordering, drain rules, and the two cases
// that must not drain — a held queue after an interrupt, and a session parked
// on a question.

import { describe, expect, it } from 'vitest';

import type { SessionStatus } from '@sessionplane/protocol';

import {
  EMPTY_QUEUE,
  canRelease,
  isBlocked,
  isTurnYield,
  queueReduce,
  type QueueState,
} from '../src/queue.js';

function submit(state: QueueState, text: string, status: SessionStatus) {
  return queueReduce(state, { type: 'submit', text, status });
}

function texts(state: QueueState): string[] {
  return state.items.map((i) => i.text);
}

/** Sends the text and then acknowledges it, as a live session would. */
function sendAndAck(state: QueueState, text: string): QueueState {
  const sent = submit(state, text, 'idle');
  expect(sent.send?.text).toBe(text);
  return queueReduce(sent.state, { type: 'status', previous: 'idle', next: 'running' }).state;
}

describe('queue: submitting', () => {
  it('sends immediately when the session is idle and the queue is empty', () => {
    const result = submit(EMPTY_QUEUE, 'first', 'idle');
    expect(result.send?.text).toBe('first');
    expect(texts(result.state)).toEqual([]);
  });

  it('queues in order while a turn is running', () => {
    let state = EMPTY_QUEUE;
    for (const text of ['one', 'two', 'three']) {
      const result = submit(state, text, 'running');
      expect(result.send).toBeUndefined();
      state = result.state;
    }
    expect(texts(state)).toEqual(['one', 'two', 'three']);
  });

  it('queues while the session needs input rather than racing the prompt', () => {
    const result = submit(EMPTY_QUEUE, 'after you answer', 'needs-input');
    expect(result.send).toBeUndefined();
    expect(texts(result.state)).toEqual(['after you answer']);
  });

  it('ignores whitespace-only submissions', () => {
    const result = submit(EMPTY_QUEUE, '   \n ', 'running');
    expect(result.send).toBeUndefined();
    expect(texts(result.state)).toEqual([]);
  });

  it('trims the submitted text', () => {
    const result = submit(EMPTY_QUEUE, '  padded  ', 'running');
    expect(texts(result.state)).toEqual(['padded']);
  });

  it('sends the text just typed, never a queued one in its place', () => {
    // A stranded queue (W2) must not turn Enter into "send something else":
    // the user is looking at what they typed, so that is what goes out. The
    // queued items leave by their own control or the next turn yield.
    const queued = submit(submit(EMPTY_QUEUE, 'one', 'running').state, 'two', 'running').state;
    const result = submit(queued, 'three', 'idle');
    expect(result.send?.text).toBe('three');
    expect(texts(result.state)).toEqual(['one', 'two']);
  });

  it('queues rather than sending while an earlier send is unacknowledged', () => {
    // Three fast returns on an idle session used to start three turns at once,
    // because the status only moves after a daemon round trip.
    const first = submit(EMPTY_QUEUE, 'one', 'idle');
    expect(first.send?.text).toBe('one');
    const second = submit(first.state, 'two', 'idle');
    expect(second.send).toBeUndefined();
    const third = submit(second.state, 'three', 'idle');
    expect(third.send).toBeUndefined();
    expect(texts(third.state)).toEqual(['two', 'three']);
  });

  it('releases again once the session acknowledges the send', () => {
    const acked = sendAndAck(EMPTY_QUEUE, 'one');
    expect(acked.inFlight).toBeUndefined();
    expect(canRelease(acked, 'idle')).toBe(true);
  });
});

describe('queue: draining on turn yield', () => {
  it('releases exactly one message when running flips to idle', () => {
    let state = submit(EMPTY_QUEUE, 'one', 'running').state;
    state = submit(state, 'two', 'running').state;
    const result = queueReduce(state, { type: 'status', previous: 'running', next: 'idle' });
    expect(result.send?.text).toBe('one');
    expect(texts(result.state)).toEqual(['two']);
  });

  it('does not drain when running flips to needs-input', () => {
    const state = submit(EMPTY_QUEUE, 'one', 'running').state;
    const result = queueReduce(state, { type: 'status', previous: 'running', next: 'needs-input' });
    expect(result.send).toBeUndefined();
    expect(texts(result.state)).toEqual(['one']);
  });

  it('drains once the answered prompt lets the turn finish', () => {
    const queued = submit(EMPTY_QUEUE, 'one', 'running').state;
    const parked = queueReduce(queued, {
      type: 'status',
      previous: 'running',
      next: 'needs-input',
    }).state;
    const resumed = queueReduce(parked, {
      type: 'status',
      previous: 'needs-input',
      next: 'running',
    });
    expect(resumed.send).toBeUndefined();
    const yielded = queueReduce(resumed.state, {
      type: 'status',
      previous: 'running',
      next: 'idle',
    });
    expect(yielded.send?.text).toBe('one');
  });

  it('does not drain on transitions that are not a turn yield', () => {
    const state = submit(EMPTY_QUEUE, 'one', 'running').state;
    for (const next of ['error', 'done', 'unknown'] as const) {
      expect(queueReduce(state, { type: 'status', previous: 'running', next }).send).toBeUndefined();
    }
    expect(
      queueReduce(state, { type: 'status', previous: undefined, next: 'idle' }).send,
    ).toBeUndefined();
  });

  it('drains nothing when the queue is empty', () => {
    const result = queueReduce(EMPTY_QUEUE, { type: 'status', previous: 'running', next: 'idle' });
    expect(result.send).toBeUndefined();
  });
});

describe('queue: interrupt holds', () => {
  it('stages the queued head with its attachments for interrupt-and-send', () => {
    const attachment = { id: 'a1', source: 'file' as const, label: 'shot.png', attachment: { kind: 'image' as const, mediaType: 'image/png', data: 'AAAA' } };
    const queued = queueReduce(EMPTY_QUEUE, { type: 'submit', text: 'replace', status: 'running', attachments: [attachment] }).state;
    const staged = queueReduce(queued, { type: 'interruptAndSendNext' });
    expect(staged.send).toMatchObject({ text: 'replace', attachments: [attachment] });
    expect(staged.state.items).toEqual([]);
    expect(staged.state.interrupting).toBe(true);
  });
  it('stages an interrupt-and-send without letting the old running status acknowledge it', () => {
    const staged = queueReduce(EMPTY_QUEUE, { type: 'interruptAndSend', text: 'replacement' });
    expect(staged.send?.text).toBe('replacement');
    expect(staged.state.interrupting).toBe(true);
    const oldRunning = queueReduce(staged.state, { type: 'status', previous: 'running', next: 'running' });
    expect(oldRunning.state.inFlight?.text).toBe('replacement');
    expect(oldRunning.state.interrupting).toBe(true);
    const accepted = queueReduce(oldRunning.state, { type: 'interruptAndSendAccepted' });
    expect(accepted.state.inFlight).toBeUndefined();
    expect(accepted.state.held).toBe(false);
  });
  it('holds instead of flushing when the turn was interrupted', () => {
    let state = submit(EMPTY_QUEUE, 'one', 'running').state;
    state = submit(state, 'two', 'running').state;
    state = queueReduce(state, { type: 'interrupted' }).state;
    expect(state.held).toBe(true);
    const result = queueReduce(state, { type: 'status', previous: 'running', next: 'idle' });
    expect(result.send).toBeUndefined();
    expect(texts(result.state)).toEqual(['one', 'two']);
  });

  it('stays held across further turn yields until the user says otherwise', () => {
    let state = submit(EMPTY_QUEUE, 'one', 'running').state;
    state = queueReduce(state, { type: 'interrupted' }).state;
    state = queueReduce(state, { type: 'status', previous: 'running', next: 'idle' }).state;
    state = queueReduce(state, { type: 'status', previous: 'idle', next: 'running' }).state;
    const result = queueReduce(state, { type: 'status', previous: 'running', next: 'idle' });
    expect(result.send).toBeUndefined();
    expect(texts(result.state)).toEqual(['one']);
  });

  it('a failed send puts the released message back rather than losing it', () => {
    // The composer has already cleared the textarea by now, so if the reducer
    // drops this text it exists nowhere at all.
    let state = submit(EMPTY_QUEUE, 'alpha', 'running').state;
    state = submit(state, 'beta', 'running').state;
    const drained = queueReduce(state, { type: 'status', previous: 'running', next: 'idle' });
    expect(drained.send?.text).toBe('alpha');
    expect(texts(drained.state)).toEqual(['beta']);

    const failed = queueReduce(drained.state, { type: 'sendFailed' });
    expect(texts(failed.state)).toEqual(['alpha', 'beta']);
    expect(failed.state.inFlight).toBeUndefined();
    expect(failed.state.held).toBe(true);
    expect(failed.state.heldReason).toBe('send-failed');
  });

  it('restores a directly sent message too, which was never in the queue', () => {
    const sent = submit(EMPTY_QUEUE, 'only message', 'idle');
    expect(sent.send?.text).toBe('only message');
    expect(texts(sent.state)).toEqual([]);
    const failed = queueReduce(sent.state, { type: 'sendFailed' });
    expect(texts(failed.state)).toEqual(['only message']);
  });

  it('a failed send holds the rest of the queue', () => {
    let state = submit(EMPTY_QUEUE, 'one', 'running').state;
    state = queueReduce(state, { type: 'sendFailed' }).state;
    expect(
      queueReduce(state, { type: 'status', previous: 'running', next: 'idle' }).send,
    ).toBeUndefined();
  });

  it('resume releases the head when the session can take it', () => {
    let state = submit(EMPTY_QUEUE, 'one', 'running').state;
    state = submit(state, 'two', 'running').state;
    state = queueReduce(state, { type: 'interrupted' }).state;
    const result = queueReduce(state, { type: 'resume', status: 'idle' });
    expect(result.send?.text).toBe('one');
    expect(result.state.held).toBe(false);
    expect(texts(result.state)).toEqual(['two']);
  });

  it('resume while still busy changes nothing at all', () => {
    // The control is disabled in this state; clearing the hold without sending
    // would drop the explanation while the message stayed put.
    let state = submit(EMPTY_QUEUE, 'one', 'running').state;
    state = queueReduce(state, { type: 'interrupted' }).state;
    const result = queueReduce(state, { type: 'resume', status: 'running' });
    expect(result.send).toBeUndefined();
    expect(result.state.held).toBe(true);
    expect(texts(result.state)).toEqual(['one']);
  });

  it('a submit while held sends only what was typed and keeps the hold', () => {
    let state = submit(EMPTY_QUEUE, 'one', 'running').state;
    state = queueReduce(state, { type: 'interrupted' }).state;
    const result = submit(state, 'two', 'idle');
    expect(result.send?.text).toBe('two');
    expect(result.state.held).toBe(true);
    expect(texts(result.state)).toEqual(['one']);
  });

  it('names the cause of the hold', () => {
    const interrupted = queueReduce(submit(EMPTY_QUEUE, 'one', 'running').state, {
      type: 'interrupted',
    });
    expect(interrupted.state.heldReason).toBe('interrupt');
    const failed = queueReduce(submit(EMPTY_QUEUE, 'one', 'running').state, {
      type: 'sendFailed',
    });
    expect(failed.state.heldReason).toBe('send-failed');
  });
});

describe('queue: stranded after a terminal transition', () => {
  // running -> done, running -> error, and running -> needs-input -> idle all
  // leave items queued with no automatic drain, so the release control has to
  // work in exactly those states.
  for (const terminal of ['done', 'error'] as const) {
    it(`releases on demand after running to ${terminal}`, () => {
      let state = submit(EMPTY_QUEUE, 'one', 'running').state;
      state = queueReduce(state, { type: 'status', previous: 'running', next: terminal }).state;
      expect(state.held).toBe(false);
      expect(canRelease(state, terminal)).toBe(true);
      const result = queueReduce(state, { type: 'resume', status: terminal });
      expect(result.send?.text).toBe('one');
    });
  }

  it('releases on demand after running to needs-input to idle', () => {
    let state = submit(EMPTY_QUEUE, 'one', 'running').state;
    state = queueReduce(state, {
      type: 'status',
      previous: 'running',
      next: 'needs-input',
    }).state;
    state = queueReduce(state, { type: 'status', previous: 'needs-input', next: 'idle' }).state;
    expect(texts(state)).toEqual(['one']);
    const result = queueReduce(state, { type: 'resume', status: 'idle' });
    expect(result.send?.text).toBe('one');
  });
});

describe('queue: editing', () => {
  it('removes one item by id and keeps the rest in order', () => {
    let state = submit(EMPTY_QUEUE, 'one', 'running').state;
    state = submit(state, 'two', 'running').state;
    state = submit(state, 'three', 'running').state;
    const middle = state.items[1];
    expect(middle).toBeDefined();
    const result = queueReduce(state, { type: 'remove', id: middle!.id });
    expect(texts(result.state)).toEqual(['one', 'three']);
  });

  it('gives every item a distinct id, including repeated text', () => {
    let state = submit(EMPTY_QUEUE, 'same', 'running').state;
    state = submit(state, 'same', 'running').state;
    expect(state.items[0]?.id).not.toBe(state.items[1]?.id);
  });

  it('reuses no id after a removal', () => {
    let state = submit(EMPTY_QUEUE, 'one', 'running').state;
    const first = state.items[0]?.id;
    state = queueReduce(state, { type: 'remove', id: first! }).state;
    state = submit(state, 'two', 'running').state;
    expect(state.items[0]?.id).not.toBe(first);
  });

  it('clear drops the hold with the messages, leaving nothing latent', () => {
    // A hold on an empty queue is invisible in the view, and would surprise
    // whatever arrived next.
    let state = submit(EMPTY_QUEUE, 'one', 'running').state;
    state = queueReduce(state, { type: 'interrupted' }).state;
    const result = queueReduce(state, { type: 'clear' });
    expect(texts(result.state)).toEqual([]);
    expect(result.state.held).toBe(false);
    expect(result.state.heldReason).toBeUndefined();
  });

  it('removing the last held message drops the hold too', () => {
    let state = submit(EMPTY_QUEUE, 'one', 'running').state;
    state = queueReduce(state, { type: 'interrupted' }).state;
    const result = queueReduce(state, { type: 'remove', id: state.items[0]!.id });
    expect(result.state.held).toBe(false);
  });

  it('dismissing an unacknowledged send lets the queue release again', () => {
    const sent = submit(EMPTY_QUEUE, 'one', 'idle');
    const stuck = sent.state;
    expect(canRelease(stuck, 'idle')).toBe(false);
    const dismissed = queueReduce(stuck, { type: 'remove', id: stuck.inFlight!.id });
    expect(dismissed.state.inFlight).toBeUndefined();
    expect(canRelease(dismissed.state, 'idle')).toBe(true);
  });
});

describe('queue: status predicates', () => {
  it('treats running and needs-input as blocked, everything else as ready', () => {
    expect(isBlocked('running')).toBe(true);
    expect(isBlocked('needs-input')).toBe(true);
    expect(isBlocked('idle')).toBe(false);
    expect(isBlocked('done')).toBe(false);
    expect(isBlocked('error')).toBe(false);
    expect(isBlocked(undefined)).toBe(false);
  });

  it('recognises only running to idle as a turn yield', () => {
    expect(isTurnYield('running', 'idle')).toBe(true);
    expect(isTurnYield('running', 'needs-input')).toBe(false);
    expect(isTurnYield('needs-input', 'idle')).toBe(false);
    expect(isTurnYield(undefined, 'idle')).toBe(false);
  });
});
