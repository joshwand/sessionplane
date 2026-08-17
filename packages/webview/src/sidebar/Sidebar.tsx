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

import { onSidebarHostMessage, sidebarVscodeApi } from './bridge.js';
import {
  applySidebarMessage,
  initialSidebarState,
  isGroupCollapsed,
  isTreeRow,
  scopeChips,
  sidebarRows,
  treeRowMeta,
  type GroupExpansion,
  type ScopeChip,
  type SidebarGroupRow,
  type SidebarRow,
  type SidebarSessionRow,
  type SidebarTreeRow,
} from './model.js';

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

/** The glyph in the search field, mock 1a's collapsed-search affordance. */
const SEARCH_GLYPH = '⌕';

const SEARCH_PLACEHOLDER = 'Filter sessions…';

/** Accessible name of the tree, and of the search field. */
const TREE_LABEL = 'Agent sessions';
const SEARCH_LABEL = 'Filter sessions';

/**
 * Keyboard shortcuts announced on the tree, in the format aria-keyshortcuts
 * wants. Pinning has no menu of its own that a keyboard can open, so the row
 * says how to do it without one.
 */
const TREE_KEY_SHORTCUTS = 'Enter Space ArrowRight ArrowLeft Home End Shift+P';

/**
 * The webviewSection values the manifest's webview/context menus match on, and
 * the context keys their when-clauses read. VS Code hands whatever object sits
 * in data-vscode-context to the command as its argument, so these keys are
 * both the menu's filter and the command's parameters.
 */
const SESSION_MENU_SECTION = 'vsagentSession';
const PROJECT_MENU_SECTION = 'vsagentProject';

/** Context object for a session row's native menu. */
function sessionMenuContext(row: SidebarSessionRow): string {
  return JSON.stringify({
    webviewSection: SESSION_MENU_SECTION,
    preventDefaultContextMenuItems: true,
    sessionId: row.sessionId,
    vsagentPinned: row.pinned,
    vsagentWorktree: row.isWorktree,
  });
}

/** Context object for a project row's native menu, or none for other groups. */
function groupMenuContext(row: SidebarGroupRow): string | undefined {
  if (row.projectPath === undefined) return undefined;
  return JSON.stringify({
    webviewSection: PROJECT_MENU_SECTION,
    preventDefaultContextMenuItems: true,
    projectPath: row.projectPath,
  });
}

