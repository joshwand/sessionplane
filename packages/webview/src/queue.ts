// Composer message queue: submissions made while a turn is in flight wait in an
// ordered stack and are released one at a time when the turn yields.
//
// The machine is pure so the drain rules can be tested without a rendered view.
// A reduction returns the next state plus, at most, one message to send: the
// queue never releases more than one message per event, so a turn yield can
// only start one new turn.
//
// Two rules keep a message from ever existing nowhere. A released message moves
// to `inFlight` rather than being dropped, and stays visible in the stack until
// the session acknowledges it by going busy; a failed send puts it back at the
// head. And an unacknowledged message blocks further releases, so a burst of
// fast submissions cannot start several turns at once.

import type { SessionStatus } from '@sessionplane/protocol';

import type { PendingAttachment } from './attachments.js';

export interface QueuedMessage {
  /** Stable identity for list keys and per-item removal. */
  id: string;
  /**
   * UUID sent to the host with the message so every hop can key its records
   * (and later the optimistic echo) to this submission. Distinct from `id`,
   * which only identifies a row in the queue list.
   */
  clientMessageId: string;
  text: string;
  /**
   * Attachments the message carries. They travel with the message rather than
   * staying in the composer, because a queued message is sent whole and later:
   * leaving the chips behind would attach them to whatever is typed next
   * instead, and a second queued message would take them a second time.
   *
   * They are plain data (base64 payloads and data: URI previews, no Blobs), so
   * a message that goes back into the queue after a failed send still renders
   * and still sends.
   */
  attachments: PendingAttachment[];
}

/** Why the queue is holding, so the view can say what actually happened. */
export type HoldReason = 'interrupt' | 'send-failed';

export interface QueueState {
  items: QueuedMessage[];
  /**
   * Released to the host but not yet acknowledged by the session going busy.
   * Held onto so a failed send can put it back, and so nothing else is
   * released until we know this one landed.
   */
  // Internal state rather than a wire type, so the absent case is spelled with
  // an explicit undefined: the reducer clears these slots by assignment, which
  // exactOptionalPropertyTypes forbids on a plain optional property.
  inFlight?: QueuedMessage | undefined;
  /** A replacement turn is waiting for the interrupted turn to yield. */
  interrupting: boolean;
  /**
   * True while the queue deliberately refuses to drain. Cleared only by the
   * explicit release control, or when the queue empties and there is nothing
   * left to hold.
   */
  held: boolean;
  heldReason?: HoldReason | undefined;
  /** Monotonic source of item ids; part of the state so the machine stays pure. */
  nextId: number;
}

export type QueueEvent =
  /** The user pressed Enter (or the send/queue button) with this text. */
  | {
      type: 'submit';
      text: string;
      status: SessionStatus | undefined;
      attachments?: PendingAttachment[];
    }
  | { type: 'remove'; id: string }
  | { type: 'clear' }
  /** The user interrupted the turn; the queue holds until they say otherwise. */
  | { type: 'interrupted' }
  | { type: 'interruptAndSend'; text: string; attachments?: PendingAttachment[] }
  | { type: 'interruptAndSendNext' }
  | { type: 'interruptAndSendAccepted' }
  /** The host rejected a send; the released message goes back and the queue holds. */
  | { type: 'sendFailed' }
  /** The user asked the queue to release its head. */
  | { type: 'resume'; status: SessionStatus | undefined }
  /** A session.updated arrived; `previous` is the status it replaces. */
  | { type: 'status'; previous: SessionStatus | undefined; next: SessionStatus };

export interface QueueResult {
  state: QueueState;
  /** The message to hand to the host, when this event released one. */
  send?: QueuedMessage;
}

export const EMPTY_QUEUE: QueueState = { items: [], held: false, interrupting: false, nextId: 1 };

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
 * Whether the queue can release a message right now: the session has to be able
 * to take one, and the previous release has to have been acknowledged.
 */
export function canRelease(state: QueueState, status: SessionStatus | undefined): boolean {
  return !isBlocked(status) && state.inFlight === undefined && !state.interrupting;
}

/**
 * The turn-yield edge: a running turn came back to idle. Only this transition
 * drains automatically. 'needs-input' is deliberately excluded — the session is
 * parked on a question, and feeding it the next message would answer nothing
 * and race the prompt. 'done' and 'error' are excluded because they mean the
 * live process is gone; releasing into one needs the user's say-so, which the
 * view offers as an explicit control.
 *
 * Only a real transition counts. A snapshot restating the session's status is
 * not a transition and must never be fed here — see App's resetStatus.
 */
export function isTurnYield(previous: SessionStatus | undefined, next: SessionStatus): boolean {
  return previous === 'running' && next === 'idle';
}

/** A status the session moved to by taking work on: proof our send landed. */
function acknowledges(next: SessionStatus): boolean {
  return next === 'running' || next === 'needs-input';
}

