// The postMessage traffic between the extension host and the sessions sidebar
// webview. One definition both ends compile against: the host posts
// SidebarHostMessage and parses SidebarViewMessage, and the webview does the
// reverse, so a change to either union has to type-check on both sides at once.
// This lives with the other wire contracts rather than in either endpoint,
// which is what keeps the two ends from drifting apart silently.

import type { Session } from '@vsagent/protocol';
import type { SessionScope } from './session-view.js';

/** Host -> sidebar view. */
export type SidebarHostMessage =
  /** The whole session list, from sessions.list. Clears any status text. */
  | { type: 'sessions'; sessions: Session[] }
  /** One session changed, from session.updated. */
  | { type: 'sessionUpsert'; session: Session }
  /**
   * One session is gone, from session.removed: its transcript was deleted or
   * the daemon dropped it. The view drops the row rather than waiting for the
   * next full list.
   */
  | { type: 'sessionRemoved'; sessionId: string }
  | { type: 'pinned'; sessionIds: string[] }
  /**
   * The manual archive state: both the sessions manually archived and the
   * sessions manually exempted from auto-archive, carried together the way
   * `pinned` carries the one list it needs. Mirrors the pin push in shape
   * and timing — sent on every change and on the view's handshake.
   */
  | { type: 'archived'; archivedSessionIds: string[]; unarchivedSessionIds: string[] }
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
  | { type: 'status'; text: string }
  /**
   * The search affordance was asked for from outside the view — the title-bar
   * search button, which is where a webview view's icon buttons have to live
   * because VS Code draws the title bar itself.
   */
  | { type: 'focusSearch' }
  /**
   * A `sessions.stopTask` the view asked for was refused. Success stays silent
   * — the session update carrying the task's stopped state is what redraws the
   * row — but a refusal used to reach the view as silence too, so the stop
   * control sat disabled until a timeout handed it back. This is the answer
   * that was missing: it hands the control back at once and gives the view
   * something to say about why.
   */
  | { type: 'taskStopFailed'; sessionId: string; taskId: string; message: string };

/** Sidebar view -> host. */
export type SidebarViewMessage =
  /**
   * The view is listening. A WebviewView is resolved after the host already
   * holds sessions, and can be re-resolved, so the host answers this with the
   * full state rather than assuming the view saw the pushes.
   */
  | { type: 'ready' }
  | { type: 'openSession'; sessionId: string }
  /**
   * A scope chip was chosen. The host owns the scope — it persists it in
   * workspaceState — so the view asks rather than deciding, and re-renders on
   * the `scope` push that comes back.
   */
  | { type: 'setScope'; scope: SessionScope }
  /**
   * Pin or unpin a session. The pins live in the host's globalState, so this
   * is the same round trip the native context menu takes, reachable from the
   * keyboard without opening a menu.
   */
  | { type: 'setPinned'; sessionId: string; pinned: boolean }
  /**
   * Archive or unarchive a session, mirroring `setPinned`. `archived: true`
   * files the session under the manually-archived list; `archived: false`
   * files it under the manually-exempted list instead of merely clearing it,
   * which is what keeps the heuristic from re-archiving it right back.
   */
  | { type: 'setArchived'; sessionId: string; archived: boolean }
  /**
   * Archive every session currently listed under one project group, from the
   * group row's own control or its native context menu. There is no bulk
   * unarchive to go with it — only archiving groups sessions this way — and
   * the ids are the ones the view already rendered under that group, so the
   * host's confirmation names the exact count the user was looking at rather
   * than recomputing the group's membership itself. The project's display
   * name rides along for that confirmation to name.
   */
  | { type: 'archiveGroup'; projectName: string; sessionIds: string[] }
  /**
   * Stop one delegated task from its nested row, through the existing
   * `sessions.stopTask` RPC. The task is named by the session it belongs to
   * and the substrate's own task id, which is what that RPC takes. Success is
   * silent: the substrate settles the task and the session update carrying its
   * stopped state is what redraws the row.
   */
  | { type: 'stopTask'; sessionId: string; taskId: string }
  /**
   * Read one subagent's sidecar transcript, from a task row that has no live
   * handle on the work it names. The session is the one that spawned the
   * subagent — a sidecar carries its parent's session id, so this opens that
   * session's panel and shows the sidecar inside it rather than opening a
   * session of its own.
   *
   * Either identifier addresses the sidecar, which is why both are optional
   * and shaped to match the `sessions.subagentTranscript` params: the agentId
   * names the sidecar file directly, and when no sidecar metadata named one —
   * roughly a third of subagents — the daemon resolves the toolUseId through
   * the agentId written into the Agent call's result text. The label is the
   * row's own title, so the panel has something to name the run before the
   * transcript arrives.
   */
  | {
      type: 'openSubagent';
      sessionId: string;
      label: string;
      agentId?: string;
      toolUseId?: string;
    };
