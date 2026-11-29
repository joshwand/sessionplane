// Per-item renderers. Everything collapsible is a <details>, styled natively,
// keyboard-accessible for free.

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import {
  formatChainSummary,
  formatDuration,
  type ChainSummary,
  type ChatAttachment,
  type ChatItem,
  type ToolResultView,
} from '@sessionplane/protocol';

import { formatBytes } from './attachments.js';
import { useIsCodex } from './provider.js';
import { Markdown } from './markdown.js';
import { vscodeApi } from './bridge.js';
import {
  delegationStats,
  findTask,
  formatTokenCount,
  findTranscript,
  transcriptRef,
  useDelegation,
  type DelegationStats,
} from './delegation.js';
import { chainStatus, openTodoIds, summarizeItems, type ToolItem } from './folds.js';
import { PlanCard } from './PlanCard.js';
import { firstLine, isFileEdit, toolArgument, toolFiles, toolLabel, truncateMiddle, SUMMARY_ARG_MAX } from './toolText.js';
import { EditCards } from './EditCards.js';
import { RunningGlyph } from './RunningGlyph.js';
import {
  DiffCard,
  TestResultCard,
  diffStatText,
  diffTotals,
  testBadgeText,
  type OutputSegment,
} from './ResultCards.js';
import { parseExitCode, parseTestOutput, testRunFailed } from './test-output.js';

export { DiffView } from './ResultCards.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FORK_TOOLTIP =
  'Fork from here — everything up to and including this message is kept in the new session';

/**
 * The transcript uuid a fork can branch at, for the turn-boundary items only.
 * Tool cards are keyed by toolUseId and a fork mid-turn would strand a
 * tool_use without its result, so they get no fork affordance.
 */
export function forkUuidFor(item: ChatItem): string | undefined {
  if (item.kind !== 'user' && item.kind !== 'assistant-text') return undefined;
  // Assistant items carry one id per content block: <uuid>:<blockIndex>.
  const uuid = item.id.split(':')[0] ?? '';
  return UUID_PATTERN.test(uuid) ? uuid : undefined;
}

function ForkFromHere({
  item,
  nested,
}: {
  item: ChatItem;
  nested?: boolean | undefined;
}): JSX.Element | null {
  // One in-flight fork at a time: the button disarms on click and stays that
  // way until the host replies (success replaces the view; failure banners).
  const [disabled, setDisabled] = useState(false);
  // Items nested under a subagent card come from sidecar transcripts; their
  // uuids are not in the main transcript, so there is nothing to fork at.
  const codex = useIsCodex();
  if (nested === true || codex) return null;
  const uuid = forkUuidFor(item);
  if (uuid === undefined) return null;
  return (
    <button
      type="button"
      className="fork-from"
      title={FORK_TOOLTIP}
      disabled={disabled}
      onClick={() => {
        setDisabled(true);
        vscodeApi().postMessage({ type: 'forkFrom', atUuid: uuid });
      }}
    >
      fork from here
    </button>
  );
}

/**
 * Which checklist cards are current, by item id. Undefined when no provider is
 * above — a card rendered outside a conversation has nothing that could have
 * superseded it, so it renders open.
 *
 * This rides a context rather than a prop because a checklist can appear at any
 * depth, including inside a subagent card, and every level in between would
 * otherwise have to forward a value it has no use for.
 */
const OpenTodosContext = createContext<ReadonlySet<string> | undefined>(undefined);

export function OpenTodosProvider({
  value,
  children,
}: {
  value: ReadonlySet<string>;
  children: ReactNode;
}): JSX.Element {
  return <OpenTodosContext.Provider value={value}>{children}</OpenTodosContext.Provider>;
}

function TodoView({ item }: { item: Extract<ChatItem, { kind: 'todo' }> }): JSX.Element | null {
  const openTodos = useContext(OpenTodosContext);
  const open = openTodos === undefined || openTodos.has(item.id);
  return <PlanCard entries={item.entries} open={open} />;
}

