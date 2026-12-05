// Server -> client notifications. Every event carries a monotonically increasing
// per-connection seq so clients can detect gaps and resubscribe.

import type { ChatItem, ModelShortlist, ModelShortlistKey, DaemonStatus, DetachedJob, PermissionRequestPayload, Session, TaskNode, TaskRef } from './types.js';

export interface EventEnvelope<T extends EventName = EventName> {
  jsonrpc: '2.0';
  method: T;
  params: EventMap[T] & { seq: number };
}

export interface EventMap {
  'session.updated': { session: Session };
  'session.removed': { sessionId: string };
  /** A key's starred or recent model IDs changed; sent to every connection. */
  'models.shortlistChanged': { key: ModelShortlistKey; shortlist: ModelShortlist };
  /** Recursive task-tree changes; only emitted when taskTree is advertised. */
  'tasks.updated': { node: TaskNode; revision: string };
  'tasks.removed': { ref: TaskRef; revision: string };
  /** Lightweight job projection update; emitted only when detachedJobs is advertised. */
  'job.updated': { job: DetachedJob; revision: string };
  'job.removed': { jobId: string; revision: string };
  /** Output range invalidation only: clients fetch text through jobs.readOutput. */
  'job.output': { jobId: string; start: string; end: string; bytes: number; lines?: number; at: string; revision: string };
  /** A complete new item appended to the conversation. */
  'chat.append': { sessionId: string; item: ChatItem; cursor: string };
  /** Streaming text growth on an existing item (assistant text or thinking). */
  'chat.delta': {
    sessionId: string;
    itemId: string;
    channel: 'text' | 'thinking';
    textDelta: string;
    cursor: string;
  };
  /** Authoritative replacement of an item (tool result arrived, subagent finished, delta coalescing fallback). */
  'chat.replace': { sessionId: string; item: ChatItem; cursor: string };
  'permission.request': { request: PermissionRequestPayload };
  'permission.resolved': { sessionId: string; requestId: string };
  'daemon.status': { status: DaemonStatus };
  /**
   * The daemon wants a fresh GitHub token for Copilot inference (an upstream
   * 401 with the `vscode` source). Clients answer with copilotInference.setCredential.
   */
  'copilotInference.credentialNeeded': Record<string, never>;
}

export type EventName = keyof EventMap;
