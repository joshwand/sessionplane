// Composer message queue: submissions made while a turn is in flight wait in an
// ordered stack and are released one at a time when the turn yields.
//
// The machine is pure so the drain rules can be tested without a rendered view.
// A reduction returns the next state plus, at most, one message to send: the
// queue never releases more than one message per event, so a turn yield can
// only start one new turn.

import type { SessionStatus } from '@vsagent/protocol';

export interface QueuedMessage {
  /** Stable identity for list keys and per-item removal. */
  id: string;
  text: string;
}

export interface QueueState {
  items: QueuedMessage[];
  /**
   * True while the queue deliberately refuses to drain: the user interrupted
   * the turn, or a send failed. Cleared by an explicit user action (a fresh
   * composer submit, or the Resume button).
   */
  held: boolean;
  /** Monotonic source of item ids; part of the state so the machine stays pure. */
  nextId: number;
}

export type QueueEvent =
  /** The user pressed Enter (or the send/queue button) with this text. */
  | { type: 'submit'; text: string; status: SessionStatus | undefined }
  | { type: 'remove'; id: string }
  | { type: 'clear' }
  /** The user interrupted the turn; the queue holds until they say otherwise. */
  | { type: 'interrupted' }
  /** A send was rejected by the host; holding avoids firing the rest into a broken session. */
  | { type: 'sendFailed' }
  /** The user asked a held queue to continue. */
  | { type: 'resume'; status: SessionStatus | undefined }
  /** A session.updated arrived; `previous` is the status it replaces. */
  | { type: 'status'; previous: SessionStatus | undefined; next: SessionStatus };

export interface QueueResult {
  state: QueueState;
  /** Text to hand to the host, when this event released one. */
  send?: string;
}

export const EMPTY_QUEUE: QueueState = { items: [], held: false, nextId: 1 };

/**
 * Statuses in which the session cannot take a new message: a turn is already
 * running, or it is parked on a question or permission prompt. A blocked
 * session is exactly the case the queue exists for.
 */
const BLOCKED_STATUSES: ReadonlySet<SessionStatus> = new Set<SessionStatus>([
  'running',
  'needs-input',
]);

export function isBlocked(status: SessionStatus | undefined): boolean {
  return status !== undefined && BLOCKED_STATUSES.has(status);
}

/**
 * The turn-yield edge: a running turn came back to idle. Only this transition
 * drains automatically. 'needs-input' is deliberately excluded — the session is
 * parked on a question, and feeding it the next message would answer nothing
 * and race the prompt. 'done' and 'error' are excluded because they mean the
 * live process is gone; the user's next explicit submit resumes the session.
 */
export function isTurnYield(previous: SessionStatus | undefined, next: SessionStatus): boolean {
  return previous === 'running' && next === 'idle';
}

export function queueReduce(state: QueueState, event: QueueEvent): QueueResult {
  switch (event.type) {
    case 'submit': {
      const text = event.text.trim();
      if (text.length === 0) return { state };
      // Everything goes through the queue so ordering is one rule, not two: an
      // idle session with an empty queue simply drains the item it just took.
      const queued = append(state, text);
      // An explicit submit is a deliberate continuation, so it releases a hold.
      const released: QueueState = { ...queued, held: false };
      return isBlocked(event.status) ? { state: released } : drainHead(released);
    }
    case 'remove':
      return { state: { ...state, items: state.items.filter((i) => i.id !== event.id) } };
    case 'clear':
      return { state: { ...state, items: [] } };
    case 'interrupted':
    case 'sendFailed':
      return { state: { ...state, held: true } };
    case 'resume': {
      const released: QueueState = { ...state, held: false };
      return isBlocked(event.status) ? { state: released } : drainHead(released);
    }
    case 'status':
      if (state.held || !isTurnYield(event.previous, event.next)) return { state };
      return drainHead(state);
  }
}

function append(state: QueueState, text: string): QueueState {
  return {
    ...state,
    items: [...state.items, { id: `q${state.nextId}`, text }],
    nextId: state.nextId + 1,
  };
}

function drainHead(state: QueueState): QueueResult {
  const head = state.items[0];
  if (head === undefined) return { state };
  return { state: { ...state, items: state.items.slice(1) }, send: head.text };
}
