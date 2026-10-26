import { describe, expect, it } from 'vitest';

import { LatencyTracer, MAX_TRACKED_MESSAGES } from '../src/latency-trace.js';

describe('LatencyTracer', () => {
  it('records nothing and returns nothing when disabled', () => {
    const tracer = new LatencyTracer(false);
    tracer.mark('a', 'W0', 1);
    tracer.mark('a', 'W1', 2);
    expect(tracer.noteUserAppend('u1', 3)).toBeUndefined();
    expect(tracer.noteRendered('a', 4)).toBeUndefined();
  });

  it('produces one payload with W0..W3 for a sent message', () => {
    const tracer = new LatencyTracer(true);
    tracer.mark('a', 'W0', 10);
    tracer.mark('a', 'W1', 11);
    expect(tracer.noteUserAppend('u1', 20)).toBe('a');
    expect(tracer.noteRendered('a', 25)).toEqual({
      id: 'a',
      marks: { W0: 10, W1: 11, W2: 20, W3: 25 },
      appendedItemId: 'u1',
    });
    expect(tracer.noteRendered('a', 26)).toBeUndefined();
  });

  it('tolerates W1 being marked before W0', () => {
    const tracer = new LatencyTracer(true);
    tracer.mark('a', 'W1', 11);
    tracer.mark('a', 'W0', 10);
    tracer.noteUserAppend('u1', 20);
    expect(tracer.noteRendered('a', 21)?.marks).toMatchObject({ W0: 10, W1: 11 });
  });

  it('does not correlate a message that is still queued', () => {
    const tracer = new LatencyTracer(true);
    tracer.mark('q', 'W0', 1);
    tracer.mark('q', 'Wq', 1);
    expect(tracer.noteUserAppend('u1', 5)).toBeUndefined();
    tracer.mark('q', 'W1', 9);
    expect(tracer.noteUserAppend('u2', 12)).toBe('q');
    expect(tracer.noteRendered('q', 13)?.marks).toEqual({ W0: 1, Wq: 1, W1: 9, W2: 12, W3: 13 });
  });

  it('matches user items to sent messages in send order', () => {
    const tracer = new LatencyTracer(true);
    tracer.mark('a', 'W1', 1);
    tracer.mark('b', 'W1', 2);
    expect(tracer.noteUserAppend('u1', 3)).toBe('a');
    expect(tracer.noteUserAppend('u2', 4)).toBe('b');
  });

  it('bounds the number of tracked messages', () => {
    const tracer = new LatencyTracer(true);
    for (let i = 0; i <= MAX_TRACKED_MESSAGES; i++) tracer.mark(`m${i}`, 'W1', i);
    expect(tracer.noteUserAppend('u', 1)).toBe('m1');
  });

  it('does not let a discarded (refused) send capture a later user append', () => {
    const tracer = new LatencyTracer(true);
    tracer.mark('dead', 'W1', 1);
    tracer.mark('live', 'W1', 2);
    tracer.discard('dead');
    expect(tracer.noteUserAppend('u1', 3)).toBe('live');
    expect(tracer.noteRendered('dead', 4)).toBeUndefined();
  });
});
