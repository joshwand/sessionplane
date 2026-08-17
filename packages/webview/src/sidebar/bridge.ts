// Typed postMessage bridge between the sidebar webview view and the extension
// host. Separate from the chat panel's bridge: the two webviews carry
// different traffic, and each acquires its own vscode api handle.

import type { Session, SessionScope } from '@vsagent/protocol';

/** Host -> sidebar view. */
export type SidebarHostMessage =
  /** The whole session list, from sessions.list. Clears any status text. */
  | { type: 'sessions'; sessions: Session[] }
  /** One session changed, from session.updated. */
  | { type: 'sessionUpsert'; session: Session }
  | { type: 'pinned'; sessionIds: string[] }
  | { type: 'scope'; scope: SessionScope }
  /**
   * Absolute paths of the open workspace folders. A host-only fact the view
   * cannot read for itself, and the workspace scope needs it.
   */
  | { type: 'workspaceRoots'; roots: string[] }
  /**
   * Text that stands in for the list: the daemon connection states
   * ("Connecting…", "Reconnecting…") and the missing-bundle case. Sending a
   * session list clears it.
   */
  | { type: 'status'; text: string };

/** Sidebar view -> host. */
export type SidebarViewMessage =
  /**
   * The view is listening. A WebviewView is resolved after the host already
   * holds sessions, and can be re-resolved, so the host answers this with the
   * full state rather than assuming the view saw the pushes.
   */
  | { type: 'ready' }
  | { type: 'openSession'; sessionId: string };

interface VsCodeApi {
  postMessage(message: SidebarViewMessage): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

let api: VsCodeApi | undefined;

export function sidebarVscodeApi(): VsCodeApi {
  if (api === undefined) {
    api =
      typeof acquireVsCodeApi === 'function'
        ? acquireVsCodeApi()
        : { postMessage: (m) => console.log('postMessage', m) }; // dev harness in a plain browser
  }
  return api;
}

export function onSidebarHostMessage(handler: (message: SidebarHostMessage) => void): () => void {
  const listener = (event: MessageEvent): void => {
    handler(event.data as SidebarHostMessage);
  };
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}
