import { useIsCodex, useSessionRoot } from './provider.js';
// Inline result cards: the compact presentations of what a tool produced,
// shown where the tool ran.
//
// Two kinds so far. A diff card summarises an edit as +N −M with the hunks
// folded away and a link into the real diff viewer, which does the actual
// diffing against the file-history backups. A test card summarises a Bash
// result the test-output parser recognized, and falls back to nothing at all
// when it does not — the caller renders plain output in that case.
//
// There is deliberately no Keep control. By the time an edit reaches the
// transcript it is already on disk, so Keep could only mean dismissing a
// pending-review state, and no such state exists anywhere in the daemon,
// protocol, or webview. A button that only hid its own card would claim to
// resolve something it does not; reverting an edit — the counterpart that
// would make Keep mean something — needs a write path we do not have.

import type { DiffHunk } from '@sessionplane/protocol';

import { vscodeApi } from './bridge.js';
import {
  failedDespitePassingCounts,
  frameworksText,
  runsText,
  testCountsText,
  testRunFailed,
  type TestOutcome,
} from './test-output.js';

/** U+2212, the sign the sidebar's diff stat uses; a hyphen reads as a bullet. */
const MINUS_SIGN = '−';

/** Decimal places on a test runner's reported wall time. */
const DURATION_DECIMALS = 2;

/** Below this many runs the counts are one suite's and need no run count. */
const SINGLE_RUN = 1;

/** Hover text for the run count, saying plainly that the counts are a sum. */
const RUNS_TITLE =
  'This command printed more than one test summary. The counts are the total ' +
  'across them, not one suite’s.';

/** Hover text for a non-zero exit that the counts do not account for. */
const UNEXPLAINED_EXIT_TITLE =
  'No test reported a failure, but the command still exited non-zero — ' +
  'something outside the tests failed.';

