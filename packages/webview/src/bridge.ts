// Typed postMessage bridge between the webview and the extension host.

import type { ChainSummary, ChatItem, Session } from '@vsagent/protocol';

export interface CommandInfo {
  name: string;
  description?: string;
  source: string;
}

export interface FileSuggestion {
  path: string;
  relative: string;
}

export interface ModelChoice {
  value: string;
  displayName: string;
  description?: string;
}

/** One curated row of the resolved settings chain, with the tier that supplied it. */
export interface SettingsEntry {
  key: string;
  value: unknown;
  source: 'user' | 'project' | 'local' | 'managed' | 'flag';
  /** Settings file the value came from, when it came from a file. */
  path?: string;
}

/** Start-option facts held by the attached runner; lost on daemon restart. */
export interface SettingsOverrides {
  model?: string;
  permissionMode?: string;
}

/** Host -> webview. */
export type HostMessage =
  /** `earlier` present means the snapshot is a tail window; page back with loadEarlier. */
  | { type: 'snapshot'; session: Session; items: ChatItem[]; earlier?: { cursor: string } }
  /** A backward page: prepend items; absent `earlier` means the beginning was reached. */
  | { type: 'earlier'; items: ChatItem[]; earlier?: { cursor: string } }
  | { type: 'append'; item: ChatItem }
  | { type: 'replace'; item: ChatItem }
  | { type: 'session'; session: Session }
  | { type: 'delta'; channel: 'text' | 'thinking'; textDelta: string }
  | { type: 'permission'; requestId: string; toolName: string; input: unknown }
  | { type: 'permissionResolved'; requestId: string }
  | { type: 'commands'; commands: CommandInfo[] }
  | { type: 'models'; models: ModelChoice[] }
  | { type: 'fileSuggestions'; query: string; files: FileSuggestion[] }
  | { type: 'sendFailed'; message: string }
  | { type: 'permissionMode'; mode: string }
  | {
      type: 'settings';
      cwd: string;
      entries: SettingsEntry[];
      overrides: SettingsOverrides;
    }
  /** getSettings failed; the panel should show this instead of staying on the loading placeholder. */
  | { type: 'settingsError'; message: string }
  /**
   * A subagent's sidecar transcript, answering loadSubagentTranscript. Both
   * identifiers come back when they are known — a request addressed by
   * toolUseId learns its agentId only here, and the row that asked may hold
   * only the other one.
   */
  | {
      type: 'subagentTranscript';
      agentId: string;
      toolUseId?: string;
      items: ChatItem[];
      summary: ChainSummary;
    }
  /**
   * The sidecar read failed; the row that asked for it shows this. Echoes the
   * identifiers the request carried, since a failed read resolves neither.
   */
  | { type: 'subagentTranscriptError'; agentId?: string; toolUseId?: string; message: string }
  /**
   * A stopTask the daemon refused. The row re-arms its Cancel and explains,
   * rather than leaving a disabled button that will never settle.
   */
  | { type: 'taskStopFailed'; taskId: string; message: string }
  | { type: 'error'; message: string };

/** Webview -> host. */
export type ViewMessage =
  | { type: 'ready' }
  | { type: 'send'; text: string }
  | { type: 'interrupt' }
  | {
      type: 'respondPermission';
      requestId: string;
      behavior: 'allow' | 'deny';
      /** For allow: tool input to run with (e.g. AskUserQuestion answers filled in). */
      updatedInput?: unknown;
      message?: string;
    }
  | { type: 'queryFiles'; query: string }
  | { type: 'openFile'; path: string; line?: number }
  | { type: 'openDiff'; path: string; toolUseId: string; timestamp?: string }
  | { type: 'setPermissionMode'; mode: string }
  | { type: 'setModel'; model: string }
  /** Read the session's resolved settings chain; answered with a 'settings' message. */
  | { type: 'getSettings' }
  /** Branch the session at this transcript message uuid (inclusive). */
  | { type: 'forkFrom'; atUuid: string }
  /** Fetch the page of transcript items before this byte-offset cursor. */
  | { type: 'loadEarlier'; cursor: string }
  /**
   * Read a subagent's sidecar transcript, addressed by the agentId that is
   * also its live task id, by the toolUseId of the Agent call that spawned
   * it, or by both. About a third of subagents have no sidecar metadata and
   * so no agentId in the transcript; the daemon reaches those through the
   * agentId named in the Agent call's result text. Read-only: a sidecar
   * carries the parent session's id, so there is no session behind it to open.
   */
  | { type: 'loadSubagentTranscript'; agentId?: string; toolUseId?: string }
  /** Stop one delegated task, leaving the rest of the turn running. */
  | { type: 'stopTask'; taskId: string };

interface VsCodeApi {
  postMessage(message: ViewMessage): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

let api: VsCodeApi | undefined;

export function vscodeApi(): VsCodeApi {
  if (api === undefined) {
    api =
      typeof acquireVsCodeApi === 'function'
        ? acquireVsCodeApi()
        : { postMessage: (m) => console.log('postMessage', m) }; // dev harness in a plain browser
  }
  return api;
}

export function onHostMessage(handler: (message: HostMessage) => void): () => void {
  const listener = (event: MessageEvent): void => {
    handler(event.data as HostMessage);
  };
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}