export function ChatItemView({
  item,
  nested,
}: {
  item: ChatItem;
  /** True for items rendered inside a subagent card. */
  nested?: boolean;
}): JSX.Element | null {
  switch (item.kind) {
    case 'user':
      return (
        <div className="item user">
          <div className="bubble user-bubble">
            {item.text.length > 0 && <Markdown text={item.text} />}
            <ChatAttachments attachments={item.attachments} />
          </div>
          <ForkFromHere item={item} nested={nested} />
        </div>
      );
    case 'assistant-text':
      return (
        <div className="item assistant">
          <Markdown text={item.text} />
          <ForkFromHere item={item} nested={nested} />
        </div>
      );
    case 'thinking':
      return (
        <details className="item thinking">
          <summary>
            <span className="glyph">✳</span> {firstLine(item.text)}
          </summary>
          <div className="thinking-body">{item.text}</div>
        </details>
      );
    case 'todo':
      return <TodoView item={item} />;
    case 'tool':
      return isFileEdit(item) ? <EditCards item={item} /> : <ToolView item={item} />;
    case 'subagent':
      return <SubagentView item={item} />;
    case 'compaction':
      return (
        <details className="item compaction">
          <summary>— context compacted —</summary>
          <div className="thinking-body">{item.summary}</div>
        </details>
      );
    case 'system':
      if (item.subtype === 'contextCompaction') {
        return <div className="item compaction">— context compacted —</div>;
      }
      // A truncated sidecar read says so in-band, as the first item of the
      // transcript. Folded away under a "transcript-truncated" summary it
      // would be a footnote; what it says is that the conversation above this
      // point is missing, which a reader has to see without opening anything.
      if (item.subtype === SIDECAR_TRUNCATION_SUBTYPE) {
        return (
          <div className="item transcript-truncated">
            <span className="glyph">⚠</span> {item.text}
          </div>
        );
      }
      return (
        <details className="item system">
          <summary>{item.subtype ?? 'system'}</summary>
          <pre>{item.text}</pre>
        </details>
      );
    case 'permission-request':
      return (
        <div className="item permission">
          <span className="glyph">⚠</span> Permission requested: <code>{item.toolName}</code>
        </div>
      );
    default:
      return null;
  }
}

/** What a row says about a file whose bytes the reducer withheld. */
export function elisionText(attachment: ChatAttachment): string {
  switch (attachment.elided) {
    case 'too-large':
      return 'too large to show inline';
    case 'over-budget':
      return 'not shown inline: this batch of items already carried its limit of images';
    case 'no-inline-view':
      return 'attached, no preview in the panel';
    default:
      return '';
  }
}

/** The caption under an attachment: what it is and how big it was. */
export function attachmentCaption(attachment: ChatAttachment): string {
  const parts = [attachment.mediaType, formatBytes(attachment.byteSize)];
  const elision = elisionText(attachment);
  if (elision.length > 0) parts.push(elision);
  return parts.join(' · ');
}

/**
 * Images a user attached to their turn, drawn under the prose.
 *
 * A thumbnail expands on click rather than opening at full size, for the same
 * reason the composer's chips do: an unbounded screenshot takes the whole
 * panel. Both states are height-bounded in CSS so the virtualizer measures a
 * stable row before the data: URI has finished decoding.
 */
