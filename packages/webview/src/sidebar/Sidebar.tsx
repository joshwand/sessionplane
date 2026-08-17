// Sidebar view: the session list the activity-bar view renders, laid out as
// mock 4a asks — project groups with a folder glyph and a count pill, over
// session rows of up to three lines whose typography tracks the session's
// state. A row click asks the host to open that session's chat.

import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';

import { onSidebarHostMessage, sidebarVscodeApi } from './bridge.js';
import {
  applySidebarMessage,
  initialSidebarState,
  isGroupCollapsed,
  sidebarRows,
  type GroupExpansion,
  type SidebarGroupRow,
  type SidebarRow,
  type SidebarSessionRow,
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

export function Sidebar(): JSX.Element {
  const [state, dispatch] = useReducer(applySidebarMessage, initialSidebarState);
  const [expansion, setExpansion] = useState<GroupExpansion>(() => new Map());
  const [selectedSessionId, setSelectedSessionId] = useState<string | undefined>(undefined);
  const [now, setNow] = useState(() => Date.now());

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
    });
    // The host holds the session list before this view is resolved, and a view
    // can be re-resolved, so the handshake is what makes it push everything.
    sidebarVscodeApi().postMessage({ type: 'ready' });
    return stop;
  }, []);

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

  const rows = useMemo(() => sidebarRows(state, now, expansion), [state, now, expansion]);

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

  return (
    <div className="sidebar">
      <ul className="sidebar-rows">
        {renderItems(rows).map((item) => {
          if (item.kind === 'sessions') {
            return (
              <li className="sidebar-session-block" key={item.id}>
                <ul className="sidebar-rows">
                  {item.rows.map((row) => (
                    <li key={row.id}>
                      <SessionRow
                        row={row}
                        selected={row.sessionId === selectedSessionId}
                        onOpen={open}
                      />
                    </li>
                  ))}
                </ul>
              </li>
            );
          }
          if (item.row.kind === 'group') {
            return (
              <li key={item.row.id}>
                <GroupRow row={item.row} onToggle={toggle} />
              </li>
            );
          }
          return (
            <li key={item.row.id} className="sidebar-message">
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

function GroupRow({
  row,
  onToggle,
}: {
  row: SidebarGroupRow;
  onToggle: (groupId: string) => void;
}): JSX.Element {
  const twisty = row.collapsed ? TWISTY_CLOSED : TWISTY_OPEN;
  const body = (
    <>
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
    </>
  );
  const className = `sidebar-group is-${row.variant}`;
  if (!row.collapsible) {
    return (
      <div className={className} data-group-id={row.id}>
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      className={className}
      data-group-id={row.id}
      aria-expanded={!row.collapsed}
      onClick={() => onToggle(row.id)}
    >
      {body}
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
  selected,
  onOpen,
}: {
  row: SidebarSessionRow;
  selected: boolean;
  onOpen: (sessionId: string) => void;
}): JSX.Element {
  const classes = ['sidebar-session', `is-${row.state}`];
  if (selected) classes.push('is-selected');
  if (row.pinned) classes.push('is-pinned');
  return (
    <button
      type="button"
      className={classes.join(' ')}
      data-session-id={row.sessionId}
      data-state={row.state}
      aria-current={selected ? 'true' : undefined}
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
    </button>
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