export function DiffView({ hunks }: { hunks: DiffHunk[] }): JSX.Element {
  return (
    <div className="diff">
      {hunks.map((hunk, i) => (
        <div key={i} className="hunk">
          <div className="hunk-header">
            @@ -{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@
          </div>
          {hunk.lines.map((line, j) => (
            <div
              key={j}
              className={
                line.startsWith('+') ? 'line add' : line.startsWith('-') ? 'line del' : 'line ctx'
              }
            >
              {line}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export interface DiffTotals {
  added: number;
  removed: number;
}

/** Added and removed line counts across a file's hunks. */
export function diffTotals(hunks: DiffHunk[]): DiffTotals {
  let added = 0;
  let removed = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.startsWith('+')) added += 1;
      else if (line.startsWith('-')) removed += 1;
    }
  }
  return { added, removed };
}

/** "+12 −3". */
export function diffStatText(totals: DiffTotals): string {
  return `+${totals.added} ${MINUS_SIGN}${totals.removed}`;
}

/** "3 hunks", for the fold that hides them. */
export function hunkCountText(hunks: DiffHunk[]): string {
  return `${hunks.length} ${hunks.length === 1 ? 'hunk' : 'hunks'}`;
}

export interface DiffCardProps {
  changeKind?: 'add' | 'delete' | 'update' | undefined;
  previousPath?: string | undefined;
  status?: 'pending' | 'ok' | 'error' | undefined;
  diagnostic?: string | undefined;
  diffText?: string | undefined;
  /**
   * Absent for a patch the transcript recorded without one, which the reducer
   * explicitly allows. The hunks are still the payload and still render; only
   * the file link and the diff viewer, both of which need a path, drop out.
   */
  filePath?: string | undefined;
  hunks: DiffHunk[];
  /** toolUseId of the edit, which the diff viewer uses to find the backup. */
  toolUseId: string;
  timestamp?: string | undefined;
}

export function DiffCard(props: DiffCardProps): JSX.Element {
  const codex = useIsCodex();
  const root = useSessionRoot();
  const totals = diffTotals(props.hunks);
  const filePath = props.filePath;
  const relative = (path: string): string => {
    const prefix = root?.replace(/[\\/]+$/, '');
    return prefix && (path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}\\`)) ? path.slice(prefix.length + 1) : path;
  };
  const pathLabel = filePath === undefined ? 'Patch with no file path recorded' : relative(filePath);
  const failed = props.status === 'error';
  const pending = props.status === 'pending';
  const canOpen = filePath !== undefined && props.changeKind !== 'delete';
  const canDiff = canOpen && !codex && !failed && !pending && props.changeKind !== 'add' && props.previousPath === undefined;
  return (
    <details className={`result-card diff-card diff-fold edit-${props.status ?? 'ok'} edit-${props.changeKind ?? 'update'}`}>
      <summary className="edit-header">
        <span className="edit-chevron" aria-hidden="true">{failed ? '×' : '›'}</span>
        <span className={`edit-path${filePath === undefined ? ' pathless' : ''}`} title={props.previousPath ? `${props.previousPath} → ${filePath}` : filePath}>
          {props.previousPath !== undefined ? `${relative(props.previousPath)} → ${pathLabel}` : pathLabel}
        </span>
        {failed ? <span className="edit-failure">{props.diagnostic?.split('\n')[0] || 'Edit failed'}</span> : <>
          {pending && <span className="edit-kind">pending</span>}
          {props.changeKind === 'add' && <span className="edit-kind">new</span>}
          {props.changeKind === 'delete' && <span className="edit-kind">deleted</span>}
          {props.hunks.length > 0 && <span className="diff-stat">
            {(props.changeKind !== 'delete' || totals.added > 0) && <span className="diff-added">+{totals.added}</span>}{' '}
            {(props.changeKind !== 'add' || totals.removed > 0) && <span className="diff-removed">{MINUS_SIGN}{totals.removed}</span>}
          </span>}
          {props.hunks.length > 1 && <span className="diff-hunk-count">{hunkCountText(props.hunks)}</span>}
        </>}
        {failed ? <span className="edit-details">Details</span> : canOpen && <a href="#" className={canDiff ? 'open-diff' : 'open-file'} onClick={event => {
          event.preventDefault(); event.stopPropagation();
          if (canDiff) vscodeApi().postMessage({ type: 'openDiff', path: filePath!, toolUseId: props.toolUseId,
            ...(props.timestamp === undefined ? {} : { timestamp: props.timestamp }) });
          else vscodeApi().postMessage({ type: 'openFile', path: filePath! });
        }}>{canDiff ? 'open diff' : 'open file'}</a>}
      </summary>
      <div className="edit-body">
        {props.diagnostic && <pre className={failed ? 'edit-error-detail' : 'edit-diagnostic'}>{props.diagnostic}</pre>}
        {failed && !props.diagnostic && <p>Edit failed; no diagnostic was recorded.</p>}
        {props.hunks.length > 0 ? <DiffView hunks={props.hunks} /> : props.diffText ? <pre className="diff">{props.diffText}</pre>
          : !failed && <p>{pending ? 'Waiting for the edit result…' : 'No patch content was recorded.'}</p>}
      </div>
    </details>
  );
}

/** One stream of a tool's output, kept apart so stderr keeps its styling. */
export interface OutputSegment {
  stream: 'stdout' | 'stderr';
  text: string;
}

export interface TestResultCardProps {
  outcome: TestOutcome;
  /** The tool's output by stream, revealed by the "Show N lines" fold. */
  segments: OutputSegment[];
}

/**
 * What the collapsed tool row says about the run. Normally the counts; when the
 * only sign of trouble is the exit code, that is carried too, because the
 * counts on their own would read as an unqualified pass.
 */
export function testBadgeText(outcome: TestOutcome): string {
  const counts = testCountsText(outcome.counts);
  return failedDespitePassingCounts(outcome) ? `${counts} · exit ${outcome.exitCode}` : counts;
}

/** "Show 240 lines". */
export function showLinesText(lineCount: number): string {
  return `Show ${lineCount} ${lineCount === 1 ? 'line' : 'lines'}`;
}

export function TestResultCard(props: TestResultCardProps): JSX.Element {
  const { outcome } = props;
  const failed = testRunFailed(outcome);
  const unexplainedExit = failedDespitePassingCounts(outcome);
  return (
    <div className={`result-card test-card ${failed ? 'test-failed' : 'test-passed'}`}>
      <div className="test-card-header">
        <span className="test-framework">{frameworksText(outcome.frameworks)}</span>
        <span className="test-counts">{testCountsText(outcome.counts)}</span>
        {outcome.runs > SINGLE_RUN && (
          <span className="test-runs" title={RUNS_TITLE}>
            {runsText(outcome.runs)}
          </span>
        )}
        {outcome.durationSeconds !== undefined && (
          <span className="test-duration">{outcome.durationSeconds.toFixed(DURATION_DECIMALS)}s</span>
        )}
        {outcome.exitCode !== undefined && (
          <span
            className={unexplainedExit ? 'test-exit-code test-exit-failed' : 'test-exit-code'}
            title={unexplainedExit ? UNEXPLAINED_EXIT_TITLE : undefined}
          >
            exit {outcome.exitCode}
          </span>
        )}
      </div>
      {unexplainedExit && (
        <div className="test-exit-note">
          No test reported a failure, but the command exited {outcome.exitCode}.
        </div>
      )}
      {outcome.failures.length > 0 && (
        <ul className="test-failures">
          {outcome.failures.map((failure) => (
            <li key={failure}>{failure}</li>
          ))}
        </ul>
      )}
      <details className="test-output-fold">
        <summary>{showLinesText(outcome.lineCount)}</summary>
        {props.segments.map((segment, i) => (
          <pre key={i} className={segment.stream}>
            {segment.text}
          </pre>
        ))}
      </details>
    </div>
  );
}