function ChatAttachments({
  attachments,
}: {
  attachments: ChatAttachment[] | undefined;
}): JSX.Element | null {
  const [expanded, setExpanded] = useState<number | undefined>();
  if (attachments === undefined || attachments.length === 0) return null;
  return (
    <ul className="chat-attachments" aria-label="Attachments">
      {attachments.map((attachment, index) => {
        const caption = attachmentCaption(attachment);
        const isExpanded = expanded === index;
        return (
          <li key={`${attachment.mediaType}:${index}`} className="chat-attachment">
            {attachment.data === undefined ? (
              <span className="chat-attachment-elided">
                <span className="glyph">▤</span> {caption}
              </span>
            ) : (
              <>
                <button
                  type="button"
                  className={`chat-attachment-button${isExpanded ? ' expanded' : ''}`}
                  aria-expanded={isExpanded}
                  title={isExpanded ? 'Shrink image' : 'Enlarge image'}
                  onClick={() => setExpanded(isExpanded ? undefined : index)}
                >
                  <img
                    className="chat-attachment-image"
                    src={`data:${attachment.mediaType};base64,${attachment.data}`}
                    alt={`Attached image, ${caption}`}
                  />
                </button>
                <span className="chat-attachment-caption">{caption}</span>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

type RowStatus = 'pending' | 'ok' | 'error';

const STATUS_LABEL: Record<RowStatus, string> = {
  pending: 'Running',
  ok: 'Succeeded',
  error: 'Failed',
};

/**
 * The status mark on a tool-call or subagent row: a turning mark while the
 * call is pending, a muted check once it succeeded, a red cross if it failed.
 * The shape differs per state and the label says it in words, so the state does
 * not depend on colour.
 */
function StatusMark({ status }: { status: RowStatus }): JSX.Element {
  return (
    <span className={`glyph status-${status}`} role="img" aria-label={STATUS_LABEL[status]}>
      {status === 'pending' ? (
        <RunningGlyph className="status-spinner" />
      ) : status === 'ok' ? (
        '✓'
      ) : (
        '✕'
      )}
    </span>
  );
}

/**
 * Everything the tool printed, in the order the reducer recorded it. The error
 * path carries its output in `text` (opening with the CLI's "Exit code N"
 * line) while a successful run splits it across stdout and stderr, and a test
 * runner writes its summary to either stream, so all three are read.
 */
export function toolOutputSegments(result: ToolResultView | undefined): OutputSegment[] {
  if (result === undefined) return [];
  const segments: OutputSegment[] = [];
  if (result.stdout !== undefined && result.stdout.length > 0) {
    segments.push({ stream: 'stdout', text: result.stdout });
  }
  if (result.stderr !== undefined && result.stderr.length > 0) {
    segments.push({ stream: 'stderr', text: result.stderr });
  }
  // The error path's `text` is whatever the CLI captured, not a second stream.
  if (result.text !== undefined && result.text.length > 0) {
    segments.push({ stream: 'stdout', text: result.text });
  }
  return segments;
}

/** The same output as one string, which is what the parser reads. */
export function toolOutputText(result: ToolResultView | undefined): string {
  return toolOutputSegments(result)
    .map((segment) => segment.text)
    .join('\n');
}

function ToolView({ item }: { item: Extract<ChatItem, { kind: 'tool' }> }): JSX.Element {
  const arg = toolArgument(item);
  const summaryPatch = toolFiles(item).flatMap(file => file.structuredPatch ?? []);
  const filePath = item.file?.filePath;
  const patch = item.file?.structuredPatch;
  const hasDiff = patch !== undefined && patch.length > 0;
  // Only Bash output is offered to the test parser: the other tools have their
  // own shapes and nothing to gain from being read as a test run.
  const output = item.name === 'Bash' ? toolOutputText(item.result) : '';
  // Scanning the output is cheap but not free, and a virtualized row re-renders
  // on every scroll tick it stays mounted for.
  const exitCodeText = item.result?.text;
  const testOutcome = useMemo(
    () => (output.length > 0 ? parseTestOutput(output, parseExitCode(exitCodeText)) : undefined),
    [output, exitCodeText],
  );
  const testFailed = testOutcome !== undefined && testRunFailed(testOutcome);
  return (
    <details className={`item tool tool-${item.status}`}>
      <summary>
        <StatusMark status={item.status} />
        <span className="tool-name">{toolLabel(item)}</span>
        {/* The row shows a bounded middle-elided argument, so a pathological
            50 KB command cannot become a 50 KB row. Past that bound the full
            text is only reachable on hover, which is the one place a row
            longer than the cap can still be read in full. */}
        {arg.length > 0 && (
          <span className="tool-arg" title={arg}>
            {truncateMiddle(arg, SUMMARY_ARG_MAX)}
          </span>
        )}
        {summaryPatch.length > 0 && <span className="summary-badge diff-stat">{diffStatText(diffTotals(summaryPatch))}</span>}
        {testOutcome !== undefined && (
          // The badge exists so the fold's verdict is legible closed, so it
          // carries the pass/fail colour and, on a failure, the glyph — colour
          // alone would say nothing to a reader who cannot separate the two.
          <span
            className={`summary-badge test-badge ${testFailed ? 'test-failed' : 'test-passed'}`}
          >
            {testFailed && <span className="test-badge-glyph">✕</span>}
            {testBadgeText(testOutcome)}
          </span>
        )}
      </summary>
      <div className="tool-body">
        {renderInput(item)}
        {item.files?.map((file, index) => <DiffCard key={index} filePath={file.filePath} diffText={file.diffText}
          hunks={file.structuredPatch ?? []} toolUseId={item.id} timestamp={item.timestamp} />)}
        {hasDiff && (
          <DiffCard
            filePath={filePath}
            hunks={patch}
            toolUseId={item.id}
            timestamp={item.timestamp}
          />
        )}
        {filePath !== undefined && !hasDiff && (
          <div className="file-link-row">
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                vscodeApi().postMessage({ type: 'openFile', path: filePath });
              }}
            >
              {filePath}
            </a>
          </div>
        )}
        {testOutcome !== undefined ? (
          <TestResultCard outcome={testOutcome} segments={toolOutputSegments(item.result)} />
        ) : (
          <>
            {item.result?.stdout !== undefined && (
              <pre className="stdout">{item.result.stdout}</pre>
            )}
            {item.result?.stderr !== undefined && (
              <pre className="stderr">{item.result.stderr}</pre>
            )}
            {item.result?.text !== undefined && <pre className="stdout">{item.result.text}</pre>}
          </>
        )}
        {item.result?.persistedOutputPath !== undefined && (
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault();
              vscodeApi().postMessage({ type: 'openFile', path: item.result!.persistedOutputPath! });
            }}
          >
            open full output
          </a>
        )}
      </div>
    </details>
  );
}

function renderInput(item: Extract<ChatItem, { kind: 'tool' }>): JSX.Element | null {
  if (item.name === 'fileChange' && (item.files?.length ?? 0) > 0) return null;
  if (item.name === 'Bash') {
    const command = (item.input as { command?: string } | null)?.command;
    if (typeof command === 'string') return <pre className="command">$ {command}</pre>;
  }
  if (item.name === 'Edit' || item.name === 'Write' || item.name === 'Read') {
    return null; // the file link + diff say it all
  }
  const json = safeStringify(item.input);
  if (json === '{}' || json.length === 0) return null;
  return <pre className="tool-input">{json}</pre>;
}

/** Explains where a stat strip's numbers came from, on every stat in it. */
const LIVE_STATS_TITLE = 'Reported by the running task, and still growing.';
const COLD_STATS_TITLE = 'Counted from the subagent transcript.';
/**
 * The token chip says what it counts. It is the same arithmetic a running task
 * reports — the context of the newest response plus everything the subagent
 * generated — so the figure means the same thing before and after the run
 * settles, but that is worth stating rather than leaving to be inferred.
 */
const COLD_TOKENS_TITLE =
  'Context of this subagent\u2019s newest response plus everything it generated, counted from its transcript \u2014 the same figure a running task reports.';

/**
 * There is deliberately no "blocks the reply" tag here.
 *
 * Most Agent calls on this CLI launch asynchronously: the tool_result is an
 * acknowledgement naming the new agent and the parent's reply carries on
 * without it, taking a median of ~5s (p90 ~12s) to arrive. A few calls return
 * the subagent's whole report instead, and those the parent really does wait
 * for. Both classes look identical to this view while they are pending — the
 * reducer keeps the call's status, not the result text that would tell them
 * apart — and the session's `running` flag says nothing about which pending
 * call the current turn is on, so a call left pending by an interrupt would
 * claim to block a turn started minutes later. Saying nothing is better than
 * asserting something this view cannot know.
 */

/**
 * How long a Cancel waits for the task to actually settle before it re-arms.
 * `stopTask` returns on acceptance, not on settlement, and nothing else is
 * posted on the success path, so without this the button would sit disabled
 * forever whenever the substrate takes the request and the task never ends.
 */
const STOP_SETTLE_TIMEOUT_MS = 15_000;
const STOP_UNSETTLED_NOTE =
  'The stop was accepted, but this task has not ended yet. You can ask again.';

/**
 * How many records of a subagent's body are rendered. The sidecar behind a
 * long-running subagent can run to megabytes, and this body is a plain list
 * inside one virtualized row, so the whole of it would be built and measured
 * at once. The newest records are the ones kept: the panel follows live
 * output, and it is the same end of the conversation the daemon keeps when it
 * bounds the read.
 */
const SUBAGENT_BODY_MAX_ITEMS = 200;

/**
 * Marks the system item a truncated sidecar read leads with. The daemon cannot
 * add a field to the RPC result, so the fact travels in-band as the first item
 * of the transcript; this is the subtype it carries.
 *
 * Mirrors `SIDECAR_TRUNCATION_SUBTYPE` in the transcript package, which cannot
 * be imported here — its module graph reaches node:fs, and this bundle runs in
 * a webview. `folds.test.tsx` pins the two together.
 */
export const SIDECAR_TRUNCATION_SUBTYPE = 'transcript-truncated';

type SystemItem = Extract<ChatItem, { kind: 'system' }>;

/** The daemon's "you are seeing the end of a longer transcript" marker, if it leads the list. */
function truncationNotice(items: readonly ChatItem[]): SystemItem | undefined {
  const first = items[0];
  if (first?.kind !== 'system') return undefined;
  return first.subtype === SIDECAR_TRUNCATION_SUBTYPE ? first : undefined;
}

/** The badge that says a lane is a subagent's rather than the session's own. */
const SUB_BADGE = 'SUB';

const OPEN_TRANSCRIPT_TITLE =
  'Read this subagent’s own transcript. Read-only: its records carry the ' +
  'parent session’s id, so there is no session behind it to resume.';
const FOLLOW_TITLE = 'Keep this panel scrolled to the newest line as the subagent works.';
const CANCEL_TITLE = 'Stop this subagent. The rest of the turn keeps running.';

/** How often a running subagent's chip re-reads the clock. */
const SUBAGENT_ELAPSED_TICK_MS = 1000;

/**
 * How long after its newest record a lane with no task row is still presumed
 * to be working.
 *
 * A subagent item's status is the spawning Agent call's status, so a call that
 * never received its tool_result — a parent killed mid-call — reads as pending
 * for the rest of the transcript's life. Nothing else vouches for such a lane:
 * the task row that would normally settle it is exactly what is missing. Left
 * ungated it would be presumed live forever, and a transcript opened a week
 * later would show its chip counting up through the days since.
 *
 * The bound only has to tell work happening now from work that finished in
 * some earlier week, so it is set far above any step a subagent might still be
 * inside — a long build or test run leaves the records silent for many minutes
 * and that lane is exactly the one B16 wants ticking — and far below the age
 * of a transcript being read back as history. Nothing turns on the precise
 * value; there is an hour of dead zone on either side of it.
 */
const SUBAGENT_PRESUMED_LIVE_MS = 60 * 60_000;

/**
 * Whether a lane with no task row behind it should still be read as working.
 *
 * The last record in hand is the start plus the span the records prove; a lane
 * whose newest record is recent is one whose sidecar is still being written.
 * A lane that never said when it began cannot be aged at all, so it is left to
 * its record span rather than presumed live.
 */
export function presumedLive(summary: ChainSummary, now: number): boolean {
  const began = Date.parse(summary.startedAt ?? '');
  if (!Number.isFinite(began)) return false;
  return now - (began + (summary.elapsedMs ?? 0)) <= SUBAGENT_PRESUMED_LIVE_MS;
}

/**
 * How long a still-working subagent has been at it, measured against the
 * clock rather than against its own records.
 *
 * A chain summary's elapsed is the span between the first and last record
 * loaded, which is exactly right for a finished conversation and wrong for a
 * live one: it advances only when the sidecar grows, so a subagent halfway
 * through a five-minute tool call reads as having stopped five minutes ago.
 * Returns undefined when the chain never said when it began, which leaves the
 * summary's own figure to stand.
 */
export function liveElapsedMs(startedAt: string | undefined, now: number): number | undefined {
  if (startedAt === undefined) return undefined;
  const began = Date.parse(startedAt);
  if (!Number.isFinite(began)) return undefined;
  return Math.max(now - began, 0);
}

/**
 * A chip that reads the clock while its subagent works, and settles onto the
 * record span when the subagent stops.
 *
 * The ticker is mounted only while the lane is live, so a transcript of
 * finished subagents runs no timers at all.
 */
function useChipElapsed(live: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return undefined;
    // A lane that only just went live would otherwise measure itself against
    // the clock as of the last render until the first tick landed.
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), SUBAGENT_ELAPSED_TICK_MS);
    return () => clearInterval(timer);
  }, [live]);
  return now;
}

