// Sidebar view: the session list the activity-bar view renders, laid out as
// mock 4a asks — project groups with a folder glyph and a count pill, over
// session rows of up to three lines whose typography tracks the session's
// state. A row click asks the host to open that session's chat.
//
// The list is an ARIA tree the keyboard can drive on its own: the native
// TreeView this replaced gave arrow-key navigation, type-to-search and the
// tree semantics for free, and a webview has to build all three. Rows carry
// data-vscode-context so a right-click gets the native VS Code menu rather
// than an in-view imitation of one.

import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';

import type { SidebarSearchFields } from '@sessionplane/session-view';

import { RunningGlyph } from '../RunningGlyph.js';
import { onSidebarHostMessage, sidebarVscodeApi, type SidebarViewMessage } from './bridge.js';
import {
  DEFAULT_SEARCH_THINKING,
  DEFAULT_SEARCH_TOOL_OUTPUTS,
  SEARCH_MAX_HITS,
  SEARCH_MAX_HITS_PER_SESSION,
  allExpanded,
  ancestorRowIds,
  anyRowExpanded,
  applySearchMessage,
  applySidebarMessage,
  branchChipName,
  branchChipTitle,
  canSearch,
  initialSidebarState,
  expansionKey,
  isSearchFooterRow,
  isTreeRow,
  rowExpanded,
  rowIdentity,
  scopeChips,
  searchPromptLabel,
  searchScope,
  sidebarRows,
  startSearch,
  treeRowMeta,
  type GroupExpansion,
  type ScopeChip,
  type SessionActivityLine,
  type SidebarGroupRow,
  type SidebarHitRow,
  type SidebarHitSessionRow,
  type SidebarMessageRow,
  type SidebarRow,
  type SidebarSearch,
  type SidebarSessionRow,
  type SidebarTaskRow,
  type SidebarTreeRow,
  UNREAD_LABEL,
  unreadRowSessionIds,
} from './model.js';

/** What the daemon called the phrase on a row's activity line. */
type SidebarActivityKind = SessionActivityLine['kind'];

/** The rows that stand in for the list rather than taking part in the tree. */
function isMessageRow(row: SidebarRow): row is SidebarMessageRow {
  return row.kind === 'message';
}

/**
 * How often the rows re-read the clock.
 *
 * The times on the rows are relative ("2m", "3h"), and the daemon only speaks
 * when something happens, so a list nothing is touching would otherwise keep
 * showing the ages it had when it went quiet. A minute matches the sharpest
 * unit the rows render, so a tick is never off by more than one of them: an
 * unaligned tick can leave a whole minute standing for up to a minute past its
 * turn. The host used to do this by re-pushing the whole list on a timer; the
 * view holds everything it needs to answer the question itself.
 */
const CLOCK_TICK_MS = 60_000;

/** Twisty glyphs: open, has children to open, and leaf. */
const TWISTY_OPEN = '⌄';
const TWISTY_CLOSED = '›';
const TWISTY_LEAF = '·';

/** The folder outline both the project rows and the archive bucket draw. */
const FOLDER_PATH = 'M1.5 3.6h4.2l1.3 1.6h7.5v7.2h-13z';

/**
 * The glyph the activity line opens with, one per kind of thing the daemon
 * says it is describing.
 *
 * Mock 4a draws a fixed pencil here, but the daemon's `SessionActivity` carries
 * a kind alongside the sentence, and a pencil in front of "waiting on your
 * answer" asserts an edit that is not happening. So the pencil stays for the
 * kind it was drawn for and the other three kinds get a mark of their own. The
 * glyph adds nothing an assistive technology needs — the phrase beside it names
 * its own verb — so it is drawn aria-hidden.
 */
const ACTIVITY_GLYPHS: Record<SidebarActivityKind, string> = {
  running: '✎',
  'needs-input': '?',
  result: '✓',
  idle: '◦',
};

/** The glyph in the search field, mock 1a's collapsed-search affordance. */
const SEARCH_GLYPH = '⌕';

/**
 * The one control that opens or shuts the whole list, and what it answers to.
 *
 * A native TreeView gets collapse-all from VS Code for nothing, and it is
 * collapse-only; a hand-built tree has to draw it, and having drawn it there is
 * no reason to leave the other direction out. Which way it goes is read from
 * the list rather than remembered: with anything open the press shuts
 * everything, and from a shut list it opens everything. The chevrons are the
 * twisties' own vocabulary, pointing the way the press moves the list.
 */
const EXPAND_ALL_GLYPH = '⌄';
const COLLAPSE_ALL_GLYPH = '⌃';
const EXPAND_ALL_LABEL = 'Expand all';
const COLLAPSE_ALL_LABEL = 'Collapse all';

const SEARCH_PLACEHOLDER = 'Filter sessions…';

/** Accessible name of the tree, and of the search field. */
const TREE_LABEL = 'Agent sessions';
const SEARCH_LABEL = 'Filter sessions';

/**
 * The pin shortcut, as the physical key it rides and as aria-keyshortcuts
 * spells it. It takes a modifier because the bare printable keys belong to
 * type-to-search — a capital P has to be able to reach the search field like
 * any other character — and it is matched by key code rather than by the
 * character produced, because Alt on macOS produces a different character for
 * every letter. Only session rows announce it: aria-keyshortcuts states the
 * shortcuts of the element carrying it, and pinning is something only a
 * session row can do.
 */
const PIN_KEY_CODE = 'KeyP';
const PIN_KEY_SHORTCUT = 'Alt+P';

/**
 * The pin toggle a session row draws at the end of its title line, and the
 * names it answers to.
 *
 * The native TreeView this replaced got a hover pin from a `"group": "inline"`
 * menu contribution, and a webview view has no such thing, so the row draws the
 * affordance itself. The name states the action the press performs rather than
 * the state the row is in, which is what a reader hearing the row read out
 * needs; aria-pressed carries the state alongside it.
 */
const PIN_PATH = 'M6 2h4v3l1.5 2.5v1.5h-3v4l-.5 1-.5-1v-4h-3V7.5L6 5z';
const PIN_LABEL = 'Pin session';
const UNPIN_LABEL = 'Unpin session';

/**
 * The archive toggle a session row draws next to its pin, and the names it
 * answers to.
 *
 * It follows the pin's own reasoning exactly: no menu contribution reaches a
 * webview row, so the row draws the affordance itself, named for the action
 * a press performs rather than for the row's current state. Unlike the pin
 * it has no keyboard shortcut of its own — Alt+P has no archive analogue,
 * and inventing one risks colliding with a shortcut VS Code or the OS
 * already owns — so the button is the only route to it besides the native
 * context menu.
 */
const ARCHIVE_PATH = 'M2 3h12v2.4H2zM3.2 6.4h9.6v6.6H3.2z';
const ARCHIVE_LABEL = 'Archive session';
const UNARCHIVE_LABEL = 'Unarchive session';

/**
 * The bulk-archive control a project group header draws, next to its count
 * pill. It shares the session row's archive glyph — one shape means one
 * action across the sidebar — and always reads as "archive", since there is
 * no bulk unarchive to name the opposite of. The host confirms before doing
 * anything, so the label states only what the press asks for.
 */
const ARCHIVE_GROUP_LABEL = 'Archive all sessions';

/**
 * The read-state controls. A session row offers the opposite of its current
 * state; a project header and the toolbar offer Mark all read for their scope.
 * They post the ask and draw nothing of their own: the daemon republishes the
 * session and the dot follows `Session.unread`.
 */
const MARK_READ_LABEL = 'Mark read';
const MARK_UNREAD_LABEL = 'Mark unread';
const MARK_ALL_READ_LABEL = 'Mark all read';
const MARK_READ_PATH = 'M3 8.5l3.2 3.2L13 5';

/**
 * The stop control on a running tool-run's row, and the shortcut that reaches
 * it from the keyboard.
 *
 * It is the same arrangement the pin is: a button held out of the tab order
 * inside its treeitem, because Tab enters a tree once and the arrow keys do the
 * rest. Task rows are not in the native context menu either, so without a
 * shortcut of their own the control would be pointer-only. The key is matched
 * by code rather than by the character produced, for the same reason the pin's
 * is: Alt on macOS produces a different character for every letter.
 */
const STOP_KEY_CODE = 'KeyS';
const STOP_KEY_SHORTCUT = 'Alt+S';
const STOP_LABEL = 'Stop task';
const STOP_PENDING_LABEL = 'Stopping task…';

/**
 * How long a stop stays pending before the control is handed back.
 *
 * Asking the daemon to stop a task settles as soon as it accepts the request,
 * and nothing is posted on the success path: what clears the control is the
 * task ending and its row saying so. A refusal says nothing at all — the
 * sidebar bridge has no channel for one — so a control left disabled on the
 * strength of the request alone would stay disabled for good. This is how long
 * it waits before deciding the answer is not coming and letting the user ask
 * again. The chat panel's cancel button waits the same way.
 */
const STOP_SETTLE_TIMEOUT_MS = 15_000;

/**
 * How long a refused stop stays on screen.
 *
 * The note is about a press the user has just made, so it belongs to that
 * moment: left up, it would still be there explaining a stop the user has since
 * forgotten about, above a row that has moved on. Long enough to be read at the
 * length these messages run to, and gone before it is stale.
 */
export const STOP_ERROR_TTL_MS = 10_000;

/** Names for the session twisty, which is the only pointer route to the tasks. */
const SHOW_TASKS_LABEL = 'Show tasks';
const HIDE_TASKS_LABEL = 'Hide tasks';

/** Names for the results-group twisty, which hides one session's snippets. */
const SHOW_MATCHES_LABEL = 'Show matches';
const HIDE_MATCHES_LABEL = 'Hide matches';

/**
 * The mark in front of the footer's truncation note.
 *
 * The note has to be legible as a warning without relying on the colour it is
 * drawn in, for the same reason the running spinner is a shape rather than a
 * pulse. It is aria-hidden: the sentence beside it says the same thing in
 * words, which is what a reader gets.
 */
const TRUNCATED_GLYPH = '⚠';

