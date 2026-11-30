// The session subtitle: one line saying what a session is doing or last did.
// The daemon owns the wording so every client renders the same sentence, and
// it is built in one place so the phrasing can only change here.

import type { SessionActivity, SessionDiffStat, SessionStatus } from '@sessionplane/protocol';
import type { LastToolUse } from '@sessionplane/transcript';

/** Separator between the clauses of a subtitle. */
const CLAUSE_SEPARATOR = ' · ';

/** Typographic minus, so removed counts line up with added counts. */
const MINUS = '−';

/** Longest subtitle handed to clients; rows are one line at any width. */
const SUMMARY_MAX_LENGTH = 80;

const ELLIPSIS = '…';

const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;

/** Said when a session is mid-turn but its last tool call is unknown. */
const WORKING_FALLBACK = 'working';

/** Said when a session is blocked but reported no reason. */
const BLOCKED_FALLBACK = 'waiting for input';

/** Tool names of the permission requests a session is currently parked on. */
export interface PendingPermissions {
  toolNames: string[];
}

export interface ActivityInput {
  status: SessionStatus;
  /** What the session is blocked on, when status is needs-input. */
  needs?: string;
  /** Permission requests awaiting a decision, for sessions we host. */
  pendingPermissions?: PendingPermissions;
  /** Epoch ms the session entered its current status, when known. */
  statusSinceMs?: number;
  /** Edit footprint. Carried for callers, not spoken: clients render it themselves. */
  diffStat?: SessionDiffStat;
  lastToolUse?: LastToolUse;
  /** Project root, used to shorten absolute paths in the sentence. */
  projectRoot?: string;
  /** Epoch ms now; injectable so the sentence is testable. */
  nowMs?: number;
}

/**
 * The subtitle for a session, or undefined when there is nothing worth saying.
 * Absent is a valid answer, and the usual one: a session that is not running
 * and not blocked gets no line rather than a filler one.
 *
 * The edit counts are deliberately not said here. Clients carry diffStat as a
 * field of its own and render it as a segment they can drop when the row runs
 * out of width; repeating it inside the subtitle put the same numbers on the
 * row twice, in two different notations. The 'result' kind stays in the
 * protocol union for a future sentence to claim, but nothing produces it now.
 */
export function buildActivity(input: ActivityInput): SessionActivity | undefined {
  switch (input.status) {
    case 'running':
      return { summary: clamp(runningSummary(input)), kind: 'running' };
    case 'needs-input':
      return { summary: clamp(needsInputSummary(input)), kind: 'needs-input' };
    default:
      return undefined;
  }
}

/**
 * "+312 −44 · 7 files", or undefined when the session touched nothing. No
 * longer part of any subtitle (see buildActivity); kept as the canonical
 * rendering of a SessionDiffStat for callers that want the sentence.
 */
export function diffStatSentence(diffStat: SessionDiffStat | undefined): string | undefined {
  if (diffStat === undefined) return undefined;
  if (diffStat.files === 0) return undefined;
  const files = `${diffStat.files} file${diffStat.files === 1 ? '' : 's'}`;
  return `+${diffStat.added} ${MINUS}${diffStat.removed}${CLAUSE_SEPARATOR}${files}`;
}

/**
 * "editing src/foo.ts", "running tests". The verb comes from the tool and the
 * subject from its input, so an unfamiliar tool still produces a usable line.
 */
function runningSummary(input: ActivityInput): string {
  const tool = input.lastToolUse;
  if (tool === undefined) return WORKING_FALLBACK;
  const target = shorten(tool.target, input.projectRoot);
  // A description written by the model is already a phrase ("running tests");
  // prefixing it with a verb of ours would double the verb.
  if (tool.targetField === DESCRIPTION_FIELD && target !== undefined) return target;
  return toolPhrase(tool.name, target);
}

/** Tool input carrying a ready-made phrase rather than a bare subject. */
const DESCRIPTION_FIELD = 'description';