/** The stat strip of the expanded subagent panel (D9). */
function StatStrip({ stats }: { stats: DelegationStats }): JSX.Element | null {
  const title = stats.source === 'live' ? LIVE_STATS_TITLE : COLD_STATS_TITLE;
  const cells: JSX.Element[] = [];
  if (stats.steps !== undefined) {
    cells.push(
      <span className="stat" key="steps" title={title}>
        {stats.steps} {stats.steps === 1 ? 'step' : 'steps'}
      </span>,
    );
  }
  if (stats.tokens !== undefined) {
    cells.push(
      <span
        className="stat"
        key="tokens"
        title={stats.source === 'live' ? LIVE_STATS_TITLE : COLD_TOKENS_TITLE}
      >
        {stats.tokens.toLocaleString()} tokens
      </span>,
    );
  }
  if (stats.filesTouched !== undefined) {
    cells.push(
      <span className="stat" key="files" title={COLD_STATS_TITLE}>
        {stats.filesTouched} {stats.filesTouched === 1 ? 'file' : 'files'} read/edited
      </span>,
    );
  }
  if (stats.elapsedMs !== undefined) {
    cells.push(
      <span className="stat" key="elapsed" title={title}>
        {formatDuration(stats.elapsedMs)}
      </span>,
    );
  }
  if (cells.length === 0) return null;
  return <div className="stat-strip">{cells}</div>;
}

