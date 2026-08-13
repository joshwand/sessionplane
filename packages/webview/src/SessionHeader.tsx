// The metric strip at the top of the session view: context, elapsed, changes,
// spend, plus the model and branch the header already carried.
//
// Every field can be missing, and for a cold session most of them are: the
// daemon only knows context and spend for turns it watched, and elapsed and
// changes are read off the transcript items actually loaded. A missing field
// renders as nothing rather than as a zero or a placeholder, so the strip
// shrinks to whatever is actually known — down to empty.

import type { ChatItem, Session } from '@vsagent/protocol';

import { SPEND_TITLE, contextMeterText, readCostUsd, spendText } from './ComposerToolbar.js';

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const SECONDS_PER_HOUR = SECONDS_PER_MINUTE * MINUTES_PER_HOUR;
/** Minutes are padded to two digits inside an hours-and-minutes reading. */
const MINUTE_PAD = 2;

/**
 * Marks a reading as a lower bound, the same glyph the spend readout uses.
 * Elapsed carries it when earlier pages of the transcript are still unloaded,
 * because the span measured then starts at the oldest item in hand rather than
 * at the session's first turn.
 */
const FLOOR_SUFFIX = '+';

const CONTEXT_TITLE = 'Context in use for this session, as the daemon last measured it.';

const ELAPSED_TITLE = 'Time from the first to the last loaded transcript item.';
const ELAPSED_PARTIAL_TITLE =
  'At least this long — measured from the oldest loaded item, and earlier ' +
  'messages have not been loaded yet.';

const CHANGES_SESSION_TITLE =
  'Files this session edited, counted over the whole transcript by the daemon.';
const CHANGES_LOADED_TITLE =
  'Files edited in the loaded part of the transcript. The daemon reported no ' +
  'whole-session count for this one.';

/** Where a "Changes N" count came from, which decides how it is explained. */
export type ChangesSource = 'session' | 'loaded';

export interface ChangesSummary {
  files: number;
  source: ChangesSource;
}

/**
 * Files changed. The daemon's own diff stat is exact-or-absent and covers the
 * whole transcript, so it wins; without it, the loaded items are counted and
 * the tooltip says that is what the number means.
 */
export function changesSummary(
  session: Session | undefined,
  items: ChatItem[],
): ChangesSummary | undefined {
  const files = session?.diffStat?.files;
  if (typeof files === 'number') return { files, source: 'session' };
  const paths = new Set<string>();
  for (const item of items) {
    if (item.kind !== 'tool') continue;
    const path = item.file?.filePath;
    if (path === undefined) continue;
    if ((item.file?.structuredPatch?.length ?? 0) === 0) continue;
    paths.add(path);
  }
  return paths.size > 0 ? { files: paths.size, source: 'loaded' } : undefined;
}

/** Milliseconds between the oldest and newest timestamped item, if there are two. */
export function elapsedMs(items: ChatItem[]): number | undefined {
  let first: number | undefined;
  let last: number | undefined;
  for (const item of items) {
    if (item.timestamp === undefined) continue;
    const at = Date.parse(item.timestamp);
    if (!Number.isFinite(at)) continue;
    if (first === undefined || at < first) first = at;
    if (last === undefined || at > last) last = at;
  }
  if (first === undefined || last === undefined || last <= first) return undefined;
  return last - first;
}

/** "45s", "12m", "2h 05m". */
export function formatElapsed(ms: number): string {
  const seconds = Math.round(ms / MS_PER_SECOND);
  if (seconds < SECONDS_PER_MINUTE) return `${seconds}s`;
  if (seconds < SECONDS_PER_HOUR) return `${Math.floor(seconds / SECONDS_PER_MINUTE)}m`;
  const hours = Math.floor(seconds / SECONDS_PER_HOUR);
  const minutes = Math.floor((seconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  return `${hours}h ${String(minutes).padStart(MINUTE_PAD, '0')}m`;
}

export interface SessionHeaderProps {
  session: Session | undefined;
  items: ChatItem[];
  /** True while earlier pages of the transcript remain unloaded. */
  hasEarlier: boolean;
  /**
   * Scrolls the transcript to the most recent edit. Absent when no edit is
   * loaded to scroll to, which turns "Changes N" into a plain readout.
   */
  onShowChanges?: (() => void) | undefined;
}

export function SessionHeader(props: SessionHeaderProps): JSX.Element {
  const { session } = props;
  const contextUsage = session?.contextUsage;
  const elapsed = elapsedMs(props.items);
  const changes = changesSummary(session, props.items);
  const costUsd = readCostUsd(session);

  return (
    <span className="meta session-metrics">
      {session?.model !== undefined && <span className="metric-model">{shortModel(session.model)}</span>}
      {contextUsage !== undefined && (
        <span className="metric-context" title={CONTEXT_TITLE}>
          {contextMeterText(contextUsage)} ctx
        </span>
      )}
      {elapsed !== undefined && (
        <span
          className="metric-elapsed"
          title={props.hasEarlier ? ELAPSED_PARTIAL_TITLE : ELAPSED_TITLE}
        >
          {formatElapsed(elapsed)}
          {props.hasEarlier ? FLOOR_SUFFIX : ''}
        </span>
      )}
      {changes !== undefined &&
        (props.onShowChanges !== undefined ? (
          <button
            type="button"
            className="metric-changes"
            title={changes.source === 'session' ? CHANGES_SESSION_TITLE : CHANGES_LOADED_TITLE}
            onClick={props.onShowChanges}
          >
            Changes {changes.files}
          </button>
        ) : (
          <span
            className="metric-changes"
            title={changes.source === 'session' ? CHANGES_SESSION_TITLE : CHANGES_LOADED_TITLE}
          >
            Changes {changes.files}
          </span>
        ))}
      {costUsd !== undefined && (
        <span className="metric-spend" title={SPEND_TITLE} aria-label={SPEND_TITLE}>
          {spendText(costUsd)}
        </span>
      )}
      {session?.gitBranch !== undefined && (
        <span className="metric-branch">{session.gitBranch}</span>
      )}
    </span>
  );
}

function shortModel(model: string): string {
  return model.replace(/^claude-/, '');
}
