// Opt-in Enter-to-visible latency tracing. Every trace log line shape lives
// here so the instrumentation is easy to find and remove. Disabled unless
// SESSIONPLANE_TRACE_LATENCY=1 in the daemon's environment.

import { log } from './log.js';

/** Environment variable that enables latency tracing. */
export const LATENCY_TRACE_ENV = 'SESSIONPLANE_TRACE_LATENCY';

/** How a transcript watcher callback was triggered. */
export type TraceTriggerSource = 'watch' | 'poll';

export function latencyTraceEnabled(): boolean {
  return process.env[LATENCY_TRACE_ENV] === '1';
}

function emit(fields: Record<string, unknown>): void {
  log('info', `latency-trace ${JSON.stringify({ ...fields, wall: Date.now() })}`);
}

/** D1: sessions.send / interruptAndSend entered the daemon. */
export function traceRpcEntered(rpc: string, sessionId: string, clientMessageId: string | undefined): void {
  if (!latencyTraceEnabled()) return;
  emit({ mark: 'D1', rpc, sessionId, id: clientMessageId });
}

/** D2: the daemon is calling runner.send. */
export function traceRunnerSend(rpc: string, sessionId: string, clientMessageId: string | undefined): void {
  if (!latencyTraceEnabled()) return;
  emit({ mark: 'D2', rpc, sessionId, id: clientMessageId });
}

/** D4: a user item was appended to a session feed. */
export function traceFeedUserItem(fields: {
  /** Transcript path (Claude) or thread id (Codex). */
  feed: string;
  itemId: string;
  source: TraceTriggerSource | undefined;
  fileMtimeMs: number | undefined;
  /** Wall time at drain, before the mtime stat. */
  drainWall?: number;
  clientId?: string;
}): void {
  if (!latencyTraceEnabled()) return;
  emit({ mark: 'D4', ...fields });
}
