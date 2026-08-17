// Sidebar view state: what the host has pushed, and the flat row list the view
// renders from it. Both halves are pure so they can be tested without a DOM.
// The grouping, scope and archive rules come from @vsagent/protocol's
// session-view module, shared with the extension host's native tree.

import {
  DEFAULT_SCOPE,
  DESCRIPTION_SEPARATOR,
  buildSessionTree,
  otherProjectDescription,
  projectDescription,
  relativeTime,
  type Session,
  type SessionScope,
  type SessionStatus,
} from '@vsagent/protocol';

import type { SidebarHostMessage } from './bridge.js';

export interface SidebarState {
  sessions: Session[];
  pinnedSessionIds: string[];
  scope: SessionScope;
  workspaceRoots: string[];
  /** Stands in for the list while set: connection states and the missing bundle. */
  status: string | undefined;
}

export const initialSidebarState: SidebarState = {
  sessions: [],
  pinnedSessionIds: [],
  scope: DEFAULT_SCOPE,
  workspaceRoots: [],
  status: 'Connecting to daemon…',
};

/** Folds one host message into the view state. Never mutates the state given. */
export function applySidebarMessage(
  state: SidebarState,
  message: SidebarHostMessage,
): SidebarState {
  switch (message.type) {
    case 'sessions':
      return { ...state, sessions: [...message.sessions], status: undefined };
    case 'sessionUpsert': {
      // An upsert that arrives while a status stands in for the list must not
      // half-reveal the list; the status clears on the next full push.
      const index = state.sessions.findIndex((s) => s.sessionId === message.session.sessionId);
      const sessions =
        index === -1
          ? [...state.sessions, message.session]
          : state.sessions.map((s, i) => (i === index ? message.session : s));
      return { ...state, sessions };
    }
    case 'pinned':
      return { ...state, pinnedSessionIds: [...message.sessionIds] };
    case 'scope':
      return { ...state, scope: message.scope };
    case 'workspaceRoots':
      return { ...state, workspaceRoots: [...message.roots] };
    case 'status':
      return { ...state, status: message.text };
  }
}

/**
 * A row of the rendered list. Stage 1 renders these flat: group and project
 * headers are rows of their own rather than containers, and task rows are not
 * rendered yet.
 */
export type SidebarRow =
  | { kind: 'heading'; id: string; label: string; description: string }
  | {
      kind: 'session';
      id: string;
      sessionId: string;
      title: string;
      description: string;
      pinned: boolean;
    }
  | { kind: 'message'; id: string; text: string };

const STATUS_WORDS: Record<SessionStatus, string> = {
  running: 'running',
  'needs-input': 'needs you',
  idle: 'idle',
  done: 'done',
  error: 'failed',
  unknown: '',
};

/** The one meta line a stage-1 row carries: state, then how long ago. */
export function sessionRowDescription(session: Session, now: number = Date.now()): string {
  return [STATUS_WORDS[session.status], relativeTime(session.lastActivityAt, now)]
    .filter((part) => part !== '')
    .join(DESCRIPTION_SEPARATOR);
}

/**
 * The rows to render for a state. A status message stands in for the whole
 * list, matching what the native tree did with its message row.
 */
export function sidebarRows(state: SidebarState, now: number = Date.now()): SidebarRow[] {
  if (state.status !== undefined) {
    return [{ kind: 'message', id: 'status', text: state.status }];
  }
  const nodes = buildSessionTree({
    sessions: state.sessions,
    pinnedSessionIds: state.pinnedSessionIds,
    scope: state.scope,
    workspaceRoots: state.workspaceRoots,
    now,
  });
  const pinned = new Set(state.pinnedSessionIds);
  const rows: SidebarRow[] = [];
  const pushSessions = (groupId: string, sessions: readonly Session[]): void => {
    for (const session of sessions) {
      rows.push({
        kind: 'session',
        id: `${groupId}/${session.sessionId}`,
        sessionId: session.sessionId,
        title: session.title,
        description: sessionRowDescription(session, now),
        pinned: pinned.has(session.sessionId),
      });
    }
  };
  for (const node of nodes) {
    switch (node.kind) {
      case 'group':
        rows.push({
          kind: 'heading',
          id: `group:${node.id}`,
          label: node.label,
          description: node.description,
        });
        pushSessions(node.id, node.sessions);
        break;
      case 'project':
        rows.push({
          kind: 'heading',
          id: `project:${node.project.rootPath}`,
          label: node.project.name,
          description: projectDescription(node),
        });
        pushSessions(node.project.rootPath, node.sessions);
        break;
      case 'other-project':
        rows.push({
          kind: 'heading',
          id: `other:${node.project.rootPath}`,
          label: node.project.name,
          description: otherProjectDescription(node),
        });
        break;
      case 'message':
        rows.push({ kind: 'message', id: `message:${rows.length}`, text: node.text });
        break;
      case 'session':
      case 'task':
        // buildSessionTree only returns these as children of the nodes above.
        break;
    }
  }
  return rows;
}
