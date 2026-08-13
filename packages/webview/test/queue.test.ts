// The composer queue state machine: ordering, drain rules, and the two cases
// that must not drain — a held queue after an interrupt, and a session parked
// on a question.

import { describe, expect, it } from 'vitest';

import { EMPTY_QUEUE, isBlocked, isTurnYield, queueReduce, type QueueState } from '../src/queue.js';

function submit(state: QueueState, text: string, status: 'running' | 'idle' | 'needs-input') {
  return queueReduce(state, { type: 'submit', text, status });
}

function texts(state: QueueState): string[] {
  return state.items.map((i) => i.text);
}

describe('queue: submitting', () => {
  it('sends immediately when the session is idle and the queue is empty', () => {
    const result = submit(EMPTY_QUEUE, 'first', 'idle');
    expect(result.send).toBe('first');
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

  it('keeps FIFO order when submitting while items are already queued', () => {
    const queued = submit(submit(EMPTY_QUEUE, 'one', 'running').state, 'two', 'running').state;
    const result = submit(queued, 'three', 'idle');
    // The head goes first; the new message stays last.
    expect(result.send).toBe('one');
    expect(texts(result.state)).toEqual(['two', 'three']);
  });
});

describe('queue: draining on turn yield', () => {
  it('releases exactly one message when running flips to idle', () => {
    let state = submit(EMPTY_QUEUE, 'one', 'running').state;
    state = submit(state, 'two', 'running').state;
    const result = queueReduce(state, { type: 'status', previous: 'running', next: 'idle' });
    expect(result.send).toBe('one');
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
    expect(yielded.send).toBe('one');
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

  it('a failed send holds the rest of the queue', () => {
    let state = submit(EMPTY_QUEUE, 'one', 'running').state;
    state = queueReduce(state, { type: 'sendFailed' }).state;
    expect(queueReduce(state, { type: 'status', previous: 'running', next: 'idle' }).send).toBeUndefined();
  });

  it('resume releases the head when the session can take it', () => {
    let state = submit(EMPTY_QUEUE, 'one', 'running').state;
    state = submit(state, 'two', 'running').state;
    state = queueReduce(state, { type: 'interrupted' }).state;
    const result = queueReduce(state, { type: 'resume', status: 'idle' });
    expect(result.send).toBe('one');
    expect(result.state.held).toBe(false);
    expect(texts(result.state)).toEqual(['two']);
  });

  it('resume while still busy clears the hold without sending', () => {
    let state = submit(EMPTY_QUEUE, 'one', 'running').state;
    state = queueReduce(state, { type: 'interrupted' }).state;
    const result = queueReduce(state, { type: 'resume', status: 'running' });
    expect(result.send).toBeUndefined();
    expect(result.state.held).toBe(false);
  });

  it('an explicit submit is a deliberate continuation and releases the hold', () => {
    let state = submit(EMPTY_QUEUE, 'one', 'running').state;
    state = queueReduce(state, { type: 'interrupted' }).state;
    const result = submit(state, 'two', 'idle');
    // Order is preserved: the queued head goes first, not the new message.
    expect(result.send).toBe('one');
    expect(result.state.held).toBe(false);
    expect(texts(result.state)).toEqual(['two']);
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

  it('clear empties the queue but leaves the hold flag alone', () => {
    let state = submit(EMPTY_QUEUE, 'one', 'running').state;
    state = queueReduce(state, { type: 'interrupted' }).state;
    const result = queueReduce(state, { type: 'clear' });
    expect(texts(result.state)).toEqual([]);
    expect(result.state.held).toBe(true);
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
