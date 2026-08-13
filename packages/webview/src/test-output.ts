// Recognizes test-runner summaries in Bash tool output so the transcript can
// show a result card instead of a wall of stdout.
//
// The bar for recognition is deliberately high. A card that says "12 passed"
// when the run actually failed is worse than no card at all, so every
// recognizer demands the full shape of a runner's summary line — counts, their
// labels, and the punctuation around them — and anything short of that falls
// through to the plain output the transcript already renders. Three runners are
// recognized: vitest, jest, and pytest.
//
// One command often runs several suites — `pnpm -r test`, `pytest a; pytest b`,
// or a fix-and-rerun one-liner — and prints a summary for each. Every summary in
// the window is read and the counts are summed, and the outcome carries how many
// runs were summed so a combined figure is never passed off as one suite's
// total. Reading only the last summary would let a failing run be reported as a
// pass, which is the one thing this module must never do.

/** Counts read off a summary line. Absent means no run reported it. */
export interface TestCounts {
  passed?: number;
  failed?: number;
  skipped?: number;
  errors?: number;
  /** Test count the runners themselves declared, where they declare one. */
  total?: number;
}

export type TestFramework = 'vitest' | 'jest' | 'pytest';

export interface TestOutcome {
  /** Every runner that reported a summary, in the order they reported. */
  frameworks: TestFramework[];
  /** Counts summed over every run in the output. */
  counts: TestCounts;
  /** How many summaries were summed; above one means several suites ran. */
  runs: number;
  /** The summary lines the counts were read from, verbatim (escapes stripped). */
  summaryLines: string[];
  /** Wall time, summed over the runs that reported one. */
  durationSeconds?: number;
  /** Shell exit code, when the result carried one. */
  exitCode?: number;
  /** A few lines naming what failed; empty when nothing failed or none were found. */
  failures: string[];
  /** Lines in the whole output, for the "Show N lines" expansion. */
  lineCount: number;
}

/** Most failure lines shown before the reader has to expand the full output. */
const MAX_FAILURE_LINES = 6;

/**
 * Lines scanned back from the end looking for summaries. Runners print theirs
 * last; scanning the whole of a large output would let a line from a log the
 * command merely printed stand in for a run that never happened.
 */
const SUMMARY_SEARCH_LINES = 40;

/** Exit status of a command that succeeded. */
const EXIT_CODE_OK = 0;

/** Words a runner may attach a count to, mapped onto the fields we keep. */
const COUNT_WORDS: Record<string, keyof TestCounts | 'ignored'> = {
  passed: 'passed',
  failed: 'failed',
  skipped: 'skipped',
  error: 'errors',
  errors: 'errors',
  total: 'total',
  todo: 'ignored',
  pending: 'ignored',
  xfailed: 'ignored',
  xpassed: 'ignored',
  deselected: 'ignored',
  warning: 'ignored',
  warnings: 'ignored',
  rerun: 'ignored',
  reruns: 'ignored',
};

/** The escape byte that opens every terminal control sequence. */
const ESCAPE_CHAR_CODE = 27;
const ESCAPE = String.fromCharCode(ESCAPE_CHAR_CODE);
/** BEL, one of the two terminators an OSC sequence can close with. */
const BEL = String.fromCharCode(7);

/**
 * Terminal control sequences, which runners emit around every count and between
 * progress repaints. Three families show up in real output: CSI — colour, and
 * the cursor-hide a spinner opens with, whose private-parameter and intermediate
 * bytes are why the ranges are this wide; OSC — terminal titles, closed by BEL
 * or by a string terminator; and the two-character sequences that reset a
 * character set.
 */
const CSI_PATTERN = new RegExp(`${ESCAPE}\\[[0-9;?<=>]*[ -/]*[@-~]`, 'g');
const OSC_PATTERN = new RegExp(`${ESCAPE}\\][\\s\\S]*?(?:${BEL}|${ESCAPE}\\\\)`, 'g');
const SHORT_ESCAPE_PATTERN = new RegExp(`${ESCAPE}(?:[()#][0-9A-Za-z]|[=>78MZc])`, 'g');

/** Leading line the CLI writes on a non-zero exit, e.g. "Exit code 1". */
const EXIT_CODE_PATTERN = /^Exit code (\d+)$/;

/** vitest: "Tests  2 failed | 8 passed (10)". */
const VITEST_PATTERN = /^Tests\s+(.+?)\s+\((\d+)\)$/;
/** jest: "Tests:       8 passed, 8 total". */
const JEST_PATTERN = /^Tests:\s+(.+)$/;
/** pytest: "======= 9 failed, 2 passed in 1.51s =======". */
const PYTEST_PATTERN = /^={3,}\s*(.+?)\s+in\s+([\d.]+)s(?:\s*\([^)]*\))?\s*={3,}$/;
/**
 * pytest in quiet mode, which drops the "=" rules: "1 failed, 2 passed in
 * 0.87s". Undecorated, so the whole line has to account for itself — every
 * term a count of a word pytest uses, and nothing trailing the duration.
 */
