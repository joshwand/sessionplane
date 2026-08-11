// JSON-RPC 2.0 surface between clients (VS Code extension, future web) and the daemon.
// Requests flow client -> daemon; notifications flow daemon -> client (see events.ts).

import type { ChatItem, DaemonStatus, PermissionResponse, ProjectRef, Session } from './types.js';

export interface RpcRequestMap {
  'daemon.status': { params: Record<string, never>; result: DaemonStatus };
  'projects.list': { params: Record<string, never>; result: ProjectRef[] };
  'sessions.list': { params: { projectPath?: string }; result: Session[] };
  /**
   * Subscribe to a session's chat stream. Returns a snapshot of the most recent
   * items plus a cursor; subsequent changes arrive as chat.* notifications.
   */
  'sessions.subscribe': {
    params: { sessionId: string; tail?: number };
    result: { items: ChatItem[]; cursor: string; session: Session };
  };
  'sessions.unsubscribe': { params: { sessionId: string }; result: { ok: true } };
  /** Attach a runner to an existing session so it can accept messages. */
  'sessions.resume': { params: { sessionId: string }; result: { ok: true } };
  /**
   * Start a brand-new session: attaches a live runner immediately; the
   * transcript appears on disk after the first send.
   */
  'sessions.create': {
    params: {
      cwd: string;
      /** Create a fresh git worktree under <repo>/.claude/worktrees and run the session there. */
      worktree?: boolean;
      model?: string;
      permissionMode?: string;
    };
    result: { session: Session };
  };
  'sessions.send': { params: { sessionId: string; text: string }; result: { ok: true } };
  'sessions.interrupt': { params: { sessionId: string }; result: { ok: true } };
  /** Change the live runner's permission mode (default | acceptEdits | plan | bypassPermissions). */
  'sessions.setPermissionMode': {
    params: { sessionId: string; mode: string };
    result: { ok: true };
  };
  'permissions.respond': { params: PermissionResponse; result: { ok: true } };
  /**
   * Pre-edit backups CC kept for a file in this session
   * (~/.claude/file-history), newest last. mtime is the backup write time.
   */
  'fileHistory.versions': {
    params: { sessionId: string; filePath: string };
    result: { versions: { version: number; mtime: string }[] };
  };
  'fileHistory.read': {
    params: { sessionId: string; filePath: string; version: number };
    result: { content: string };
  };
  /** Slash commands available for a project (built-ins + user + project commands/skills). */
  'commands.list': {
    params: { projectPath?: string };
    result: { name: string; description?: string; source: string }[];
  };
}

export type RpcMethod = keyof RpcRequestMap;

export interface JsonRpcRequest<M extends RpcMethod = RpcMethod> {
  jsonrpc: '2.0';
  id: number | string;
  method: M;
  params: RpcRequestMap[M]['params'];
}

export interface JsonRpcSuccess<M extends RpcMethod = RpcMethod> {
  jsonrpc: '2.0';
  id: number | string;
  result: RpcRequestMap[M]['result'];
}

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcError {
  jsonrpc: '2.0';
  id: number | string | null;
  error: JsonRpcErrorObject;
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcError;

export const RpcErrorCodes = {
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  InternalError: -32603,
  // Application errors
  SessionNotFound: -32000,
  SessionBusyElsewhere: -32001, // an external live process owns this session
  NotAttached: -32002, // send/interrupt on a session with no runner
  AuthRequired: -32003,
} as const;
