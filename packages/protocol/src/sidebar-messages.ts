// The postMessage traffic between the extension host and the sessions sidebar
// webview. One definition both ends compile against: the host posts
// SidebarHostMessage and parses SidebarViewMessage, and the webview does the
// reverse, so a change to either union has to type-check on both sides at once.
// This lives with the other wire contracts rather than in either endpoint,
// which is what keeps the two ends from drifting apart silently.

import type { Session } from './types.js';
import type { SessionScope } from './session-view.js';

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