function toolPhrase(name: string, target: string | undefined): string {
  const subject = target === undefined ? '' : ` ${target}`;
  switch (name) {
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return `editing${subject}`;
    case 'Write':
      return `writing${subject}`;
    case 'Read':
      return `reading${subject}`;
    case 'Bash':
    case 'BashOutput':
      return target === undefined ? 'running a command' : `running ${target}`;
    case 'Grep':
    case 'Glob':
      return target === undefined ? 'searching' : `searching ${target}`;
    case 'WebFetch':
      return target === undefined ? 'fetching a page' : `fetching ${target}`;
    case 'WebSearch':
      return target === undefined ? 'searching the web' : `searching the web for ${target}`;
    case 'Task':
    case 'Agent':
      return target === undefined ? 'delegating to a subagent' : `delegating: ${target}`;
    case 'TodoWrite':
      return 'updating its task list';
    default:
      return target === undefined ? `running ${name}` : `${name}: ${target}`;
  }
}

function needsInputSummary(input: ActivityInput): string {
  const needs =
    permissionRequestPhrase(input.pendingPermissions) ??
    (input.needs !== undefined && input.needs.length > 0 ? input.needs : BLOCKED_FALLBACK);
  const waited = waitedClause(input.statusSinceMs, input.nowMs);
  return waited === undefined ? needs : `${needs}${CLAUSE_SEPARATOR}${waited}`;
}

/** "approve 3 file edits" — the noun collapses to a generic when tools differ. */
function permissionRequestPhrase(pending: PendingPermissions | undefined): string | undefined {
  const names = pending?.toolNames ?? [];
  if (names.length === 0) return undefined;
  const nouns = new Set(names.map(permissionNoun));
  const noun = nouns.size === 1 ? [...nouns][0] ?? GENERIC_PERMISSION_NOUN : GENERIC_PERMISSION_NOUN;
  return `approve ${names.length} ${noun}${names.length === 1 ? '' : 's'}`;
}

const GENERIC_PERMISSION_NOUN = 'tool call';

function permissionNoun(toolName: string): string {
  switch (toolName) {
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
    case 'Write':
      return 'file edit';
    case 'Bash':
      return 'command';
    default:
      return GENERIC_PERMISSION_NOUN;
  }
}

/** "waiting 4m", omitted when the daemon never saw the status change. */
function waitedClause(statusSinceMs: number | undefined, nowMs: number | undefined): string | undefined {
  if (statusSinceMs === undefined) return undefined;
  const now = nowMs ?? Date.now();
  // A stamp from the future measures a negative duration. Clamped rather than
  // left to fall through the sub-second suppression below by accident: what
  // that suppression means is "too early to say", and that is exactly the
  // right reading here. Producers clamp future stamps of their own (see the
  // observer's carryStatusSince), so the clause is not lost for the life of
  // the status; this only guarantees no negative duration is ever rendered.
  const elapsed = Math.max(0, now - statusSinceMs);
  if (elapsed < MS_PER_SECOND) return undefined;
  return `waiting ${formatDuration(elapsed)}`;
}

export function formatDuration(elapsedMs: number): string {
  if (elapsedMs < MS_PER_MINUTE) return `${Math.floor(elapsedMs / MS_PER_SECOND)}s`;
  if (elapsedMs < MS_PER_HOUR) return `${Math.floor(elapsedMs / MS_PER_MINUTE)}m`;
  const hours = Math.floor(elapsedMs / MS_PER_HOUR);
  const minutes = Math.floor((elapsedMs % MS_PER_HOUR) / MS_PER_MINUTE);
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

/**
 * Absolute paths inside the project shrink to their project-relative form;
 * anything else outside it keeps only its last segment, since a full path
 * never fits a subtitle.
 */
function shorten(target: string | undefined, projectRoot: string | undefined): string | undefined {
  if (target === undefined) return undefined;
  if (!target.startsWith('/')) return target;
  if (projectRoot !== undefined && projectRoot.length > 0 && target.startsWith(`${projectRoot}/`)) {
    return target.slice(projectRoot.length + 1);
  }
  const segments = target.split('/');
  return segments[segments.length - 1] ?? target;
}

function clamp(text: string): string {
  return text.length <= SUMMARY_MAX_LENGTH
    ? text
    : `${text.slice(0, SUMMARY_MAX_LENGTH - 1).trimEnd()}${ELLIPSIS}`;
}