const PYTEST_SHORT_PATTERN = /^(\d+\s+[a-z]+(?:,\s*\d+\s+[a-z]+)*)\s+in\s+([\d.]+)s(?:\s*\([^)]*\))?$/;

/** Lines naming a failure, per runner. */
const FAILURE_PATTERNS: Record<TestFramework, RegExp> = {
  pytest: /^(FAILED|ERROR)\s+\S/,
  vitest: /^(FAIL\s+\S|[×✕]\s+\S)/,
  jest: /^([●✕]\s+\S|FAIL\s+\S)/,
};

/** Term separators: vitest writes "a | b", jest and pytest write "a, b". */
const PIPE_SEPARATOR = /\|/;
const COMMA_SEPARATOR = /,/;

/** Removes terminal control sequences, leaving the text a reader would see. */
export function stripAnsi(text: string): string {
  return text
    .replace(OSC_PATTERN, '')
    .replace(CSI_PATTERN, '')
    .replace(SHORT_ESCAPE_PATTERN, '');
}

/**
 * A carriage return without a newline rewrites the line in place, so a progress
 * line that finishes by printing a summary keeps only what survived the last
 * rewrite. A single trailing CR is a CRLF line ending, not a rewrite.
 */
function collapseCarriageReturns(line: string): string {
  const withoutLineEnding = line.endsWith('\r') ? line.slice(0, -1) : line;
  const lastRewrite = withoutLineEnding.lastIndexOf('\r');
  return lastRewrite < 0 ? withoutLineEnding : withoutLineEnding.slice(lastRewrite + 1);
}

/** Output as a reader would see it: escapes gone, overwritten text discarded. */
export function readableLines(text: string): string[] {
  return stripAnsi(text).split('\n').map(collapseCarriageReturns);
}

/**
 * The shell exit code the CLI recorded, when the tool result opens with one.
 * Successful Bash results carry no exit code at all, which is why absent is
 * read as "not reported" rather than as zero.
 */
export function parseExitCode(text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  const firstLine = readableLines(text)[0] ?? '';
  const match = EXIT_CODE_PATTERN.exec(firstLine.trim());
  if (match === null) return undefined;
  const code = Number(match[1]);
  return Number.isFinite(code) ? code : undefined;
}

/**
 * Reads a separated list of "<n> <word>" terms. Returns undefined if any term
 * is not of that shape, which is what keeps prose from being mistaken for a
 * summary.
 */
function parseTerms(terms: string, separator: RegExp): TestCounts | undefined {
  const counts: TestCounts = {};
  const parts = terms
    .split(separator)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (parts.length === 0) return undefined;
  for (const part of parts) {
    const match = /^(\d+)\s+([a-z]+)$/.exec(part);
    if (match === null) return undefined;
    const field = COUNT_WORDS[match[2] ?? ''];
    if (field === undefined) return undefined;
    if (field === 'ignored') continue;
    counts[field] = Number(match[1]);
  }
  return counts;
}

function hasOutcomeCount(counts: TestCounts): boolean {
  return counts.passed !== undefined || counts.failed !== undefined || counts.errors !== undefined;
}

interface SummaryMatch {
  framework: TestFramework;
  counts: TestCounts;
  summaryLine: string;
  durationSeconds?: number;
}

function matchSummaryLine(line: string): SummaryMatch | undefined {
  const trimmed = line.trim();

  const vitest = VITEST_PATTERN.exec(trimmed);
  if (vitest !== null) {
    const counts = parseTerms(vitest[1] ?? '', PIPE_SEPARATOR);
    if (counts !== undefined && hasOutcomeCount(counts)) {
      return {
        framework: 'vitest',
        counts: { ...counts, total: Number(vitest[2]) },
        summaryLine: trimmed,
      };
    }
  }

  const jest = JEST_PATTERN.exec(trimmed);
  if (jest !== null) {
    const counts = parseTerms(jest[1] ?? '', COMMA_SEPARATOR);
    // jest always prints a total; requiring it keeps "Tests: see below" out.
    if (counts !== undefined && counts.total !== undefined && hasOutcomeCount(counts)) {
      return { framework: 'jest', counts, summaryLine: trimmed };
    }
  }

  const pytest = PYTEST_PATTERN.exec(trimmed) ?? PYTEST_SHORT_PATTERN.exec(trimmed);
  if (pytest !== null) {
    const counts = parseTerms(pytest[1] ?? '', COMMA_SEPARATOR);
    if (counts !== undefined && hasOutcomeCount(counts)) {
      const duration = Number(pytest[2]);
      const match: SummaryMatch = { framework: 'pytest', counts, summaryLine: trimmed };
      if (Number.isFinite(duration)) match.durationSeconds = duration;
      return match;
    }
  }

  return undefined;
}

