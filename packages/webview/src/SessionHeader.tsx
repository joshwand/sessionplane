// The metric strip at the top of the session view: context, elapsed, changes,
// spend, plus the model and branch the header already carried.
//
// Every field can be missing, and for a cold session most of them are: the
// daemon only knows context and spend for turns it watched, and elapsed and
// changes are read off the transcript items actually loaded. A missing field
// renders as nothing rather than as a zero or a placeholder, so the strip
// shrinks to whatever is actually known — down to empty.

import type { ChatItem, ContextUsage, ProfileSwitchRecord, Session } from '@sessionplane/protocol';
import { presetById } from '@sessionplane/protocol';

import {
  SPEND_TITLE,
  contextMeterText,
  copilotUsageTitle,
  creditsChipText,
  creditsText,
  readCopilotUsage,
  readCostUsd,
  spendText,
} from './ComposerToolbar.js';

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

/**
 * Human label for a profile id. Resolves to the shipped preset's `displayName`
 * when the id names one; a user-defined profile carries no display name over
 * the wire (only `activeProfileId` and `profileHistory` are), so its raw id is
 * shown instead of inventing a label the daemon never sent.
 */
export function profileDisplayName(profileId: string): string {
  return presetById(profileId)?.displayName ?? profileId;
}

/** The most recent profile switch, if this session has switched at least once. */
export function latestProfileHistoryEntry(
  history: ProfileSwitchRecord[] | undefined,
): ProfileSwitchRecord | undefined {
  if (history === undefined || history.length === 0) return undefined;
  return history[history.length - 1];
}

/**
 * Tooltip for the profile chip. Carries the most recent fallback switch's
 * `statusDetail`, which is how a quota fallback becomes discoverable without
 * reading the daemon log; a session that has never switched profile falls
 * back to a plain label.
 */
export function profileChipTitle(
  activeProfileId: string,
  history: ProfileSwitchRecord[] | undefined,
): string {
  const latest = latestProfileHistoryEntry(history);
  if (latest !== undefined) return latest.statusDetail;
  return `Running on ${profileDisplayName(activeProfileId)}.`;
}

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
 * True when this tool item wrote to a file. Two shapes count: an edit, which
 * carries hunks, and a whole-file write, which records an empty patch and is
 * only recognizable by the tool that produced it — the create discriminator
 * the daemon reads is not part of the view the webview receives.
 */
function editedFile(item: Extract<ChatItem, { kind: 'tool' }>): string | undefined {
  const path = item.file?.filePath;
  if (path === undefined) return undefined;
  if ((item.file?.structuredPatch?.length ?? 0) > 0) return path;
  return item.name === 'Write' ? path : undefined;
}

/** Paths edited by these items or by any subagent working under them. */
export function editedPaths(items: ChatItem[], into = new Set<string>()): Set<string> {
  for (const item of items) {
    if (item.kind === 'subagent') {
      // A subagent's edits are the session's edits; the transcript just nests
      // them under the call that delegated the work.
      editedPaths(item.items, into);
      continue;
    }
    if (item.kind !== 'tool') continue;
    for (const file of item.files ?? []) if (file.filePath !== undefined) into.add(file.filePath);
    const path = editedFile(item);
    if (path !== undefined) into.add(path);
  }
  return into;
}

/**
 * Files changed. The daemon's count covers the whole transcript, so it wins —
 * except when it says zero while the loaded transcript visibly contains an
 * edit. That happens live: the store reports {0,0,0} for a session it scanned
 * before the edit landed, and the daemon's index lags appends. Rendering
 * "Changes 0" next to a diff the reader can see is worse than being a page
 * behind, so the loaded count takes over in exactly that case.
 */
export function changesSummary(
  session: Session | undefined,
  items: ChatItem[],
): ChangesSummary | undefined {
  const files = session?.diffStat?.files;
  const loaded = editedPaths(items).size;
  if (typeof files === 'number' && (files > 0 || loaded === 0)) {
    return { files, source: 'session' };
  }
  return loaded > 0 ? { files: loaded, source: 'loaded' } : undefined;
}

/**
 * The context reading for the header. The meter's own text already ends in
 * "tokens" when the window size is unknown, so the "ctx" label is added only
 * to the form that would otherwise be a bare pair of numbers.
 */
export function contextHeaderText(usage: ContextUsage): string {
  const text = contextMeterText(usage);
  return usage.maxTokens === undefined || usage.maxTokens <= 0 ? text : `${text} ctx`;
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
  const copilotUsage = readCopilotUsage(session);

  return (
    <span className="meta session-metrics">
      {session?.model !== undefined && <span className="metric-model">{shortModel(session.model)}</span>}
      {session?.activeProfileId !== undefined && (
        <span
          className="metric-profile"
          title={profileChipTitle(session.activeProfileId, session.profileHistory)}
        >
          {profileDisplayName(session.activeProfileId)}
        </span>
      )}
      {contextUsage !== undefined && (
        <span className="metric-context" title={CONTEXT_TITLE}>
          {contextHeaderText(contextUsage)}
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
      {copilotUsage !== undefined && (
        <span className="metric-credits" title={copilotUsageTitle(copilotUsage)}>
          {costUsd !== undefined ? creditsChipText(copilotUsage) : creditsText(copilotUsage.credits)}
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
