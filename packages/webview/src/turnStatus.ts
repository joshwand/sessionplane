// The live status line at the transcript tail (D13): what the session is
// doing right now and how long the turn has been going.
//
// This is a view-local state machine over data that already flows — appended
// items name the tool that just started, and live task rows name what a
// delegated task is doing — so nothing new crosses the protocol. It reports
// only what it was told: with no operation named it says the session is
// working, never a guess at which one.

import type { ChatItem, SessionStatus, TaskSummary } from '@sessionplane/protocol';

import { primaryArg, truncateMiddle } from './toolText.js';

/** What the line says while a turn runs that has not named an operation. */
export const DEFAULT_OPERATION = 'Working';

/** Longest operation text the one-line status shows before it is elided. */
export const OPERATION_MAX = 70;

export interface StatusLineState {
  /** True between the turn going running and it leaving running. */
  running: boolean;
  /** Epoch ms the current turn started, for the elapsed reading. */
  startedAt?: number;
  /** Operation named by the main transcript stream. */
  operation?: string;
  /** Item the stream operation belongs to, so its completion can clear it. */
  operationItemId?: string;
  /** Operation named by a running delegated task, which outranks the stream. */
  taskOperation?: string;
}

export const IDLE_STATUS_LINE: StatusLineState = { running: false };

export type StatusLineEvent =
  | { type: 'status'; status: SessionStatus; now: number }
  /** An item was appended to the transcript. */
  | { type: 'append'; item: ChatItem }
  /** An item was replaced — a tool result landing, a subagent settling. */
  | { type: 'replace'; item: ChatItem }
  /** Streaming growth on the assistant's reply. */
  | { type: 'delta'; channel: 'text' | 'thinking' }
  /** The session's live task rows, as `session.updated` last carried them. */
  | { type: 'tasks'; tasks: TaskSummary[] | undefined };

/** Operation text for an item that has just started, or nothing for items that name none. */
function operationFor(item: ChatItem): string | undefined {
  if (item.kind === 'tool') {
    const arg = primaryArg(item.name, item.input);
    return truncateMiddle(arg.length > 0 ? `${item.name} ${arg}` : item.name, OPERATION_MAX);
  }
  if (item.kind === 'subagent') {
    const target = item.description.length > 0 ? item.description : item.agentType;
    return truncateMiddle(`Delegating: ${target}`, OPERATION_MAX);
  }
  if (item.kind === 'assistant-text') return 'Responding';
  if (item.kind === 'thinking') return 'Thinking';
  return undefined;
}

/**
 * Operation text for the delegated work in flight. Only running tasks count:
 * a settled task's last tool is history, and the line describes now.
 */
function taskOperationFor(tasks: TaskSummary[] | undefined): string | undefined {
  if (tasks === undefined) return undefined;
  const running = tasks.filter((task) => task.state === 'running');
  const first = running[0];
  if (first === undefined) return undefined;
  const detail = first.detail ?? first.lastToolName;
  const text = detail === undefined ? first.label : `${first.label}: ${detail}`;
  const others = running.length - 1;
  return truncateMiddle(others > 0 ? `${text} +${others}` : text, OPERATION_MAX);
}

export function statusLineReduce(
  state: StatusLineState,
  event: StatusLineEvent,
): StatusLineState {
  switch (event.type) {
    case 'status': {
      if (event.status !== 'running') return IDLE_STATUS_LINE;
      // A restatement of 'running' is the same turn still going; keeping the
      // original start time is what makes elapsed a turn duration rather than
      // a time-since-last-event.
      if (state.running) return state;
      return { running: true, startedAt: event.now };
    }
    case 'append':
    case 'replace': {
      if (!state.running) return state;
      if (event.type === 'replace') {
        // A settled item is no longer what the session is doing. Only the item
        // that owns the current text clears it; an older tool's result landing
        // late must not wipe a newer operation.
        const settled = 'status' in event.item && event.item.status !== 'pending';
        if (settled && state.operationItemId === event.item.id) {
          const next = { ...state };
          delete next.operation;
          delete next.operationItemId;
          return next;
        }
        return state;
      }
      const operation = operationFor(event.item);
      if (operation === undefined) return state;
      return { ...state, operation, operationItemId: event.item.id };
    }
    case 'delta': {
      if (!state.running) return state;
      const operation = event.channel === 'text' ? 'Responding' : 'Thinking';
      if (state.operation === operation && state.operationItemId === undefined) return state;
      const next = { ...state, operation };
      delete next.operationItemId;
      return next;
    }
    case 'tasks': {
      const taskOperation = taskOperationFor(event.tasks);
      if (taskOperation === state.taskOperation) return state;
      const next = { ...state };
      if (taskOperation === undefined) delete next.taskOperation;
      else next.taskOperation = taskOperation;
      return next;
    }
  }
}

/** The operation the line shows: delegated work first, then the main stream. */
export function statusLineOperation(state: StatusLineState): string {
  return state.taskOperation ?? state.operation ?? DEFAULT_OPERATION;
}

/** Milliseconds the current turn has been running, when its start is known. */
export function statusLineElapsedMs(state: StatusLineState, now: number): number | undefined {
  if (!state.running || state.startedAt === undefined) return undefined;
  const elapsed = now - state.startedAt;
  return elapsed >= 0 ? elapsed : undefined;
}