export function queueReduce(state: QueueState, event: QueueEvent): QueueResult {
  switch (event.type) {
    case 'submit': {
      const text = event.text.trim();
      const attachments = event.attachments ?? [];
      // An attachment with no prose is still a turn; only a submission with
      // neither is nothing at all.
      if (text.length === 0 && attachments.length === 0) return { state };
      if (canRelease(state, event.status)) {
        // Enter sends exactly what was typed. It never releases a queued item
        // in its place: a stranded queue is drained by its own control, so the
        // composer can't send one message while the user is looking at another.
        const [item, allocated] = mint(state, text, attachments);
        return { state: { ...allocated, inFlight: item }, send: item };
      }
      return { state: append(state, text, attachments) };
    }
    case 'remove': {
      if (state.interrupting && state.inFlight?.id === event.id) return { state };
      const items = state.items.filter((i) => i.id !== event.id);
      // Dismissing the in-flight row is the user's escape from a send that was
      // never acknowledged; it also lets the queue release again.
      const inFlight = state.inFlight?.id === event.id ? undefined : state.inFlight;
      return { state: normalize({ ...state, items, inFlight }) };
    }
    case 'clear':
      return { state: normalize({ ...state, items: [], inFlight: state.inFlight, interrupting: state.interrupting }) };
    case 'interrupted':
      return { state: normalize({ ...state, held: true, heldReason: 'interrupt' }) };
    case 'interruptAndSend': {
      const text = event.text.trim();
      const attachments = event.attachments ?? [];
      if (text.length === 0 && attachments.length === 0) {
        return { state: normalize({ ...state, held: true, heldReason: 'interrupt' }) };
      }
      // An earlier release is already owed to the host. Keep it intact and
      // retain this draft in the queue rather than replacing either message.
      if (state.inFlight !== undefined) {
        return { state: append({ ...state, held: true, heldReason: 'interrupt' }, text, attachments) };
      }
      // The old turn can still report `running`; it must not acknowledge this
      // replacement before its running -> idle yield.
      const [item, allocated] = mint(state, text, attachments);
      return { state: { ...allocated, inFlight: item, interrupting: true, held: true, heldReason: 'interrupt' }, send: item };
    }
    case 'interruptAndSendAccepted':
      // The atomic host operation committed this replacement; old status
      // notifications can no longer be mistaken for its acknowledgement.
      return { state: normalize({ ...state, inFlight: undefined, interrupting: false }) };
    case 'interruptAndSendNext': {
      if (state.inFlight !== undefined || state.items.length === 0) return { state };
      const [head, ...items] = state.items;
      if (head === undefined) return { state };
      return { state: { ...state, items, inFlight: head, interrupting: true, held: true, heldReason: 'interrupt' }, send: head };
    }
    case 'sendFailed': {
      // The composer already cleared the textarea and the chips, so the
      // released message and its attachments exist only here; putting it back
      // at the head is what keeps them alive. A rejected attachment means
      // nothing was sent, so the whole message is still the user's to retry,
      // edit or drop.
      const items =
        state.inFlight === undefined ? state.items : [state.inFlight, ...state.items];
      return {
        state: normalize({
          ...state,
          items,
          inFlight: undefined,
          interrupting: false,
          held: true,
          heldReason: 'send-failed',
        }),
      };
    }
    case 'resume': {
      // The control is disabled when the session cannot take a message, so a
      // resume that arrives anyway changes nothing rather than silently
      // clearing the hold without sending.
      if (!canRelease(state, event.status)) return { state };
      return drainHead({ ...state, held: false, heldReason: undefined });
    }
    case 'status': {
      const acknowledged: QueueState =
        !state.interrupting && state.inFlight !== undefined && acknowledges(event.next)
          ? { ...state, inFlight: undefined }
          : state;
      if (acknowledged.held || !isTurnYield(event.previous, event.next)) {
        return { state: acknowledged };
      }
      if (acknowledged.inFlight !== undefined) return { state: acknowledged };
      return drainHead(acknowledged);
    }
  }
}

/** Allocates an id for a message without putting it in the queue. */
function mint(
  state: QueueState,
  text: string,
  attachments: PendingAttachment[],
): [QueuedMessage, QueueState] {
  return [
    { id: `q${state.nextId}`, clientMessageId: crypto.randomUUID(), text, attachments },
    { ...state, nextId: state.nextId + 1 },
  ];
}

function append(
  state: QueueState,
  text: string,
  attachments: PendingAttachment[],
): QueueState {
  const [item, allocated] = mint(state, text, attachments);
  return { ...allocated, items: [...allocated.items, item] };
}

function drainHead(state: QueueState): QueueResult {
  const head = state.items[0];
  if (head === undefined) return { state: normalize(state) };
  return {
    state: normalize({ ...state, items: state.items.slice(1), inFlight: head }),
    send: head,
  };
}

/**
 * A hold on an empty queue is invisible in the view and would surprise the next
 * message to arrive, so it is dropped as soon as there is nothing left to hold.
 */
function normalize(state: QueueState): QueueState {
  if (state.items.length > 0 || state.inFlight !== undefined || state.interrupting || !state.held) return state;
  return { ...state, held: false, heldReason: undefined };
}