function collectFailures(lines: string[], frameworks: TestFramework[]): string[] {
  const patterns = frameworks.map((framework) => FAILURE_PATTERNS[framework]);
  const found: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!patterns.some((pattern) => pattern.test(trimmed))) continue;
    if (!found.includes(trimmed)) found.push(trimmed);
    if (found.length >= MAX_FAILURE_LINES) break;
  }
  return found;
}

/** Adds one run's counts into the running total, field by field. */
function addCounts(total: TestCounts, addend: TestCounts): void {
  for (const field of ['passed', 'failed', 'skipped', 'errors', 'total'] as const) {
    const value = addend[field];
    if (value === undefined) continue;
    total[field] = (total[field] ?? 0) + value;
  }
}

/**
 * Recognizes test runs in tool output, or returns undefined when the output
 * does not confidently look like one. Undefined is the expected answer for most
 * Bash results and callers render them as plain output.
 */
export function parseTestOutput(text: string, exitCode?: number): TestOutcome | undefined {
  if (text.length === 0) return undefined;
  const lines = readableLines(text);
  const searchFrom = Math.max(0, lines.length - SUMMARY_SEARCH_LINES);
  const matches: SummaryMatch[] = [];
  for (let i = searchFrom; i < lines.length; i += 1) {
    const match = matchSummaryLine(lines[i] ?? '');
    if (match !== undefined) matches.push(match);
  }
  if (matches.length === 0) return undefined;

  const counts: TestCounts = {};
  const frameworks: TestFramework[] = [];
  let durationSeconds: number | undefined;
  for (const match of matches) {
    addCounts(counts, match.counts);
    if (!frameworks.includes(match.framework)) frameworks.push(match.framework);
    if (match.durationSeconds !== undefined) {
      durationSeconds = (durationSeconds ?? 0) + match.durationSeconds;
    }
  }

  const anyFailed = (counts.failed ?? 0) + (counts.errors ?? 0) > 0;
  const outcome: TestOutcome = {
    frameworks,
    counts,
    runs: matches.length,
    summaryLines: matches.map((match) => match.summaryLine),
    failures: anyFailed ? collectFailures(lines, frameworks) : [],
    lineCount: lines.length,
  };
  if (durationSeconds !== undefined) outcome.durationSeconds = durationSeconds;
  if (exitCode !== undefined) outcome.exitCode = exitCode;
  return outcome;
}

/**
 * True when anything about the run says it did not succeed. A non-zero exit
 * code counts even when every summary read as a pass: the shell is reporting a
 * failure the summaries did not account for — a crash after the last suite, a
 * lint step in the same command — and the card must not read as green while
 * the command it describes failed.
 */
export function testRunFailed(outcome: TestOutcome): boolean {
  if ((outcome.counts.failed ?? 0) + (outcome.counts.errors ?? 0) > 0) return true;
  return outcome.exitCode !== undefined && outcome.exitCode !== EXIT_CODE_OK;
}

/**
 * True when the run passed but the command still exited non-zero, which is the
 * one state the counts cannot explain and the card has to say out loud.
 */
export function failedDespitePassingCounts(outcome: TestOutcome): boolean {
  return testRunFailed(outcome) && (outcome.counts.failed ?? 0) + (outcome.counts.errors ?? 0) === 0;
}

/**
 * "2 failed · 128 passed" — only the counts the runners reported, failures
 * first, because the failure is what the reader needs off the collapsed row.
 */
export function testCountsText(counts: TestCounts): string {
  const parts: string[] = [];
  if (counts.failed !== undefined) parts.push(`${counts.failed} failed`);
  if (counts.errors !== undefined) {
    parts.push(`${counts.errors} ${counts.errors === 1 ? 'error' : 'errors'}`);
  }
  if (counts.passed !== undefined) parts.push(`${counts.passed} passed`);
  if (counts.skipped !== undefined) parts.push(`${counts.skipped} skipped`);
  return parts.join(' · ');
}

/** "vitest" or "pytest + vitest" when one command ran more than one runner. */
export function frameworksText(frameworks: TestFramework[]): string {
  return frameworks.join(' + ');
}

/** "3 runs", shown only when the counts are a sum across several summaries. */
export function runsText(runs: number): string {
  return `${runs} runs`;
}