/**
 * A subagent, collapsed to the one line D7 asks for and expanded to the panel
 * D9 asks for. The lead is the subagent's own description; the numbers beside
 * it are worded by the protocol's formatter, so this row and the daemon say
 * them the same way.
 */
function SubagentView({ item }: { item: Extract<ChatItem, { kind: 'subagent' }> }): JSX.Element {
  const codex = useIsCodex();
  const delegation = useDelegation();
  /** Which stop attempt is outstanding, and which one gave up waiting; 0 is none. */
  const [stopAttempt, setStopAttempt] = useState(0);
  const [stalledAttempt, setStalledAttempt] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(false);

  const task = findTask(item, delegation.tasks);
  const fetched = findTranscript(item, delegation.transcripts);
  const fetchedReady = fetched?.status === 'ready' ? fetched : undefined;
  // A lane that carries its own chain is reading the same sidecar the fetch
  // would, and the daemon's watcher reloads it as that file grows. The fetch
  // is one snapshot of it, so preferring the snapshot pinned the lane to the
  // moment the transcript was opened and no later record ever appeared —
  // which is what made opening the transcript of a running subagent the one
  // action that stopped it from updating. Here the item wins; the fetch is
  // left to serve the standalone reader and a lane with nothing loaded.
  const ownChain = item.items.length > 0;
  const fromFetch = ownChain ? undefined : fetchedReady;
  const stats = delegationStats(item, task, fromFetch?.summary);
  const summary = fromFetch?.summary ?? item.summary ?? summarizeItems(item.items);
  const lead = item.description.length > 0 ? item.description : item.agentType;
  // Codex child threads can be observed through the shared feed without a
  // parent runner task row. Its item lifecycle is therefore the authority for
  // Codex; Claude retains the task-row rule for sidecar-backed lanes.
  const running = codex ? item.status === 'pending' : task?.state === 'running';
  // Two ways a lane is still working. A task row saying so is the reliable
  // one, and since B17 (chip liveness) an observed session's growing sidecar
  // gets such a row too. Failing that, the Agent call's own tool_result has
  // not come back — but that alone would also describe a call abandoned when
  // its parent died months ago, so an unvouched-for lane has to have been
  // written to recently as well. Read at render rather than off the ticker
  // below, which would make the two circular.
  const live =
    summary.startedAt !== undefined &&
    (running || (task === undefined && item.status === 'pending' && presumedLive(summary, Date.now())));
  const now = useChipElapsed(live);
  const ticking = live ? liveElapsedMs(summary.startedAt, now) : undefined;
  // The clock reading replaces the record span only in the chip's wording; the
  // summary itself stays what the records proved, so nothing downstream of it
  // inherits a number that changes on a timer.
  const metrics = formatChainSummary(
    ticking === undefined ? summary : { ...summary, elapsedMs: ticking },
  );
  const stopError = task === undefined ? undefined : delegation.taskErrors?.[task.taskId];
  const children = fromFetch?.items ?? item.items;
  const openTodos = useMemo(() => openTodoIds(children), [children]);
  // Two different truncations can apply to one panel, and they are different
  // facts: the daemon's says the payload itself is missing the beginning of
  // the conversation, this view's says the payload holds more records than it
  // is drawing. The daemon's notice is lifted out of the list so the cap can
  // never drop it.
  const notice = truncationNotice(children);
  const body = notice === undefined ? children : children.slice(1);
  const shown =
    body.length > SUBAGENT_BODY_MAX_ITEMS
      ? body.slice(body.length - SUBAGENT_BODY_MAX_ITEMS)
      : body;
  // Either identifier opens the sidecar: the daemon resolves a toolUseId
  // through the Agent call's result text when no sidecar metadata named an
  // agentId, which is about a third of them.
  const ref = transcriptRef(item);
  // A lane already drawing its own chain has nothing to fetch: the sidecar is
  // what it is drawing, and it is fresher than a fetch would be. Offering the
  // button there would be offering a control that changes nothing.
  const addressable =
    !codex && !ownChain && (ref.agentId !== undefined || ref.toolUseId !== undefined);

  // Running says the subagent is working; it does not say anyone here can
  // stop it. A row derived from a sidecar is running because the file is
  // still growing, and no runner in this daemon holds a handle the stop RPC
  // could reach — so the panel watches it and offers nothing to cancel.
  const stoppable = !codex && running && task !== undefined && task.origin !== 'transcript';

  const stopPending = stopAttempt > 0 && stopError === undefined;
  const stopStalled = stopPending && stalledAttempt === stopAttempt;

  // A stop the daemon accepted is not a stop that happened: the RPC settles on
  // acceptance and nothing is posted on the success path, so the only thing
  // that would clear this button is the task ending. Give up waiting after a
  // while and hand the control back rather than disabling it forever.
  useEffect(() => {
    if (!stopPending || !stoppable) return undefined;
    const timer = setTimeout(() => setStalledAttempt(stopAttempt), STOP_SETTLE_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [stopAttempt, stopPending, stoppable]);

  // Following means the panel tracks its own newest line as the subagent
  // works; it is a per-panel choice, so it lives here rather than in the
  // shared scroll state of the transcript.
  useEffect(() => {
    if (!following) return;
    const el = scrollRef.current;
    if (el !== null) el.scrollTop = el.scrollHeight;
  }, [following, children.length]);

  // A background Agent call gets its tool_result straight away ("launched
  // successfully"), which marks the item ok while the subagent is still
  // working. A running task row overrides that; a failure is never masked.
  const status: RowStatus = item.status !== 'error' && running ? 'pending' : item.status;

  return (
    <details className={`item subagent subagent-${status}`}>
      <summary>
        <StatusMark status={status} />
        <span className="subagent-badge">{SUB_BADGE}</span>
        {/* The lane's own collapsed row sits outside the panel's scroller and
            still ellipsizes, so its full description lives on the title. */}
        <span className="tool-name" title={lead}>
          {truncateMiddle(lead, SUMMARY_ARG_MAX)}
        </span>
        {metrics.length > 0 && <span className="chain-metrics">{metrics}</span>}
        {/* What the subagent cost, on the collapsed row rather than only in
            the panel below it (B46). Delegated work is where a session's
            tokens actually go, and a reader deciding which lane to open should
            not have to open every one of them to find out. */}
        {stats.tokens !== undefined && (
          <span
            className="chain-tokens"
            title={stats.source === 'live' ? LIVE_STATS_TITLE : COLD_TOKENS_TITLE}
          >
            {formatTokenCount(stats.tokens)}
          </span>
        )}
        <span className="agent-type">{item.agentType}</span>
        {codex && <span className="subagent-state">{item.status === 'pending' ? 'running' : item.status === 'ok' ? 'completed' : 'interrupted'}</span>}
        {item.model !== undefined && <span className="model-tag">{item.model}</span>}
      </summary>
      <div className="subagent-panel">
        <StatStrip stats={stats} />
        <div className="delegation-controls">
          {codex && item.agentId !== undefined && <button type="button" className="delegation-control open-agent" onClick={() =>
            vscodeApi().postMessage({ type: 'openSession', sessionId: item.agentId! })}>Open agent conversation</button>}
          {running && (
            <button
              type="button"
              className={`delegation-control follow${following ? ' following' : ''}`}
              title={FOLLOW_TITLE}
              onClick={() => setFollowing((on) => !on)}
            >
              {following ? 'Following output' : 'Follow output'}
            </button>
          )}
          {stoppable && task !== undefined && (
            <button
              type="button"
              className="delegation-control cancel"
              title={CANCEL_TITLE}
              disabled={stopPending && !stopStalled}
              onClick={() => {
                setStopAttempt((n) => n + 1);
                delegation.stopTask(task.taskId);
              }}
            >
              {stopPending && !stopStalled ? 'Cancelling…' : 'Cancel'}
            </button>
          )}
          {addressable && fetched === undefined && (
            <button
              type="button"
              className="delegation-control open-transcript"
              title={OPEN_TRANSCRIPT_TITLE}
              onClick={() => delegation.requestTranscript(ref)}
            >
              Open transcript
            </button>
          )}
          {fetched?.status === 'loading' && (
            <span className="delegation-note">Reading transcript…</span>
          )}
        </div>
        {stopStalled && <div className="delegation-note stop-stalled">{STOP_UNSETTLED_NOTE}</div>}
        {stopError !== undefined && <div className="delegation-error">{stopError}</div>}
        {fetched?.status === 'error' && (
          <div className="delegation-error">{fetched.message}</div>
        )}
        {/* The panel scopes its own checklist state. A subagent's chain can
            come from a sidecar fetched on demand, which never joins the parent
            conversation's item list, so a set derived up there would not name
            these cards at all and every one of them would draw as superseded. */}
        <OpenTodosProvider value={openTodos}>
          <div className="subagent-body subagent-scroll" ref={scrollRef}>
            {notice !== undefined && <ChatItemView item={notice} nested />}
            {shown.length < body.length && (
              <div className="delegation-note body-truncated">
                Showing the last {shown.length} of {body.length} records in this transcript.
              </div>
            )}
            {shown.map((child) => (
              <ChatItemView key={child.id} item={child} nested />
            ))}
          </div>
        </OpenTodosProvider>
      </div>
    </details>
  );
}

/**
 * A run of consecutive tool calls, folded into one row (D7). The lead is the
 * first call in the run, which is what the reader saw the turn start doing;
 * the numbers behind it cover the whole run.
 *
 * A run that is still going, or that contains a failure, opens by default:
 * folding live work out of sight hides the thing the reader is waiting on,
 * and folding a failure hides the thing they need.
 *
 * That is a default, not a standing assertion. Driving `open` straight off the
 * status would close the fold the moment its last tool returned — snapping the
 * just-arrived output shut under the reader — and would re-open a fold the
 * reader had collapsed as soon as a later call failed. So the status only ever
 * opens the fold, never closes it, and a toggle by the reader wins outright.
 */
export function ToolChainView({ items }: { items: ToolItem[] }): JSX.Element {
  const summary = useMemo(() => summarizeItems(items), [items]);
  const status = chainStatus(items);
  const [readerOpen, setReaderOpen] = useState<boolean | undefined>(undefined);
  const openedByStatus = useRef(false);
  if (status !== 'ok') openedByStatus.current = true;
  const open = readerOpen ?? openedByStatus.current;
  const first = items[0];
  const lead =
    first === undefined
      ? ''
      : (() => {
          const arg = toolArgument(first);
          return arg.length > 0 ? `${toolLabel(first)} ${arg}` : toolLabel(first);
        })();
  return (
    <details
      className={`item tool-chain tool-chain-${status}`}
      open={open}
      onToggle={(event) => setReaderOpen(event.currentTarget.open)}
    >
      <summary>
        <StatusMark status={status} />
        <span className="tool-name" title={lead}>
          {truncateMiddle(lead, SUMMARY_ARG_MAX)}
        </span>
        <span className="chain-metrics">{formatChainSummary(summary)}</span>
      </summary>
      <div className="tool-chain-body">
        {items.map((child) => (
          <ChatItemView key={child.id} item={child} />
        ))}
      </div>
    </details>
  );
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? '';
  } catch {
    return String(value);
  }
}