/**
 * How long a queued focus restore stays armed.
 *
 * It exists for the render or two it takes the rows it names to come back, and
 * past that the moment it belonged to has gone: firing it later would take
 * focus from wherever the user has since put it.
 */
export const PENDING_FOCUS_TTL_MS = 1_000;

/**
 * The webviewSection values the manifest's webview/context menus match on, and
 * the context keys their when-clauses read. VS Code hands whatever object sits
 * in data-vscode-context to the command as its argument, so these keys are
 * both the menu's filter and the command's parameters.
 */
const SESSION_MENU_SECTION = 'sessionplaneSession';
const PROJECT_MENU_SECTION = 'sessionplaneProject';

/** Context object for a session row's native menu. */
function sessionMenuContext(row: SidebarSessionRow): string {
  return JSON.stringify({
    webviewSection: SESSION_MENU_SECTION,
    preventDefaultContextMenuItems: true,
    sessionId: row.sessionId,
    sessionplanePinned: row.pinned,
    sessionplaneArchived: row.archived,
    ...(row.unread === undefined ? {} : { sessionplaneReadState: row.unread ? 'unread' : 'read' }),
    sessionplaneWorktree: row.isWorktree,
    sessionplaneNoTranscript: row.hasTranscript === false,
  });
}

/**
 * Context object for a project row's native menu, or none for other groups.
 *
 * `sessionplaneHasUnread` likewise gates Mark All Read, whose ids are
 * `unreadSessionIds`. `sessionplaneArchivable` is what the bulk-archive command's
 * when-clause gates
 * on: the section is `sessionplaneProject` on both a project header and the
 * hidden-project footer beneath a collapsed scope, and only the header has
 * sessions actually listed under it for the command to act on. `sessionIds`
 * and `projectName` ride along as the command's own arguments — the ids to
 * archive and the name its confirmation names — the same way a session row
 * hands its sessionId to the pin and archive commands.
 */
function groupMenuContext(row: SidebarGroupRow): string | undefined {
  if (row.projectPath === undefined) return undefined;
  return JSON.stringify({
    webviewSection: PROJECT_MENU_SECTION,
    preventDefaultContextMenuItems: true,
    projectPath: row.projectPath,
    projectName: row.label,
    sessionIds: row.sessionIds,
    sessionplaneArchivable: row.variant === 'project' && row.sessionIds.length > 0,
    unreadSessionIds: row.unreadSessionIds,
    sessionplaneHasUnread: row.variant === 'project' && row.unreadSessionIds.length > 0,
  });
}

