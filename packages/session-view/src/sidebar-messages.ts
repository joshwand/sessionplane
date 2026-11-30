// The postMessage traffic between the extension host and the sessions sidebar
// webview. One definition both ends compile against: the host posts
// SidebarHostMessage and parses SidebarViewMessage, and the webview does the
// reverse, so a change to either union has to type-check on both sides at once.
// This lives with the other wire contracts rather than in either endpoint,
// which is what keeps the two ends from drifting apart silently.

import type { SearchHit, Session } from '@sessionplane/protocol';
import type { SessionScope } from './session-view.js';

/**
 * Where a transcript search looks, as `sessions.search` takes it. The view
 * builds this from the scope chip rather than sending the chip's name, because
 * the chip is a rule about sessions and the RPC wants the sessions themselves.
 */
export interface SidebarSearchScope {
  projectPath?: string;
  sessionIds?: string[];
  since?: string;
}

/**
 * Which fields a transcript search widens beyond the defaults, as the results
 * header's toggles set them (B43 increment 5). Mirrors `sessions.search`'s own
 * `fields` param one-for-one — a key left out means the daemon's own default
 * for it (tool output off, thinking on) — which is the whole of what this type
 * is for: the view has nothing of its own to add to the RPC's shape.
 *
 * `toolInputs` and `subagents` are on the RPC but not here: tool inputs stay
 * on with no control offered, and subagents are refused by the daemon (see
 * `SearchParamsError` in `packages/daemon/src/search.ts`), so a toggle for
 * either would be a control with nothing to change or nothing but an error
 * behind it.
 */
export interface SidebarSearchFields {
  toolOutputs?: boolean;
  thinking?: boolean;
}

/**
 * What the daemon says about how much of the store an answer covers. Copied
 * from the RPC's result rather than re-derived, and carried across the bridge
 * unrounded: the footer the view draws from it is the only place a user learns
 * a search was cut short.
 */
export interface SidebarSearchStats {
  filesScanned: number;
  filesTotal: number;
  elapsedMs: number;
  truncated: boolean;
}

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
  | { type: 'taskStopFailed'; sessionId: string; taskId: string; message: string }
  /**
   * What `sessions.search` answered. The requestId is the one the view sent, so
   * an answer to a search the user has already moved past is dropped rather
   * than drawn: a stale result is indistinguishable from a fresh one once it is
   * on screen, and the query it belongs to is the only thing that tells them
   * apart. The stats ride along verbatim — the view has no other way to know
   * whether the answer covers the whole store.
   */
  | {
      type: 'searchResults';
      requestId: string;
      query: string;
      hits: SearchHit[];
      stats: SidebarSearchStats;
      warnings?: string[];
    }
  /**
   * The search could not be answered: the daemon refused the params, the
   * connection is down, or the RPC failed. It is reported rather than left to
   * arrive as an empty hit list, which on screen is the same picture as a
   * search that ran and found nothing.
   */
  | { type: 'searchFailed'; requestId: string; query: string; message: string };

/** Sidebar view -> host. */
export type SidebarViewMessage =
  /**
   * The view is listening. A WebviewView is resolved after the host already
   * holds sessions, and can be re-resolved, so the host answers this with the
   * full state rather than assuming the view saw the pushes.
   */
  | { type: 'ready' }
  /**
   * Open a session's chat, optionally jumping to one transcript record inside
   * it (B43 increment 4). `soft` asks the host to reuse the sidebar's one
   * soft-open slot, matching Explorer's replace-on-next-click behaviour.
   * Search hits and task navigation are durable opens instead.
   */
  | {
      type: 'openSession';
      sessionId: string;
      soft?: boolean;
      jump?: { uuid: string; cursor: string };
    }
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
   * Mark sessions read or unread, from a row's Mark read / Mark unread
   * actions and the Mark all read control. The host forwards it to the
   * daemon's `sessions.markRead`; the daemon owns the state and republishes
   * the changed sessions, so the view waits for that update to redraw.
   */
  | { type: 'setRead'; sessionIds: string[]; read: boolean }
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
    }
  /**
   * Search the transcripts themselves, through `sessions.search`. The view
   * cannot speak JSON-RPC, so the host makes the call and posts the answer
   * back against the same requestId.
   *
   * The scope is resolved here rather than in the host: the chip is a rule
   * about the session list the view is holding, and the RPC takes the sessions
   * that rule selects. Absent means the whole store.
   *
   * The caps are sent explicitly rather than left to the daemon's defaults,
   * because the view has to know what `maxHitsPerSession` was to say truthfully
   * that a session's hits stop at a limit rather than at its last match.
   */
  | {
      type: 'searchTranscripts';
      requestId: string;
      query: string;
      scope?: SidebarSearchScope;
      fields?: SidebarSearchFields;
      maxHits: number;
      maxHitsPerSession: number;
    };
