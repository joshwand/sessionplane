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

import type { DiffHunk } from '@vsagent/protocol';

import { vscodeApi } from './bridge.js';
import { testCountsText, testRunFailed, type TestOutcome } from './test-output.js';

/** U+2212, the sign the sidebar's diff stat uses; a hyphen reads as a bullet. */
const MINUS_SIGN = '−';

/** Decimal places on a test runner's reported wall time. */
const DURATION_DECIMALS = 2;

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
  filePath: string;
  hunks: DiffHunk[];
  /** toolUseId of the edit, which the diff viewer uses to find the backup. */
  toolUseId: string;
  timestamp?: string | undefined;
}

export function DiffCard(props: DiffCardProps): JSX.Element {
  const totals = diffTotals(props.hunks);
  return (
    <div className="result-card diff-card">
      <div className="file-link-row">
        <a
          href="#"
          onClick={(e) => {
            e.preventDefault();
            vscodeApi().postMessage({ type: 'openFile', path: props.filePath });
          }}
        >
          {props.filePath}
        </a>
        <a
          href="#"
          className="open-diff"
          onClick={(e) => {
            e.preventDefault();
            const message: {
              type: 'openDiff';
              path: string;
              toolUseId: string;
              timestamp?: string;
            } = { type: 'openDiff', path: props.filePath, toolUseId: props.toolUseId };
            if (props.timestamp !== undefined) message.timestamp = props.timestamp;
            vscodeApi().postMessage(message);
          }}
        >
          open diff
        </a>
      </div>
      <details className="diff-fold">
        <summary>
          <span className="diff-stat">
            <span className="diff-added">+{totals.added}</span>{' '}
            <span className="diff-removed">
              {MINUS_SIGN}
              {totals.removed}
            </span>
          </span>
          <span className="diff-hunk-count">{hunkCountText(props.hunks)}</span>
        </summary>
        <DiffView hunks={props.hunks} />
      </details>
    </div>
  );
}

export interface TestResultCardProps {
  outcome: TestOutcome;
  /** The whole tool output, revealed by the "Show N lines" fold. */
  output: string;
}

/** "Show 240 lines". */
export function showLinesText(lineCount: number): string {
  return `Show ${lineCount} ${lineCount === 1 ? 'line' : 'lines'}`;
}

export function TestResultCard(props: TestResultCardProps): JSX.Element {
  const { outcome } = props;
  const failed = testRunFailed(outcome);
  return (
    <div className={`result-card test-card ${failed ? 'test-failed' : 'test-passed'}`}>
      <div className="test-card-header">
        <span className="test-framework">{outcome.framework}</span>
        <span className="test-counts">{testCountsText(outcome.counts)}</span>
        {outcome.durationSeconds !== undefined && (
          <span className="test-duration">{outcome.durationSeconds.toFixed(DURATION_DECIMALS)}s</span>
        )}
        {outcome.exitCode !== undefined && (
          <span className="test-exit-code">exit {outcome.exitCode}</span>
        )}
      </div>
      {outcome.failures.length > 0 && (
        <ul className="test-failures">
          {outcome.failures.map((failure) => (
            <li key={failure}>{failure}</li>
          ))}
        </ul>
      )}
      <details className="test-output-fold">
        <summary>{showLinesText(outcome.lineCount)}</summary>
        <pre className="stdout">{props.output}</pre>
      </details>
    </div>
  );
}