export function Sidebar(): JSX.Element {
  const [state, dispatch] = useReducer(applySidebarMessage, initialSidebarState);
  const [expansion, setExpansion] = useState<GroupExpansion>(() => new Map());
  const [selectedSessionId, setSelectedSessionId] = useState<string | undefined>(undefined);
  const [now, setNow] = useState(() => Date.now());
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  /** Which row holds the tree's single tab stop (the roving tabindex). */
  const [activeRowId, setActiveRowId] = useState<string | undefined>(undefined);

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
  const pendingFocus = useRef<string | undefined>(undefined);

  const openSearch = useCallback((seed?: string) => {
    pendingFocus.current = undefined;
    searchReturn.current = focusedRow.current;
    setSearchOpen(true);
    if (seed !== undefined) setQuery(seed);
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
      if (message.type === 'focusSearch') openSearch();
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
    () => sidebarRows({ ...state, query }, now, expansion),
    [state, query, now, expansion],
  );
  const treeRows = useMemo(() => rows.filter(isTreeRow), [rows]);
  const meta = useMemo(() => treeRowMeta(rows), [rows]);
  const chips = useMemo(() => scopeChips(state), [state]);

  // The tab stop follows the rows: a row that scrolled out of the list on the
  // last push must not take the tree's only tab stop with it, or a Tab into
  // the list lands nowhere.
  const focusedRowId =
    treeRows.find((row) => row.id === activeRowId)?.id ?? treeRows[0]?.id ?? undefined;

  const open = useCallback((sessionId: string): void => {
    setSelectedSessionId(sessionId);
    sidebarVscodeApi().postMessage({ type: 'openSession', sessionId });
  }, []);

  const toggle = useCallback((groupId: string): void => {
    setExpansion((current) => {
      const next = new Map(current);
      next.set(groupId, isGroupCollapsed(groupId, current));
      return next;
    });
  }, []);

  const setCollapsed = useCallback((groupId: string, collapsed: boolean): void => {
    setExpansion((current) => {
      const next = new Map(current);
      next.set(groupId, !collapsed);
      return next;
    });
  }, []);

  const chooseScope = useCallback((scope: ScopeChip['scope']): void => {
    // The host owns the scope: it persists it and pushes it back, and the
    // state only changes when it does.
    sidebarVscodeApi().postMessage({ type: 'setScope', scope });
  }, []);

  const activate = useCallback(
    (row: SidebarTreeRow): void => {
      if (row.kind === 'session') open(row.sessionId);
      else if (row.collapsible) toggle(row.id);
    },
    [open, toggle],
  );

  const focusRow = useCallback((rowId: string | undefined): void => {
    if (rowId === undefined) return;
    setActiveRowId(rowId);
    rowElements.current.get(rowId)?.focus();
  }, []);

  // The tab stop follows whatever took focus, however it took it: a click, a
  // Tab into the list, or the arrow keys above.
  const onRowFocus = useCallback((rowId: string): void => {
    setActiveRowId(rowId);
  }, []);

  useEffect(() => {
    focusedRow.current = focusedRowId;
    const wanted = pendingFocus.current;
    if (wanted === undefined) return;
    // A row that never comes back — its session was filtered away and then
    // removed — would otherwise leave this armed forever, so the first row
    // stands in once the list has rows again.
    const element = rowElements.current.get(wanted) ?? rowElements.current.get(treeRows[0]?.id ?? '');
    if (element === undefined) return;
    pendingFocus.current = undefined;
    element.focus();
  });

  /**
   * Dismiss the search and put focus back where it came from. Focus lives in
   * the field while it is open, and closing it without handing focus back
   * would drop the keyboard on the document body.
   */
  const closeSearch = useCallback((): void => {
    // The rows the search narrowed the list to are about to be replaced by the
    // whole list again, so the row to focus may not exist yet. The effect
    // below picks it up once it does.
    pendingFocus.current = searchReturn.current ?? focusedRow.current;
    setSearchOpen(false);
    setQuery('');
  }, []);

  /** The id of the row that currently holds focus, if a row does. */
  const focusedElementRow = useCallback((): string | undefined => {
    const active = document.activeElement;
    for (const [rowId, element] of rowElements.current) {
      if (element === active) return rowId;
    }
    return undefined;
  }, []);

  const onTreeKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>): void => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      // Which row the keystroke is about is answered by what actually holds
      // focus, falling back to the tab stop for a key pressed on the tree
      // itself. The two agree except in the moment after focus moved and
      // before the re-render that records it.
      const index = treeRows.findIndex((row) => row.id === (focusedElementRow() ?? focusedRowId));
      const row = index === -1 ? undefined : treeRows[index];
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
        case 'ArrowRight':
          if (row === undefined) return;
          event.preventDefault();
          // Closed: open it. Open: step into it. A leaf has nowhere to go.
          if (row.kind === 'group' && row.collapsible && row.collapsed) setCollapsed(row.id, false);
          else if (row.kind === 'group' && row.collapsible) move(index + 1);
          return;
        case 'ArrowLeft':
          if (row === undefined) return;
          event.preventDefault();
          if (row.kind === 'group' && row.collapsible && !row.collapsed) setCollapsed(row.id, true);
          else focusRow(meta.get(row.id)?.parentId);
          return;
        case 'Enter':
        case ' ':
          if (row === undefined) return;
          event.preventDefault();
          activate(row);
          return;
        case 'Escape':
          if (searchOpen) {
            event.preventDefault();
            closeSearch();
          }
          return;
        default:
          break;
      }
      // Pinning is a native context-menu item, and a context menu is not
      // always reachable from a keyboard, so the focused row answers a
      // shortcut of its own for the same round trip.
      if (event.key === 'P' && event.shiftKey) {
        if (row?.kind !== 'session') return;
        event.preventDefault();
        sidebarVscodeApi().postMessage({
          type: 'setPinned',
          sessionId: row.sessionId,
          pinned: !row.pinned,
        });
        return;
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
      closeSearch,
      focusRow,
      focusedElementRow,
      focusedRowId,
      meta,
      openSearch,
      query,
      searchOpen,
      setCollapsed,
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
        onQueryChange={setQuery}
        onCloseSearch={closeSearch}
        onOpenSearch={openSearch}
        onChooseScope={chooseScope}
      />
      <ul
        className="sidebar-rows"
        role="tree"
        aria-label={TREE_LABEL}
        aria-keyshortcuts={TREE_KEY_SHORTCUTS}
        onKeyDown={onTreeKeyDown}
      >
        {renderItems(rows).map((item) => {
          if (item.kind === 'sessions') {
            return (
              <li className="sidebar-session-block" key={item.id} role="none">
                <ul className="sidebar-rows" role="none">
                  {item.rows.map((row) => (
                    <li key={row.id} role="none">
                      <SessionRow
                        row={row}
                        meta={meta.get(row.id)}
                        selected={row.sessionId === selectedSessionId}
                        focused={row.id === focusedRowId}
                        onOpen={open}
                        onRef={registerRow}
                        onFocusRow={onRowFocus}
                      />
                    </li>
                  ))}
                </ul>
              </li>
            );
          }
          if (item.row.kind === 'group') {
            return (
              <li key={item.row.id} role="none">
                <GroupRow
                  row={item.row}
                  meta={meta.get(item.row.id)}
                  focused={item.row.id === focusedRowId}
                  onToggle={toggle}
                  onRef={registerRow}
                  onFocusRow={onRowFocus}
                />
              </li>
            );
          }
          return (
            <li key={item.row.id} className="sidebar-message" role="none">
              <span className="sidebar-message-text">{item.row.text}</span>
              {item.row.hint === undefined ? null : (
                <span className="sidebar-message-hint">{item.row.hint}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * The search field and the scope chips of mock 1a.
 *
 * Mock 4a hides search behind a `⌕` button in its own header bar, but a
 * webview view does not draw its header: VS Code draws the title bar and fills
 * it from the `view/title` menu. So the button lives there, as the
 * `vsagent.searchSessions` command, and asks the view to reveal this field —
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
  onCloseSearch,
  onOpenSearch,
  onChooseScope,
}: {
  chips: readonly ScopeChip[];
  query: string;
  searchOpen: boolean;
  inputRef: React.MutableRefObject<HTMLInputElement | null>;
  onQueryChange: (query: string) => void;
  onCloseSearch: () => void;
  onOpenSearch: () => void;
  onChooseScope: (scope: ScopeChip['scope']) => void;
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
              if (event.key !== 'Escape') return;
              event.preventDefault();
              onCloseSearch();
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
    </div>
  );
}

/**
 * One rendered item per element of the list: a group or message row on its own,
 * and every unbroken run of session rows collected into one block.
 *
 * The block is what mock 4a insets and rules off — an expanded project's
 * sessions sit in a padded band between the header above them and whatever
 * follows — and a flat list of rows has nothing for those rules to hang on.
 */
type SidebarRenderItem =
  | { kind: 'sessions'; id: string; rows: SidebarSessionRow[] }
  | { kind: 'row'; row: Exclude<SidebarRow, SidebarSessionRow> };

function renderItems(rows: readonly SidebarRow[]): SidebarRenderItem[] {
  const items: SidebarRenderItem[] = [];
  for (const row of rows) {
    if (row.kind !== 'session') {
      items.push({ kind: 'row', row });
      continue;
    }
    const last = items[items.length - 1];
    if (last?.kind === 'sessions') last.rows.push(row);
    else items.push({ kind: 'sessions', id: `block:${row.id}`, rows: [row] });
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
  onFocusRow: (rowId: string) => void;
}

function GroupRow({
  row,
  meta,
  focused,
  onToggle,
  onRef,
  onFocusRow,
}: {
  row: SidebarGroupRow;
  onToggle: (groupId: string) => void;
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
      onFocus={() => onFocusRow(row.id)}
      onClick={() => {
        if (row.collapsible) onToggle(row.id);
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
      <span className="sidebar-count-pill">{row.count}</span>
    </div>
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
  onRef,
  onFocusRow,
}: {
  row: SidebarSessionRow;
  selected: boolean;
  onOpen: (sessionId: string) => void;
} & TreeItemProps): JSX.Element {
  const classes = ['sidebar-session', `is-${row.state}`];
  if (selected) classes.push('is-selected');
  if (row.pinned) classes.push('is-pinned');
  return (
    <div
      ref={(element) => onRef(row.id, element)}
      className={classes.join(' ')}
      data-session-id={row.sessionId}
      data-state={row.state}
      data-vscode-context={sessionMenuContext(row)}
      role="treeitem"
      tabIndex={focused ? 0 : -1}
      aria-level={meta?.level}
      aria-posinset={meta?.posinset}
      aria-setsize={meta?.setsize}
      aria-selected={selected}
      onFocus={() => onFocusRow(row.id)}
      onClick={() => onOpen(row.sessionId)}
    >
      {/* Delegated work is nested in stage 4; today the gutter says whether a
          row has any, and keeps every title on the same x either way. */}
      <span
        className={`sidebar-twisty${row.hasChildren ? '' : ' is-leaf'}`}
        aria-hidden="true"
      >
        {row.hasChildren ? TWISTY_CLOSED : TWISTY_LEAF}
      </span>
      <span className="sidebar-dot" data-state={row.state} aria-hidden="true" />
      <span className="sidebar-session-body">
        <span className="sidebar-session-line">
          <span className="sidebar-session-title">{row.title}</span>
          <span className="sidebar-session-time">{row.time}</span>
        </span>
        <span className="sidebar-session-meta">
          {row.statusWord === '' ? null : (
            <span className="sidebar-status-word">{row.statusWord}</span>
          )}
          {row.branch === undefined ? null : (
            <span className="sidebar-branch">
              <BranchGlyph />
              {/* The name carries the truncation, not the chip: a flex box has
                  no text of its own for an ellipsis to replace. */}
              <span className="sidebar-branch-name">{row.branch}</span>
            </span>
          )}
          {row.trailing.map((part) => (
            <span className="sidebar-meta-trailing" key={part}>
              {part}
            </span>
          ))}
        </span>
        {row.activity === undefined ? null : (
          <span className={`sidebar-activity is-${row.activity.style}`}>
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