export function Sidebar(): JSX.Element {
  const [state, dispatch] = useReducer(applySidebarMessage, initialSidebarState);
  const [expansion, setExpansion] = useState<GroupExpansion>(() => new Map());
  const [selectedSessionId, setSelectedSessionId] = useState<string | undefined>(undefined);
  const [now, setNow] = useState(() => Date.now());
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  /**
   * The transcript search the list is standing in for, or undefined for the
   * normal list. It lives here rather than in the reducer for the same reason
   * the query does: it is the view's own state, and the reducer answers for
   * what the host pushes.
   */
  const [search, setSearch] = useState<SidebarSearch | undefined>(undefined);
  /**
   * The results header's own toggles (B43 increment 5): whether tool output
   * and thinking blocks are searched. View-only state, like `query` above —
   * nothing here rides in workspaceState, because a toggle is a property of
   * one search, not of the workspace, and the query text next to it is not
   * persisted either. Defaults match the daemon's own — see
   * `DEFAULT_SEARCH_TOOL_OUTPUTS`/`DEFAULT_SEARCH_THINKING`.
   */
  const [searchFields, setSearchFields] = useState<Required<SidebarSearchFields>>({
    toolOutputs: DEFAULT_SEARCH_TOOL_OUTPUTS,
    thinking: DEFAULT_SEARCH_THINKING,
  });
  /**
   * Numbers each search request. The answer carries the id back, and an answer
   * that is not the one being waited on is dropped: a slow search for a query
   * the user has moved past would otherwise land on top of a fast one and be
   * indistinguishable from the right answer.
   */
  const searchSeq = useRef(0);
  /** Which row holds the tree's single tab stop (the roving tabindex). */
  const [activeRowId, setActiveRowId] = useState<string | undefined>(undefined);
  /**
   * The tasks a stop has been asked for and not yet seen answered, against the
   * moment each was asked. Held here rather than on the row because a task row
   * is remounted whenever its session moves group, and an in-flight stop must
   * not be forgotten by a repaint.
   */
  const [stopPending, setStopPending] = useState<ReadonlyMap<string, number>>(() => new Map());
  /**
   * What the host said about a stop it could not carry out, held until it
   * expires or another stop is asked for. One at a time: the note is about the
   * press that just happened, and a second refusal replaces the first rather
   * than stacking a list nobody asked for over the rows.
   */
  const [stopError, setStopError] = useState<string | undefined>(undefined);

  const searchInput = useRef<HTMLInputElement | null>(null);
  const rowElements = useRef(new Map<string, HTMLElement>());
  /**
   * The row focus goes back to once the search field closes, and the row it
   * came from. Both are refs rather than state because the callbacks that read
   * them must not be rebuilt every time the focus moves — the host-message
   * subscription hangs off one of them.
   */
  const focusedRow = useRef<string | undefined>(undefined);
  const searchReturn = useRef<string | undefined>(undefined);
  /**
   * A focus restore waiting for the row it names to be on screen, with the
   * moment it was armed so a restore that never found its row expires instead
   * of firing into whatever the user is doing later.
   */
  const pendingFocus = useRef<{ rowId: string | undefined; armedAt: number } | undefined>(
    undefined,
  );
  /**
   * The row that holds the keyboard, as the DOM has it rather than as the
   * roving tabindex does. A row that unmounts under the focus — filtered out
   * by the search, removed by the host, or torn down and rebuilt when its
   * block re-keys — drops the keyboard on the document body without an event
   * of any kind, and this is what that is detected against.
   *
   * The element is held alongside the id because the id alone cannot tell a
   * row that is still mounted from one that was remounted: a remount detaches
   * and re-attaches the ref inside the same commit, so by the time this effect
   * runs the id is back in the map pointing at a different element. Comparing
   * the element the focus was on against the one the map now holds is what
   * separates the two.
   */
  const domFocusedRow = useRef<{ rowId: string; element: HTMLElement } | undefined>(undefined);

  const openSearch = useCallback((seed?: string) => {
    pendingFocus.current = undefined;
    searchReturn.current = focusedRow.current;
    setSearchOpen(true);
    if (seed !== undefined) {
      setQuery(seed);
      // Typing is the local title filter, always. Results on screen belong to
      // whatever was searched for before this keystroke, so they go rather than
      // standing under a box that no longer says what they answer.
      setSearch(undefined);
    }
    // The field is mounted by the render this schedules, so the focus waits
    // for it rather than reaching for an element that is not there yet.
    queueMicrotask(() => {
      const input = searchInput.current;
      if (input === null) return;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
  }, []);

  useEffect(() => {
    const stop = onSidebarHostMessage((message) => {
      // Anything the host says is also a moment to re-read the clock. A hidden
      // webview's timers are throttled or suspended, so the tick below cannot
      // be relied on to have run: without this, the host's catch-up push on
      // re-show would redraw the rows against the stale clock they were
      // holding, and the times would still be the ones from before the view
      // was hidden.
      setNow(Date.now());
      dispatch(message);
      // An answer to a transcript search folds into the search state, which is
      // where the requestId a stale answer is dropped on is held.
      if (message.type === 'searchResults' || message.type === 'searchFailed') {
        setSearch((current) => applySearchMessage(current, message));
      }
      if (message.type === 'focusSearch') openSearch();
      else if (message.type === 'taskStopFailed') {
        // The ask has been answered, so the control goes back to the user now
        // rather than waiting out the timeout that covers a silent refusal.
        const { taskId } = message;
        setStopPending((current) => {
          if (!current.has(taskId)) return current;
          const next = new Map(current);
          next.delete(taskId);
          return next;
        });
        setStopError(message.message);
      }
    });
    // The host holds the session list before this view is resolved, and a view
    // can be re-resolved, so the handshake is what makes it push everything.
    sidebarVscodeApi().postMessage({ type: 'ready' });
    return stop;
  }, [openSearch]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, CLOCK_TICK_MS);
    // The view answers for its own visibility too, so the times are current the
    // moment it comes back rather than whenever the host next speaks: a view
    // parked long enough for its timers to be suspended has no other way to
    // know how much time passed while it was away.
    const onVisibilityChange = (): void => {
      if (document.visibilityState === 'visible') setNow(Date.now());
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  const rows = useMemo(
    () => sidebarRows({ ...state, query, search }, now, expansion),
    [state, query, search, now, expansion],
  );
  const treeRows = useMemo(() => rows.filter(isTreeRow), [rows]);
  const unreadIds = useMemo(() => unreadRowSessionIds(rows), [rows]);
  const messages = useMemo(() => rows.filter(isMessageRow), [rows]);
  const footer = useMemo(() => rows.find(isSearchFooterRow), [rows]);
  const meta = useMemo(() => treeRowMeta(rows), [rows]);
  const chips = useMemo(() => scopeChips(state, now), [state, now]);

  // The tab stop follows the rows: a row that scrolled out of the list on the
  // last push must not take the tree's only tab stop with it, or a Tab into
  // the list lands nowhere.
  //
  // Where it goes is the row itself wherever it now is, and failing that up the
  // tree rather than back to the top of it. A row id embeds the group the row
  // is drawn in, so a pin lifting a session into the pinned group gives the
  // same session a new id: the row the user was on is still there, and focus
  // belongs on it in its new place. Only a row that is genuinely gone — a
  // twisty closed over it, a runner detached and the expansion clamped shut —
  // falls back to what it sat under, which is where the ARIA practices put it.
  // The first row stands in when nothing it was nested under survived either.
  const activeRow = useMemo(
    () => treeRows.find((row) => row.id === activeRowId),
    [treeRows, activeRowId],
  );
  const rowIds = useMemo(() => new Set(treeRows.map((row) => row.id)), [treeRows]);
  const rowIdsByIdentity = useMemo(
    () => new Map(treeRows.map((row) => [rowIdentity(row), row.id])),
    [treeRows],
  );
  const activeAncestors = useRef<readonly string[]>([]);
  /** What the row holding the tab stop was, so a row that moved can be found. */
  const activeIdentity = useRef<string | undefined>(undefined);
  const focusedRowId =
    activeRow?.id ??
    rowIdsByIdentity.get(activeIdentity.current ?? '') ??
    activeAncestors.current.find((id) => rowIds.has(id)) ??
    treeRows[0]?.id ??
    undefined;

  // Read while the row is still rendered: once it has gone the meta map no
  // longer holds it, and with it the answer to where it sat.
  useEffect(() => {
    if (activeRow === undefined) return;
    activeAncestors.current = ancestorRowIds(activeRow.id, meta);
    activeIdentity.current = rowIdentity(activeRow);
  });

  /**
   * Lets go of a pending stop once it has been answered, or once it is clear
   * nothing is going to answer it.
   *
   * A task that has stopped no longer offers a stop, and a task whose row has
   * gone has ended one way or another; either is the answer. Failing both, the
   * wait above expires and the control is handed back, because a refusal
   * reaches this view as silence.
   */
  useEffect(() => {
    if (stopPending.size === 0) return undefined;
    const stoppable = new Set(
      treeRows
        .filter((row): row is SidebarTaskRow => row.kind === 'task' && row.affordance === 'stop')
        .map((row) => row.taskId),
    );
    const now = Date.now();
    const settled = [...stopPending].filter(
      ([taskId, askedAt]) => !stoppable.has(taskId) || now - askedAt >= STOP_SETTLE_TIMEOUT_MS,
    );
    if (settled.length > 0) {
      setStopPending((current) => {
        const next = new Map(current);
        for (const [taskId] of settled) next.delete(taskId);
        return next;
      });
      return undefined;
    }
    // Nothing has settled yet, so wake up when the longest wait runs out.
    const oldest = Math.min(...stopPending.values());
    const timer = setTimeout(
      () => setStopPending((current) => new Map(current)),
      STOP_SETTLE_TIMEOUT_MS - (now - oldest),
    );
    return () => clearTimeout(timer);
  }, [stopPending, treeRows]);

  // The note about a refused stop belongs to the press that drew it, so it goes
  // away on its own rather than standing over the rows for the rest of the
  // session.
  useEffect(() => {
    if (stopError === undefined) return undefined;
    const timer = setTimeout(() => setStopError(undefined), STOP_ERROR_TTL_MS);
    return () => clearTimeout(timer);
  }, [stopError]);

  const open = useCallback((sessionId: string): void => {
    setSelectedSessionId(sessionId);
    sidebarVscodeApi().postMessage({ type: 'openSession', sessionId, soft: true });
  }, []);

  const openDurably = useCallback((sessionId: string): void => {
    setSelectedSessionId(sessionId);
    sidebarVscodeApi().postMessage({ type: 'openSession', sessionId });
  }, []);

  /**
   * A search hit leads to its session's chat, scrolled to the record it
   * matched (B43 increment 4). A title match carries no uuid — there is no
   * record to scroll to, title text belongs to the session as a whole — so
   * that falls back to a plain open, same as every other row.
   */
  const openHit = useCallback((row: SidebarHitRow): void => {
    setSelectedSessionId(row.sessionId);
    const message: SidebarViewMessage = { type: 'openSession', sessionId: row.sessionId };
    if (row.uuid !== '') message.jump = { uuid: row.uuid, cursor: row.cursor };
    sidebarVscodeApi().postMessage(message);
  }, []);

  /**
   * What a task row leads to. A live task is followed, cancelled and read in
   * its session's chat, which is where the native tree's task rows also led.
   * A read-only subagent row has no live handle to offer any of that, so it
   * leads to the sidecar transcript instead — the one thing left to do with a
   * run that is already over.
   *
   * The pointer and the keyboard both come through here, so a row cannot open
   * one thing when clicked and another when Entered.
   */
  const openTask = useCallback(
    (row: SidebarTaskRow): void => {
      if (!row.readOnly || row.taskKind !== 'subagent') {
        openDurably(row.sessionId);
        return;
      }
      // The chat panel this opens belongs to the parent session, so the
      // selection highlight follows it exactly as opening the session does.
      setSelectedSessionId(row.sessionId);
      const message: SidebarViewMessage = {
        type: 'openSubagent',
        sessionId: row.sessionId,
        label: row.title,
        agentId: row.taskId,
      };
      if (row.toolUseId !== undefined) message.toolUseId = row.toolUseId;
      sidebarVscodeApi().postMessage(message);
    },
    [openDurably],
  );

  /**
   * Ask the host for the opposite of the pin the row is showing. The host owns
   * the pins — it stores them and pushes them back — so nothing changes here
   * until it answers. Both the row's own pin control and the Alt+P shortcut
   * come through here, so the two can never drift apart.
   */
  const togglePin = useCallback((row: SidebarSessionRow): void => {
    sidebarVscodeApi().postMessage({
      type: 'setPinned',
      sessionId: row.sessionId,
      pinned: !row.pinned,
    });
  }, []);

  /**
   * Ask the host for the opposite of the archive state the row is showing,
   * mirroring togglePin exactly: the host owns the archive lists, so nothing
   * changes here until it answers with a fresh `archived` push.
   */
  const toggleArchive = useCallback((row: SidebarSessionRow): void => {
    sidebarVscodeApi().postMessage({
      type: 'setArchived',
      sessionId: row.sessionId,
      archived: !row.archived,
    });
  }, []);

  /**
   * Ask the host to archive every session listed under one project group.
   * The host confirms before touching anything — this only ever posts the
   * ask, never applies a change itself — so a dismissal here costs nothing
   * more than the round trip.
   */
  const setRead = useCallback((sessionIds: readonly string[], read: boolean): void => {
    if (sessionIds.length === 0) return;
    sidebarVscodeApi().postMessage({ type: 'setRead', sessionIds: [...sessionIds], read });
  }, []);

  const toggleRead = useCallback(
    (row: SidebarSessionRow): void => {
      if (row.unread === undefined) return;
      setRead([row.sessionId], row.unread);
    },
    [setRead],
  );

  const markGroupRead = useCallback(
    (row: SidebarGroupRow): void => setRead(row.unreadSessionIds, true),
    [setRead],
  );

  const archiveGroup = useCallback((row: SidebarGroupRow): void => {
    sidebarVscodeApi().postMessage({
      type: 'archiveGroup',
      projectName: row.label,
      sessionIds: [...row.sessionIds],
    });
  }, []);

  /**
   * Stop one delegated task. The daemon settles it and the session update that
   * follows is what redraws the row, so nothing changes here on the way out.
   */
  const stopTask = useCallback((row: SidebarTaskRow): void => {
    // One ask per task. The control disables itself on the way out, but the
    // Alt+S shortcut can arrive faster than a repaint.
    if (stopPending.has(row.taskId)) return;
    // Whatever the last refusal said was about the last press, not this one.
    setStopError(undefined);
    setStopPending((current) => new Map(current).set(row.taskId, Date.now()));
    sidebarVscodeApi().postMessage({
      type: 'stopTask',
      sessionId: row.sessionId,
      taskId: row.taskId,
    });
  }, [stopPending]);

  /**
   * Open or close a row. One map holds both the groups and the sessions with
   * task rows under them: what a row expands into differs, but the state is the
   * same question, and the two kinds of key cannot collide.
   *
   * The key comes from `expansionKey` rather than from the row id, so a session
   * keeps its open task list when a pin moves its row into another group.
   */
  const setRowExpanded = useCallback((row: SidebarTreeRow, expanded: boolean): void => {
    const key = expansionKey(row);
    if (key === undefined) return;
    setExpansion((current) => {
      const next = new Map(current);
      next.set(key, expanded);
      return next;
    });
  }, []);

  const toggle = useCallback(
    (row: SidebarTreeRow): void => {
      const expanded = rowExpanded(row);
      if (expanded === undefined) return;
      setRowExpanded(row, !expanded);
    },
    [setRowExpanded],
  );

  /** True while any group or session in the list is open. */
  const expandedSomewhere = useMemo(() => anyRowExpanded(rows), [rows]);

  /**
   * Open the whole list, or shut it. Which way is the opposite of where the
   * list is now, so the control always does the thing the user can see is not
   * already done.
   */
  const toggleAll = useCallback((): void => {
    // Against the whole list, not the rows the search left standing: a group
    // the search is hiding is still a group the press is about, and a fresh map
    // built from the visible rows alone would drop the state it was holding —
    // the group would come back at its default the moment the search cleared.
    // Merged over what is held for the same reason: a group outside the current
    // scope has no row anywhere, and a press that cannot see it must not reset
    // it either.
    const everyRow = sidebarRows({ ...state, query: '', search }, now, expansion);
    const written = allExpanded(everyRow, state.sessions, !expandedSomewhere);
    setExpansion((current) => new Map([...current, ...written]));
  }, [expandedSomewhere, expansion, now, search, state]);

  /**
   * Run one transcript search, through the host, which is the only side that
   * can speak `sessions.search`.
   *
   * The scope is resolved here rather than sent as a chip name: the chip is a
   * rule about the session list this view is holding, and the RPC takes the
   * sessions that rule selects. The chosen scope is passed in rather than read
   * off the state, because a chip press re-runs the search before the host has
   * echoed the new scope back.
   *
   * Whatever was in flight is superseded: the state moves to the new request's
   * id, and the older answer is dropped when it arrives.
   */
  const runSearch = useCallback(
    (text: string, scope: ScopeChip['scope'], fields: SidebarSearchFields): void => {
      if (!canSearch(text)) return;
      searchSeq.current += 1;
      const requestId = `search-${searchSeq.current}`;
      const next = startSearch({ query: text, requestId, scope, fields });
      setSearch(next);
      const resolved = searchScope(state, scope, Date.now());
      const message: SidebarViewMessage = {
        type: 'searchTranscripts',
        requestId,
        query: next.query,
        fields,
        maxHits: SEARCH_MAX_HITS,
        maxHitsPerSession: SEARCH_MAX_HITS_PER_SESSION,
      };
      if (resolved !== undefined) message.scope = resolved;
      sidebarVscodeApi().postMessage(message);
    },
    [state],
  );

  /** Leave results mode for the list, keeping the box's text and its filter. */
  const clearSearch = useCallback((): void => {
    setSearch(undefined);
  }, []);

  const chooseScope = useCallback(
    (scope: ScopeChip['scope']): void => {
      // The host owns the scope: it persists it and pushes it back, and the
      // state only changes when it does.
      sidebarVscodeApi().postMessage({ type: 'setScope', scope });
      // In results mode the chips mean "where to search", so a press is a new
      // search rather than a filter over the answer already on screen.
      if (search !== undefined) runSearch(search.query, scope, searchFields);
    },
    [runSearch, search, searchFields],
  );

  /**
   * Flip one results-header toggle. Live state moves at once so the control
   * never lags the press; a search already on screen is re-run the same way a
   * scope-chip press re-runs it, under the scope that search was already
   * using — the toggle changes what is searched, not where.
   */
  const toggleSearchField = useCallback(
    (field: keyof SidebarSearchFields): void => {
      const next = { ...searchFields, [field]: !searchFields[field] };
      setSearchFields(next);
      if (search !== undefined) runSearch(search.query, search.scope, next);
    },
    [runSearch, search, searchFields],
  );

  /**
   * What Enter does on a row. A group row opens or closes, a session row opens
   * its chat, and a task row goes wherever openTask sends it, so the keyboard
   * and the pointer reach the same place from the same row.
   */
  const activate = useCallback(
    (row: SidebarTreeRow): void => {
      if (row.kind === 'group') toggle(row);
      else if (row.kind === 'task') openTask(row);
      else if (row.kind === 'hit') openHit(row);
      else if (row.kind === 'hit-session') openDurably(row.sessionId);
      else open(row.sessionId);
    },
    [open, openDurably, openHit, openTask, toggle],
  );

  const focusRow = useCallback((rowId: string | undefined): void => {
    if (rowId === undefined) return;
    setActiveRowId(rowId);
    rowElements.current.get(rowId)?.focus();
  }, []);

  // The tab stop follows whatever took focus, however it took it: a click, a
  // Tab into the list, or the arrow keys above.
  const onRowFocus = useCallback((rowId: string, element: HTMLElement): void => {
    domFocusedRow.current = { rowId, element };
    setActiveRowId(rowId);
  }, []);

  /**
   * Focus leaving a row. Only a row still in the document counts: a row torn
   * out from under the focus is the case the effect below repairs, and taking
   * its unmount for the user having moved on would turn the repair off exactly
   * when it is needed.
   */
  const onRowBlur = useCallback((rowId: string, element: HTMLElement): void => {
    if (!element.isConnected) return;
    if (domFocusedRow.current?.rowId === rowId) domFocusedRow.current = undefined;
  }, []);

  useEffect(() => {
    focusedRow.current = focusedRowId;
    const active = document.activeElement;
    // Focus is going spare when nothing but the document itself holds it.
    const looseFocus = active === null || active === document.body || active === document.documentElement;
    const pending = pendingFocus.current;
    if (pending !== undefined) {
      // The field it was armed from still holds the keyboard on the render
      // that closes the search, so that counts as spare too.
      if ((!looseFocus && active !== searchInput.current) || Date.now() - pending.armedAt > PENDING_FOCUS_TTL_MS) {
        // The user has put focus somewhere of their own since, or the rows it
        // named never came back. Either way the moment it belonged to is over.
        pendingFocus.current = undefined;
        return;
      }
      // A row that never comes back — its session was filtered away and then
      // removed — falls back to the first row once the list has rows again.
      const element =
        rowElements.current.get(pending.rowId ?? '') ??
        rowElements.current.get(treeRows[0]?.id ?? '');
      if (element === undefined) return;
      pendingFocus.current = undefined;
      element.focus();
      return;
    }
    // The element that held the keyboard has left the document — its row was
    // removed, or the row survived but was rebuilt around it. The tab stop is
    // already on whichever row stands in its place, which for a rebuild is the
    // same row's new element, so the focus follows it there rather than
    // sitting on the body with the arrow keys dead.
    const lost = domFocusedRow.current;
    if (lost === undefined || !looseFocus) return;
    if (rowElements.current.get(lost.rowId) === lost.element) return;
    rowElements.current.get(focusedRowId ?? '')?.focus();
  });

  /** The id of the row that currently holds focus, if a row does. */
  const focusedElementRow = useCallback((): string | undefined => {
    const active = document.activeElement;
    for (const [rowId, element] of rowElements.current) {
      if (element === active) return rowId;
    }
    return undefined;
  }, []);

  /**
   * Dismiss the search and put focus back on the list. Focus lives in the field
   * while it is open, and closing it without handing focus back would drop the
   * keyboard on the document body.
   */
  const closeSearch = useCallback((): void => {
    // Focus goes to the row that is current now, not the one that was current
    // when the field opened: the list moved under the search, and the row the
    // user is looking at when they dismiss it is the row on screen. The one
    // the search opened from only stands in when the filtered list has no rows
    // to be on.
    const target = focusedElementRow() ?? focusedRow.current ?? searchReturn.current;
    // The rows the search narrowed the list to are about to be replaced by the
    // whole list again, so the row to focus may not exist yet. The effect
    // above picks it up once it does.
    pendingFocus.current = { rowId: target, armedAt: Date.now() };
    setSearchOpen(false);
    setQuery('');
    // The field going away takes the results with it: they answer a query the
    // box no longer holds, and leaving them up would put a transcript search
    // under a list that has gone back to showing everything.
    setSearch(undefined);
  }, [focusedElementRow]);

  /**
   * What Escape does, from the field or from the rows: results mode goes back
   * to the list first, and only then does a second press dismiss the search
   * itself. The two are different retreats — one drops the transcript search,
   * the other drops the box and its filter — and collapsing them into one
   * press would take the query away from a user who only wanted the list back.
   */
  const escape = useCallback((): void => {
    if (search !== undefined) {
      clearSearch();
      return;
    }
    closeSearch();
  }, [clearSearch, closeSearch, search]);

  /**
   * The box's text changed. Typing is the instant local title filter and
   * nothing else, so any results on screen — which answer an earlier query —
   * step aside for it.
   */
  const changeQuery = useCallback((text: string): void => {
    setQuery(text);
    setSearch(undefined);
  }, []);

  const onTreeKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>): void => {
      if (event.ctrlKey || event.metaKey) return;
      // Which row the keystroke is about is answered by what actually holds
      // focus, falling back to the tab stop for a key pressed on the tree
      // itself. The two agree except in the moment after focus moved and
      // before the re-render that records it.
      const index = treeRows.findIndex((row) => row.id === (focusedElementRow() ?? focusedRowId));
      const row = index === -1 ? undefined : treeRows[index];
      if (event.altKey) {
        // A held key repeats many times a second, and both shortcuts below
        // post an RPC. Only the press counts; the repeats are dropped.
        if (event.repeat) return;
        // Pinning is a native context-menu item, and a context menu is not
        // always reachable from a keyboard, so the focused row answers a
        // shortcut of its own for the same round trip. Stopping a task is the
        // same case with no menu at all behind it. Every other Alt combination
        // belongs to VS Code, and each shortcut belongs to one kind of row.
        if (event.code === PIN_KEY_CODE && row?.kind === 'session') {
          event.preventDefault();
          togglePin(row);
        } else if (
          event.code === STOP_KEY_CODE &&
          row?.kind === 'task' &&
          row.affordance === 'stop'
        ) {
          event.preventDefault();
          stopTask(row);
        }
        return;
      }
      const move = (target: number): void => {
        const next = treeRows[Math.max(0, Math.min(treeRows.length - 1, target))];
        event.preventDefault();
        focusRow(next?.id);
      };
      switch (event.key) {
        case 'ArrowDown':
          move(index + 1);
          return;
        case 'ArrowUp':
          move(index - 1);
          return;
        case 'Home':
          move(0);
          return;
        case 'End':
          move(treeRows.length - 1);
          return;
        case 'ArrowRight': {
          if (row === undefined) return;
          event.preventDefault();
          // Closed: open it. Open: step into it. A leaf has nowhere to go.
          const expanded = rowExpanded(row);
          if (expanded === false) setRowExpanded(row, true);
          else if (expanded === true) move(index + 1);
          return;
        }
        case 'ArrowLeft':
          if (row === undefined) return;
          event.preventDefault();
          if (rowExpanded(row) === true) setRowExpanded(row, false);
          else focusRow(meta.get(row.id)?.parentId);
          return;
        case 'Enter':
        case ' ':
          if (row === undefined) return;
          event.preventDefault();
          activate(row);
          return;
        case 'Escape':
          if (searchOpen || search !== undefined) {
            event.preventDefault();
            escape();
          }
          return;
        default:
          break;
      }
      // Type-to-search, standing in for the native tree's type-to-filter: a
      // printable character opens the search field and starts it off, so the
      // keyboard never has to reach the field by itself.
      if (event.key.length === 1 && event.key !== ' ') {
        event.preventDefault();
        openSearch(`${query}${event.key}`);
      }
    },
    [
      activate,
      escape,
      focusRow,
      focusedElementRow,
      focusedRowId,
      meta,
      openSearch,
      query,
      search,
      searchOpen,
      setRowExpanded,
      stopTask,
      togglePin,
      treeRows,
    ],
  );

  const registerRow = useCallback((rowId: string, element: HTMLElement | null): void => {
    if (element === null) rowElements.current.delete(rowId);
    else rowElements.current.set(rowId, element);
  }, []);

  return (
    <div className="sidebar">
      <SidebarHeader
        chips={chips}
        query={query}
        searchOpen={searchOpen}
        inputRef={searchInput}
        onQueryChange={changeQuery}
        onEscape={escape}
        onRunSearch={() => runSearch(query, state.scope, searchFields)}
        onOpenSearch={openSearch}
        onChooseScope={chooseScope}
        expanded={expandedSomewhere}
        canToggleAll={treeRows.length > 0}
        onToggleAll={toggleAll}
        canMarkAllRead={unreadIds.length > 0}
        onMarkAllRead={() => setRead(unreadIds, true)}
      />
      {/* The results header's own toggles (B43 increment 5): what a
          transcript search widens beyond title, prompt, assistant text and
          tool inputs. Shown only in results mode — a toggle over a request
          that has not been made yet has nothing to widen. */}
      {search === undefined ? null : (
        <SearchFieldToggles fields={searchFields} onToggle={toggleSearchField} />
      )}
      {/* The empty state and the "nothing matched" note sit outside the tree.
          They are not rows — a tree item they are not, and a role="none" list
          item inside a role="tree" is content an assistive technology may drop
          entirely, which is exactly the reader who most needs to be told why
          the list is empty. A status region says it instead, and says it again
          whenever it changes. */}
      {/* The region is mounted whether or not it has anything in it. A live
          region announces the changes an assistive technology observes inside
          it, and a region that appears already holding its text arrives as one
          mutation of its parent rather than as a change within a region being
          watched — which is the case a screen reader drops. So the container
          exists from the first render and only its children come and go. */}
      <div className="sidebar-messages" role="status">
        {/* A refused stop, said where the other list-level notes are said. The
            row's own control cannot carry it: it has one line of glyph and it
            has just been handed back. */}
        {stopError === undefined ? null : (
          <div className="sidebar-message is-error">
            <span className="sidebar-message-text">{stopError}</span>
          </div>
        )}
        {messages.map((message) => (
          <div
            className={`sidebar-message${message.isError === true ? ' is-error' : ''}`}
            key={message.id}
          >
            <span className="sidebar-message-text">{message.text}</span>
            {message.hint === undefined ? null : (
              <span className="sidebar-message-hint">{message.hint}</span>
            )}
          </div>
        ))}
      </div>
      <ul className="sidebar-rows" role="tree" aria-label={TREE_LABEL} onKeyDown={onTreeKeyDown}>
        {renderItems(treeRows).map((item) => {
          if (item.kind === 'body') {
            return (
              <li className="sidebar-session-block" key={item.id} role="none">
                <ul className="sidebar-rows" role="none">
                  {item.rows.map((row) => (
                    <li key={row.id} role="none">
                      {row.kind === 'task' ? (
                        <TaskRow
                          row={row}
                          meta={meta.get(row.id)}
                          focused={row.id === focusedRowId}
                          stopping={stopPending.has(row.taskId)}
                          onOpen={openTask}
                          onStop={stopTask}
                          onRef={registerRow}
                          onFocusRow={onRowFocus}
                          onBlurRow={onRowBlur}
                        />
                      ) : row.kind === 'hit' ? (
                        <HitRow
                          row={row}
                          meta={meta.get(row.id)}
                          focused={row.id === focusedRowId}
                          onOpen={openHit}
                          onRef={registerRow}
                          onFocusRow={onRowFocus}
                          onBlurRow={onRowBlur}
                        />
                      ) : (
                        <SessionRow
                          row={row}
                          meta={meta.get(row.id)}
                          selected={row.sessionId === selectedSessionId}
                          focused={row.id === focusedRowId}
                          onOpen={open}
                          onKeepOpen={openDurably}
                          onToggle={toggle}
                          onTogglePin={togglePin}
                          onToggleArchive={toggleArchive}
                          onToggleRead={toggleRead}
                          onRef={registerRow}
                          onFocusRow={onRowFocus}
                          onBlurRow={onRowBlur}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              </li>
            );
          }
          return (
            <li key={item.row.id} role="none">
              {item.row.kind === 'hit-session' ? (
                <HitSessionRow
                  row={item.row}
                  meta={meta.get(item.row.id)}
                  selected={item.row.sessionId === selectedSessionId}
                  focused={item.row.id === focusedRowId}
                  onOpen={openDurably}
                  onToggle={toggle}
                  onRef={registerRow}
                  onFocusRow={onRowFocus}
                  onBlurRow={onRowBlur}
                />
              ) : (
                <GroupRow
                  row={item.row}
                  meta={meta.get(item.row.id)}
                  focused={item.row.id === focusedRowId}
                  onToggle={toggle}
                  onArchiveGroup={archiveGroup}
                  onMarkGroupRead={markGroupRead}
                  onRef={registerRow}
                  onFocusRow={onRowFocus}
                  onBlurRow={onRowBlur}
                />
              )}
            </li>
          );
        })}
      </ul>
      {/* The offer to go past the title filter and into the transcripts, under
          the list it would replace — the design's "Search transcripts" row. It
          is a button rather than a tree item: it is an action, not something in
          the list, and putting it in the tree would give the arrow keys a row
          that is not a session. Enter in the search field does the same thing. */}
      {search === undefined && canSearch(query) ? (
        <button
          type="button"
          className="sidebar-search-run"
          onClick={() => runSearch(query, state.scope, searchFields)}
        >
          <span className="sidebar-search-glyph" aria-hidden="true">
            {SEARCH_GLYPH}
          </span>
          <span className="sidebar-search-run-text">{searchPromptLabel(query)}</span>
        </button>
      ) : null}
      {/* The daemon's own stats, verbatim. Its own status region because it is
          the answer to "did this search see everything", and a user who asked
          again under a different scope has to hear the new numbers rather than
          be left with the old ones on screen. */}
      {footer === undefined ? null : (
        <div className="sidebar-search-footer" role="status">
          <span className="sidebar-search-stats">{footer.text}</span>
          {footer.note === undefined ? null : (
            <span className="sidebar-search-truncated">
              <span className="sidebar-search-truncated-glyph" aria-hidden="true">
                {TRUNCATED_GLYPH}
              </span>
              {footer.note}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The search field and the scope chips of mock 1a.
 *
 * Mock 4a hides search behind a `⌕` button in its own header bar, but a
 * webview view does not draw its header: VS Code draws the title bar and fills
 * it from the `view/title` menu. So the button lives there, as the
 * `sessionplane.searchSessions` command, and asks the view to reveal this field —
 * which is also what a printable keystroke in the list does. The chips stay
 * in view, where they replace the scope label the tree carried in its
 * description.
 */
function SidebarHeader({
  chips,
  query,
  searchOpen,
  inputRef,
  onQueryChange,
  onEscape,
  onRunSearch,
  onOpenSearch,
  onChooseScope,
  expanded,
  canToggleAll,
  onToggleAll,
  canMarkAllRead,
  onMarkAllRead,
}: {
  chips: readonly ScopeChip[];
  query: string;
  searchOpen: boolean;
  inputRef: React.MutableRefObject<HTMLInputElement | null>;
  onQueryChange: (query: string) => void;
  /** Escape: results mode first, then the field itself. */
  onEscape: () => void;
  /** Enter: past the title filter and into the transcripts. */
  onRunSearch: () => void;
  onOpenSearch: () => void;
  onChooseScope: (scope: ScopeChip['scope']) => void;
  /** True while anything in the list is open, which is which way the toggle goes. */
  expanded: boolean;
  /** False when there are no rows for the toggle to act on. */
  canToggleAll: boolean;
  onToggleAll: () => void;
  /** False when nothing in the listing is unread. */
  canMarkAllRead: boolean;
  onMarkAllRead: () => void;
}): JSX.Element {
  return (
    <div className="sidebar-header">
      {searchOpen ? (
        <div className="sidebar-search">
          <span className="sidebar-search-glyph" aria-hidden="true">
            {SEARCH_GLYPH}
          </span>
          <input
            ref={inputRef}
            className="sidebar-search-input"
            type="text"
            value={query}
            aria-label={SEARCH_LABEL}
            placeholder={SEARCH_PLACEHOLDER}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                onEscape();
                return;
              }
              // Enter is what takes the query past the titles and into the
              // transcripts. Typing alone never does: the local filter is
              // free, and a scan of the store is not.
              if (event.key === 'Enter') {
                event.preventDefault();
                onRunSearch();
              }
            }}
          />
        </div>
      ) : (
        <button
          type="button"
          className="sidebar-search-open"
          aria-label={SEARCH_LABEL}
          onClick={() => onOpenSearch()}
        >
          <span className="sidebar-search-glyph" aria-hidden="true">
            {SEARCH_GLYPH}
          </span>
          <span className="sidebar-search-open-text">{SEARCH_PLACEHOLDER}</span>
        </button>
      )}
      {/* The chips and the whole-list toggle share the second line: the chips
          say what the list holds, and the toggle is the one control over how
          much of it is on screen. The toggle sits outside the chips' group —
          it is not a scope, and a reader stepping through that group should
          not be handed it as one. */}
      <div className="sidebar-toolbar">
        <div className="sidebar-chips" role="group" aria-label="Session scope">
          {chips.map((chip) => (
            <button
              key={chip.scope}
              type="button"
              className={`sidebar-chip${chip.selected ? ' is-selected' : ''}`}
              data-scope={chip.scope}
              aria-pressed={chip.selected}
              onClick={() => onChooseScope(chip.scope)}
            >
              {chip.label}
              {chip.count === undefined ? null : (
                <span className="sidebar-chip-count">{chip.count}</span>
              )}
            </button>
          ))}
        </div>
        {canMarkAllRead ? (
          <button
            type="button"
            className="sidebar-mark-all-read"
            aria-label={MARK_ALL_READ_LABEL}
            title={MARK_ALL_READ_LABEL}
            onClick={onMarkAllRead}
          >
            <svg className="sidebar-mark-read-glyph" viewBox="0 0 16 16" aria-hidden="true">
              <path d={MARK_READ_PATH} />
            </svg>
          </button>
        ) : null}
        {canToggleAll ? (
          <button
            type="button"
            className="sidebar-expand-all"
            aria-label={expanded ? COLLAPSE_ALL_LABEL : EXPAND_ALL_LABEL}
            title={expanded ? COLLAPSE_ALL_LABEL : EXPAND_ALL_LABEL}
            onClick={onToggleAll}
          >
            <span aria-hidden="true">{expanded ? COLLAPSE_ALL_GLYPH : EXPAND_ALL_GLYPH}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** One toggle's key and its label. Defaults live with the initial state above. */
const SEARCH_FIELD_TOGGLES: readonly { field: keyof SidebarSearchFields; label: string }[] = [
  { field: 'thinking', label: 'Thinking' },
  { field: 'toolOutputs', label: 'Tool output' },
];

const SEARCH_FIELDS_GROUP_LABEL = 'Search fields';

/**
 * The results header's field toggles (B43 increment 5): whether tool output
 * and thinking blocks are widened into the search alongside the defaults
 * (title, prompt text, assistant text, tool inputs). A press re-runs the
 * search in place through `onToggle`, the same way a scope-chip press does.
 *
 * Drawn as pressed buttons rather than checkboxes, matching the scope chips
 * right above them — the two rows are both "what this search covers" and
 * read as one vocabulary rather than two.
 */
function SearchFieldToggles({
  fields,
  onToggle,
}: {
  fields: Required<SidebarSearchFields>;
  onToggle: (field: keyof SidebarSearchFields) => void;
}): JSX.Element {
  return (
    <div className="sidebar-search-fields" role="group" aria-label={SEARCH_FIELDS_GROUP_LABEL}>
      {SEARCH_FIELD_TOGGLES.map(({ field, label }) => {
        const on = fields[field];
        return (
          <button
            key={field}
            type="button"
            className={`sidebar-chip sidebar-search-field${on ? ' is-selected' : ''}`}
            aria-pressed={on}
            onClick={() => onToggle(field)}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * One rendered item per element of the tree: a group row on its own, and every
 * unbroken run of session rows — with whatever task rows they have open under
 * them — collected into one block.
 *
 * The block is what mock 4a insets and rules off — an expanded project's
 * sessions sit in a padded band between the header above them and whatever
 * follows — and a flat list of rows has nothing for those rules to hang on.
 */
type SidebarHeaderRow = SidebarGroupRow | SidebarHitSessionRow;
type SidebarBodyRow = SidebarSessionRow | SidebarTaskRow | SidebarHitRow;

type SidebarRenderItem =
  | { kind: 'body'; id: string; rows: SidebarBodyRow[] }
  | { kind: 'row'; row: SidebarHeaderRow };

function renderItems(rows: readonly SidebarTreeRow[]): SidebarRenderItem[] {
  const items: SidebarRenderItem[] = [];
  for (const row of rows) {
    if (row.kind === 'group' || row.kind === 'hit-session') {
      items.push({ kind: 'row', row });
      continue;
    }
    const last = items[items.length - 1];
    if (last?.kind === 'body') last.rows.push(row);
    // A block is identified by the group whose sessions it holds, not by
    // whichever session happens to be at its head. A run breaks only at a group
    // row, so one group contributes one block and the id is unique; and an
    // activity update that reorders the sessions inside it leaves the id alone,
    // so React moves the rows instead of tearing the block down and rebuilding
    // it — a rebuild drops the keyboard on the document body. A task row only
    // ever follows the session row it belongs to, so it never opens a block;
    // its own parent stands in should the rows ever arrive out of order.
    else {
      const blockId = row.kind === 'session' ? row.groupId : row.sessionRowId;
      items.push({ kind: 'body', id: `block:${blockId}`, rows: [row] });
    }
  }
  return items;
}

/**
 * What every row needs to take part in the tree: its depth and place, and the
 * single tab stop the tree hands around between its rows.
 */
interface TreeItemProps {
  meta: { level: number; posinset: number; setsize: number } | undefined;
  focused: boolean;
  onRef: (rowId: string, element: HTMLElement | null) => void;
  /** Hands the tree's tab stop to whichever row took focus. */
  onFocusRow: (rowId: string, element: HTMLElement) => void;
  /** Reports focus leaving the row, so a row torn out under it can be told
      apart from the user moving on of their own accord. */
  onBlurRow: (rowId: string, element: HTMLElement) => void;
}

function GroupRow({
  row,
  meta,
  focused,
  onToggle,
  onArchiveGroup,
  onMarkGroupRead,
  onRef,
  onFocusRow,
  onBlurRow,
}: {
  row: SidebarGroupRow;
  onToggle: (row: SidebarTreeRow) => void;
  onArchiveGroup: (row: SidebarGroupRow) => void;
  onMarkGroupRead: (row: SidebarGroupRow) => void;
} & TreeItemProps): JSX.Element {
  const twisty = row.collapsed ? TWISTY_CLOSED : TWISTY_OPEN;
  return (
    <div
      ref={(element) => onRef(row.id, element)}
      className={`sidebar-group is-${row.variant}${row.collapsible ? ' is-collapsible' : ''}`}
      data-group-id={row.id}
      data-vscode-context={groupMenuContext(row)}
      role="treeitem"
      tabIndex={focused ? 0 : -1}
      aria-level={meta?.level}
      aria-posinset={meta?.posinset}
      aria-setsize={meta?.setsize}
      aria-expanded={row.collapsible ? !row.collapsed : undefined}
      onFocus={(event) => onFocusRow(row.id, event.currentTarget)}
      onBlur={(event) => onBlurRow(row.id, event.currentTarget)}
      onClick={() => {
        if (row.collapsible) onToggle(row);
      }}
    >
      {/* The gutter is reserved even on a row with nothing to open, so every
          name in the list starts at the same x. */}
      <span className="sidebar-twisty" aria-hidden="true">
        {row.collapsible ? twisty : ''}
      </span>
      {row.variant === 'project' || row.variant === 'archived' ? (
        <FolderGlyph muted={row.variant === 'archived'} />
      ) : null}
      {/* A closed group's name steps back a contrast level, as the mock's
          collapsed project does against its expanded one. */}
      <span className={`sidebar-group-name${row.collapsed ? ' is-collapsed' : ''}`}>
        {row.label}
      </span>
      {row.subtext === undefined ? null : (
        <span className={`sidebar-group-subtext${row.subtextIsRollup ? ' is-rollup' : ''}`}>
          {row.subtext}
        </span>
      )}
      {row.unreadSessionIds.length > 0 ? (
        <>
          <span
            className="sidebar-unread-count"
            title={`${row.unreadSessionIds.length} unread`}
            aria-label={`${row.unreadSessionIds.length} unread`}
          >
            {row.unreadSessionIds.length}
          </span>
          <button
            type="button"
            className="sidebar-mark-group-read"
            tabIndex={-1}
            aria-label={MARK_ALL_READ_LABEL}
            title={MARK_ALL_READ_LABEL}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.stopPropagation();
              onMarkGroupRead(row);
            }}
          >
            <svg className="sidebar-mark-read-glyph" viewBox="0 0 16 16" aria-hidden="true">
              <path d={MARK_READ_PATH} />
            </svg>
          </button>
        </>
      ) : null}
      {row.variant === 'project' && row.sessionIds.length > 0 ? (
        <ArchiveGroupToggle row={row} onArchiveGroup={onArchiveGroup} />
      ) : null}
      <span className="sidebar-count-pill">{row.count}</span>
    </div>
  );
}

/**
 * The bulk archive control at the end of a project group's title line, box
 * reserved whether or not it is showing so revealing it on hover does not
 * move the count pill beside it — the same box-is-always-there rule the
 * session row's pin and archive controls follow.
 *
 * It is deliberately not a tab stop, for the same reason the pin is not: the
 * row is a `treeitem` with a roving tabindex, and a tab stop inside one
 * breaks Tab-once-arrow-keys-the-rest. The group row has no keyboard
 * shortcut of its own to reach this by, so the native context menu is the
 * only other way in — which is exactly why the menu entry exists alongside
 * this button rather than instead of it.
 */
function ArchiveGroupToggle({
  row,
  onArchiveGroup,
}: {
  row: SidebarGroupRow;
  onArchiveGroup: (row: SidebarGroupRow) => void;
}): JSX.Element {
  return (
    <button
      type="button"
      className="sidebar-archive-group"
      tabIndex={-1}
      aria-label={ARCHIVE_GROUP_LABEL}
      title={ARCHIVE_GROUP_LABEL}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        onArchiveGroup(row);
      }}
    >
      <svg className="sidebar-archive-group-glyph" viewBox="0 0 16 16" aria-hidden="true">
        <path d={ARCHIVE_PATH} />
      </svg>
    </button>
  );
}

function FolderGlyph({ muted }: { muted: boolean }): JSX.Element {
  return (
    <svg
      className={`sidebar-folder${muted ? ' is-muted' : ''}`}
      viewBox="0 0 16 16"
      aria-hidden="true"
    >
      <path d={FOLDER_PATH} strokeWidth="1" />
    </svg>
  );
}

function SessionRow({
  row,
  meta,
  selected,
  focused,
  onOpen,
  onKeepOpen,
  onToggle,
  onTogglePin,
  onToggleArchive,
  onToggleRead,
  onRef,
  onFocusRow,
  onBlurRow,
}: {
  row: SidebarSessionRow;
  selected: boolean;
  onToggleRead: (row: SidebarSessionRow) => void;
  onOpen: (sessionId: string) => void;
  onKeepOpen: (sessionId: string) => void;
  onToggle: (row: SidebarTreeRow) => void;
  onTogglePin: (row: SidebarSessionRow) => void;
  onToggleArchive: (row: SidebarSessionRow) => void;
} & TreeItemProps): JSX.Element {
  const classes = ['sidebar-session', `is-${row.state}`];
  if (selected) classes.push('is-selected');
  if (row.pinned) classes.push('is-pinned');
  if (row.archived) classes.push('is-archived');
  if (row.unread === true) classes.push('is-unread');
  return (
    <div
      ref={(element) => onRef(row.id, element)}
      className={classes.join(' ')}
      data-session-id={row.sessionId}
      data-state={row.state}
      data-vscode-context={sessionMenuContext(row)}
      role="treeitem"
      tabIndex={focused ? 0 : -1}
      // The row names itself rather than being named from its contents: the
      // twisty and the pin inside it are content too, and without this the row
      // is announced as "Show tasks …" followed by "Pin session", which reads
      // as a control rather than as the session it belongs to.
      aria-label={row.accessibleName}
      aria-level={meta?.level}
      aria-posinset={meta?.posinset}
      aria-setsize={meta?.setsize}
      aria-selected={selected}
      aria-expanded={row.hasChildren ? row.expanded : undefined}
      aria-keyshortcuts={PIN_KEY_SHORTCUT}
      onFocus={(event) => onFocusRow(row.id, event.currentTarget)}
      onBlur={(event) => onBlurRow(row.id, event.currentTarget)}
      onClick={() => onOpen(row.sessionId)}
      onDoubleClick={(event) => {
        if ((event.target as HTMLElement).closest('button')) return;
        onKeepOpen(row.sessionId);
      }}
    >
      {/* The gutter is reserved on every row so the titles line up, and on a row
          with delegated work behind it the glyph is the control that reveals it.
          A click on the row itself opens the chat, so without a control of its
          own the tasks would be reachable only from the keyboard. */}
      {row.hasChildren ? (
        <button
          type="button"
          className="sidebar-twisty"
          tabIndex={-1}
          aria-label={row.expanded ? HIDE_TASKS_LABEL : SHOW_TASKS_LABEL}
          title={row.expanded ? HIDE_TASKS_LABEL : SHOW_TASKS_LABEL}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation();
            onToggle(row);
          }}
        >
          {row.expanded ? TWISTY_OPEN : TWISTY_CLOSED}
        </button>
      ) : (
        <span className="sidebar-twisty is-leaf" aria-hidden="true">
          {TWISTY_LEAF}
        </span>
      )}
      <StatusMark state={row.state} />
      {/* The whole of what the row knows, for the pointer. Three ellipsizing
          lines is what the sidebar has room to draw; the project path and the
          runner's failure text are not on the row at all. It hangs on the body
          rather than on the row itself: a title beside an aria-label becomes
          the row's accessible description, and a reader who already heard the
          name would then hear most of it again. */}
      <span className="sidebar-session-body" title={row.tooltip}>
        <span className="sidebar-session-line">
          {row.unread === true ? (
            <span className="sidebar-unread-dot" role="img" aria-label={UNREAD_LABEL} title={UNREAD_LABEL} />
          ) : null}
          <span className="sidebar-session-title">{row.title}</span>
          <span className="sidebar-session-time">{row.time}</span>
          <ReadToggle row={row} onToggleRead={onToggleRead} />
          <PinToggle row={row} onTogglePin={onTogglePin} />
          <ArchiveToggle row={row} onToggleArchive={onToggleArchive} />
        </span>
        <span className="sidebar-session-meta">
          {row.statusWord === '' ? null : (
            <span className="sidebar-status-word">{row.statusWord}</span>
          )}
          <BranchChip row={row} />
          {row.trailing.map((part) => (
            <span className="sidebar-meta-trailing" key={part}>
              {part}
            </span>
          ))}
          <span className="sidebar-context-usage">{row.contextText}</span>
        </span>
        {row.activity === undefined ? null : (
          <span className={`sidebar-activity is-${row.activity.style}`}>
            {/* What kind of thing the phrase describes, as a mark in front of
                it. It is decoration: the phrase beside it carries the meaning,
                so nothing here is announced as content of its own. */}
            <span
              className="sidebar-activity-icon"
              data-kind={row.activity.kind}
              aria-hidden="true"
            >
              {ACTIVITY_GLYPHS[row.activity.kind]}
            </span>
            {/* The running line is laid out right-to-left so it loses its head
                rather than its tail, and what the daemon writes there is prose,
                not a bare path. The inner bdi resolves that prose in its own
                base direction, so its punctuation reads where it was written
                instead of migrating to the other end of the line. */}
            <span className="sidebar-activity-text">
              <bdi className="sidebar-activity-prose">{row.activity.text}</bdi>
            </span>
          </span>
        )}
      </span>
    </div>
  );
}

/**
 * The head of one results group: a session that matched, over the records
 * inside it that did.
 *
 * It is a `treeitem` at the root of results mode, and the snippet rows under it
 * are its children — the same two-level shape the list has, which is why the
 * arrow keys, the roving tabindex and type-to-search all keep working without
 * knowing which mode they are in.
 *
 * It names itself from its own contents rather than carrying an aria-label. The
 * only control inside it is the twisty, whose label already tracks the state
 * beside it, so there is no name for it to hijack — and the cap note, which is
 * the one thing on the row that says the group stops at a limit, is content
 * that a spelled-out name could quietly drop.
 */
function HitSessionRow({
  row,
  meta,
  selected,
  focused,
  onOpen,
  onToggle,
  onRef,
  onFocusRow,
  onBlurRow,
}: {
  row: SidebarHitSessionRow;
  selected: boolean;
  onOpen: (sessionId: string) => void;
  onToggle: (row: SidebarTreeRow) => void;
} & TreeItemProps): JSX.Element {
  const twistyLabel = row.collapsed ? SHOW_MATCHES_LABEL : HIDE_MATCHES_LABEL;
  return (
    <div
      ref={(element) => onRef(row.id, element)}
      className={`sidebar-hit-session${selected ? ' is-selected' : ''}`}
      data-session-id={row.sessionId}
      role="treeitem"
      tabIndex={focused ? 0 : -1}
      aria-level={meta?.level}
      aria-posinset={meta?.posinset}
      aria-setsize={meta?.setsize}
      aria-selected={selected}
      aria-expanded={!row.collapsed}
      title={row.tooltip}
      onFocus={(event) => onFocusRow(row.id, event.currentTarget)}
      onBlur={(event) => onBlurRow(row.id, event.currentTarget)}
      onClick={() => onOpen(row.sessionId)}
    >
      <button
        type="button"
        className="sidebar-twisty"
        tabIndex={-1}
        aria-label={twistyLabel}
        title={twistyLabel}
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          event.stopPropagation();
          onToggle(row);
        }}
      >
        {row.collapsed ? TWISTY_CLOSED : TWISTY_OPEN}
      </button>
      <span className="sidebar-hit-session-body">
        <span className="sidebar-hit-session-line">
          <span className="sidebar-hit-session-title">{row.title}</span>
          {/* Counted from the rows drawn, so the number and the list under it
              can never disagree. */}
          <span className="sidebar-count-pill">{row.hitCount}</span>
        </span>
        {row.projectPath === '' ? null : (
          <span className="sidebar-hit-session-path">{row.projectPath}</span>
        )}
        {/* Why the group stops where it does, when it stops at the request's
            per-session limit rather than at the session's last match. It says
            the limit and no more: the RPC caps without counting what it
            dropped, so there is no honest number of hidden matches to give. */}
        {row.capNote === undefined ? null : (
          <span className="sidebar-hit-session-cap">{row.capNote}</span>
        )}
      </span>
    </div>
  );
}

/**
 * One matched record: which field it came from, how long ago, and the verbatim
 * transcript text around the match with the match marked in it.
 *
 * Inside the tree, deliberately. The rows are navigable content in a two-level
 * hierarchy, which is what a tree is; and the keyboard model this surface
 * already has — the roving tabindex, the arrow keys, type-to-search — is built
 * over `treeRows`, so a snippet row outside the tree would be a row the
 * keyboard could not reach.
 *
 * Also named from its contents rather than by an aria-label. It holds no
 * controls to be misnamed by, and an aria-label would flatten the `mark`
 * elements out of the accessible name along with everything else they carry.
 *
 * The row leads to its session's chat, scrolled to the record it matched
 * (B43 increment 4) — the uuid and cursor it carries are what the host's
 * `openSession` jump target is built from.
 */
function HitRow({
  row,
  meta,
  focused,
  onOpen,
  onRef,
  onFocusRow,
  onBlurRow,
}: {
  row: SidebarHitRow;
  onOpen: (row: SidebarHitRow) => void;
} & TreeItemProps): JSX.Element {
  return (
    <div
      ref={(element) => onRef(row.id, element)}
      className="sidebar-hit"
      data-field={row.field}
      role="treeitem"
      tabIndex={focused ? 0 : -1}
      aria-level={meta?.level}
      aria-posinset={meta?.posinset}
      aria-setsize={meta?.setsize}
      title={row.tooltip}
      onFocus={(event) => onFocusRow(row.id, event.currentTarget)}
      onBlur={(event) => onBlurRow(row.id, event.currentTarget)}
      onClick={() => onOpen(row)}
    >
      <span className="sidebar-hit-head">
        {/* Which field matched, in words rather than as a colour: the snippet
            below reads very differently depending on whether it is something
            the user typed or something a tool printed. */}
        <span className="sidebar-hit-field">{row.fieldLabel}</span>
        {/* Absent rather than guessed at when the record carried no timestamp. */}
        {row.time === '' ? null : <span className="sidebar-hit-time">{row.time}</span>}
      </span>
      {/* Verbatim transcript text. The matched runs are `mark` elements, which
          carry the fact in the markup as well as in the paint — the stylesheet
          adds weight and an underline on top, so the highlight survives a
          reader who cannot see the colour and a display that cannot show it. */}
      <span className="sidebar-hit-snippet">
        {row.segments.map((segment, index) =>
          segment.match ? (
            <mark className="sidebar-hit-match" key={index}>
              {segment.text}
            </mark>
          ) : (
            <span key={index}>{segment.text}</span>
          ),
        )}
      </span>
    </div>
  );
}

/**
 * The pin at the end of a session row's title line.
 *
 * It is deliberately not a tab stop. The row is a `treeitem` in a hand-built
 * tree with a roving tabindex, and a tab stop inside a tree item breaks that
 * pattern: Tab is supposed to enter the tree once and leave it once, with the
 * arrow keys doing everything in between. So the control is a button the
 * pointer can press and an assistive technology can find and activate, while
 * the keyboard reaches the same round trip through the row's own Alt+P — both
 * of them through the one handler, so they always agree.
 *
 * The press must not also open the session: the click is stopped at the button,
 * and the mousedown default is suppressed so pressing it leaves the keyboard on
 * the row rather than moving it into the button and dropping the row's tab
 * stop.
 *
 * The box it occupies is reserved on every row whether the pin is showing or
 * not, so revealing it on hover moves neither the title nor the time.
 */
/**
 * The mark read / mark unread control on a session row. It names the action a
 * press performs, and is absent when the daemon sends no read state.
 */
function ReadToggle({
  row,
  onToggleRead,
}: {
  row: SidebarSessionRow;
  onToggleRead: (row: SidebarSessionRow) => void;
}): JSX.Element | null {
  if (row.unread === undefined) return null;
  const label = row.unread ? MARK_READ_LABEL : MARK_UNREAD_LABEL;
  return (
    <button
      type="button"
      className="sidebar-read-toggle"
      tabIndex={-1}
      aria-label={label}
      title={label}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        onToggleRead(row);
      }}
    >
      <svg className="sidebar-mark-read-glyph" viewBox="0 0 16 16" aria-hidden="true">
        <path d={MARK_READ_PATH} />
      </svg>
    </button>
  );
}

function PinToggle({
  row,
  onTogglePin,
}: {
  row: SidebarSessionRow;
  onTogglePin: (row: SidebarSessionRow) => void;
}): JSX.Element {
  const label = row.pinned ? UNPIN_LABEL : PIN_LABEL;
  return (
    <button
      type="button"
      className={`sidebar-pin${row.pinned ? ' is-pinned' : ''}`}
      tabIndex={-1}
      aria-label={label}
      aria-pressed={row.pinned}
      title={label}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        onTogglePin(row);
      }}
    >
      <svg className="sidebar-pin-glyph" viewBox="0 0 16 16" aria-hidden="true">
        <path d={PIN_PATH} />
      </svg>
    </button>
  );
}

/**
 * The archive toggle beside the pin at the end of a session row's title
 * line. Same reasoning as PinToggle in every particular but one: it has no
 * keyboard shortcut of its own to stay in step with, since Alt+P has no
 * archive analogue and inventing one risks colliding with something VS Code
 * or the OS already owns. The button and the native context menu's Archive
 * / Unarchive entries are the only two ways to reach it.
 *
 * Which action it offers — archive or unarchive — comes from row.archived,
 * which the tree already computes as "is this session in the merged
 * Archived bucket", so the control always agrees with the group the row is
 * actually sitting in.
 */
function ArchiveToggle({
  row,
  onToggleArchive,
}: {
  row: SidebarSessionRow;
  onToggleArchive: (row: SidebarSessionRow) => void;
}): JSX.Element {
  const label = row.archived ? UNARCHIVE_LABEL : ARCHIVE_LABEL;
  return (
    <button
      type="button"
      className={`sidebar-archive${row.archived ? ' is-archived' : ''}`}
      tabIndex={-1}
      aria-label={label}
      aria-pressed={row.archived}
      title={label}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        onToggleArchive(row);
      }}
    >
      <svg className="sidebar-archive-glyph" viewBox="0 0 16 16" aria-hidden="true">
        <path d={ARCHIVE_PATH} />
      </svg>
    </button>
  );
}

/**
 * One nested task row, mock 3a's design: a type chip, a two-line body of label
 * over live metrics, and the affordance the task's kind and state ask for.
 *
 * Only turn-scoped work is ever drawn here. Mock 5a's lane model puts detached
 * jobs in a dock of their own rather than under the session that started them,
 * and today's TaskKind has none — SUB and RUN are both work the current turn is
 * waiting on.
 *
 * Clicking the row opens the session's chat, which is where a live task can be
 * followed and read, or the sidecar transcript for a row with no live handle
 * behind it; the stop control is the one thing on the row that does something
 * else, so it stops the click from reaching the row.
 */
function TaskRow({
  row,
  meta,
  focused,
  stopping,
  onOpen,
  onStop,
  onRef,
  onFocusRow,
  onBlurRow,
}: {
  row: SidebarTaskRow;
  /** True while a stop has been asked for and not yet answered. */
  stopping: boolean;
  onOpen: (row: SidebarTaskRow) => void;
  onStop: (row: SidebarTaskRow) => void;
} & TreeItemProps): JSX.Element {
  return (
    <div
      ref={(element) => onRef(row.id, element)}
      className={`sidebar-task is-${row.state}`}
      data-task-id={row.taskId}
      data-state={row.state}
      role="treeitem"
      tabIndex={focused ? 0 : -1}
      // The row names itself for the same reason a session row does: the stop
      // button inside it is content, and without this the row is announced as
      // "pnpm -r test running Stop task", ending on a control's label.
      aria-label={row.accessibleName}
      aria-level={meta?.level}
      aria-posinset={meta?.posinset}
      aria-setsize={meta?.setsize}
      aria-keyshortcuts={row.affordance === 'stop' ? STOP_KEY_SHORTCUT : undefined}
      onFocus={(event) => onFocusRow(row.id, event.currentTarget)}
      onBlur={(event) => onBlurRow(row.id, event.currentTarget)}
      onClick={() => onOpen(row)}
    >
      <span className="sidebar-task-badge" data-kind={row.badge}>
        {row.badge}
      </span>
      {/* Same reasoning as the session row above: the tooltip hangs on the body
          so it stays out of the accessible description of a row that already
          names itself. Both of a task row's lines ellipsize, and a subagent's
          title is the prompt it was handed. */}
      <span className="sidebar-task-body" title={row.tooltip}>
        {/* Line 1 is the title plus, at its end, what the task has spent (B46).
            The figure sits in a slot the title's ellipsis cannot reach, which
            is the whole reason it left the metrics line below: delegated work
            is where a session's tokens go, and in a sidebar narrow enough to
            need an ellipsis at all the line below was cut long before it got
            to the number. The title gives up the width instead. Absent on a row
            whose source reports no figure — nothing drawn, no placeholder. */}
        <span className="sidebar-task-headline">
          <span className="sidebar-task-title">{row.title}</span>
          {row.tokensLabel !== undefined ? (
            <span className="sidebar-task-tokens">{row.tokensLabel}</span>
          ) : null}
        </span>
        {/* Drawn whether or not there is anything to say yet. Mock 3a's task
            row is two lines, and a row that grows its second line when the
            first metric lands would shove every row under it down the list
            mid-glance. */}
        <span className="sidebar-task-detail">{row.detail}</span>
      </span>
      {row.affordance === 'pulse' ? (
        // A subagent is the assistant's own delegation: the row reports that it
        // is running rather than offering to end it. It reports it with the
        // same turning mark the session row uses, so one glyph means "working"
        // wherever it appears. The mark is decoration — the detail line beside
        // it carries the same fact in words.
        <RunningGlyph className="sidebar-spinner" />
      ) : null}
      {row.affordance === 'stop' ? (
        <button
          type="button"
          className="sidebar-task-stop"
          tabIndex={-1}
          disabled={stopping}
          aria-label={stopping ? STOP_PENDING_LABEL : STOP_LABEL}
          title={stopping ? STOP_PENDING_LABEL : STOP_LABEL}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation();
            onStop(row);
          }}
        >
          <span className="sidebar-task-stop-glyph" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

/**
 * The mark in a row's status column.
 *
 * Four of the five states are the mock's 8px dot, which differs by fill,
 * radius and colour. Running is not: the mock gave it the same dot with an
 * opacity pulse on it, and across a list of rows that reads as a dot someone
 * forgot to finish drawing rather than as work in progress. It gets the
 * circular-arrows mark the native TreeView used instead, turning in the same
 * column so nothing beside it moves.
 *
 * The mark is decoration in both forms: the status word on the meta line and
 * the row's own accessible name both say which state this is.
 */
function StatusMark({ state }: { state: SidebarSessionRow['state'] }): JSX.Element {
  if (state === 'running') return <RunningGlyph className="sidebar-spinner" />;
  return <span className="sidebar-dot" data-state={state} aria-hidden="true" />;
}

/**
 * Which checkout the session runs in, as a glyph and one name.
 *
 * Mock 4a spent a trailing segment of the meta line on the literal word
 * "worktree", beside a name that was usually the branch name over again. The
 * glyph says it instead, and the name it labels is drawn once. A worktree with
 * no branch to name still gets a chip: without one there would be nothing on
 * the row saying the session's files are somewhere other than the repo the
 * group header names, which is the fact the word used to carry.
 *
 * The glyph is decoration — the chip's own title says which one it is for the
 * pointer, and the row's accessible name says it in words for a reader.
 */
function BranchChip({ row }: { row: SidebarSessionRow }): JSX.Element | null {
  const name = branchChipName(row);
  if (name === undefined) return null;
  return (
    <span className="sidebar-branch" title={branchChipTitle(name, row.isWorktree)}>
      {row.isWorktree ? <WorktreeGlyph /> : <BranchGlyph />}
      {/* The name carries the truncation, not the chip: a flex box has no text
          of its own for an ellipsis to replace. */}
      <span className="sidebar-branch-name">{name}</span>
    </span>
  );
}

function BranchGlyph(): JSX.Element {
  return (
    <svg className="sidebar-branch-glyph" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="4" cy="3.5" r="1.8" />
      <circle cx="4" cy="12.5" r="1.8" />
      <circle cx="12" cy="3.5" r="1.8" />
      <path d="M4 5.3v5.4M12 5.3c0 3-3 3.2-8 3.2" />
    </svg>
  );
}

/**
 * The branch mark for a session that runs in a managed worktree: the same
 * trunk and fork, with the fork ending in a checked-out box rather than in
 * another commit. It is the one thing that says the session's files are
 * somewhere other than the repo the group row above it names.
 */
function WorktreeGlyph(): JSX.Element {
  return (
    <svg className="sidebar-branch-glyph" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="4" cy="3.5" r="1.8" />
      <circle cx="4" cy="12.5" r="1.8" />
      {/* The fork stops at the left edge of the box rather than running under
          it: the box is drawn hollow like the commit circles beside it, so a
          line carried inside would cross its edge and dead-end in the middle
          of it. */}
      <path d="M4 5.3v5.4M4 8.5c3.2 0 5-1 5-4.1" />
      <rect x="9" y="1.4" width="5.8" height="5.8" rx="1" />
    </svg>
  );
}
