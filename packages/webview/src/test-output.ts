// Recognizes test-runner summaries in Bash tool output so the transcript can
// show a result card instead of a wall of stdout.
//
// The bar for recognition is deliberately high. A card that says "12 passed"
// when the run actually failed is worse than no card at all, so every
// recognizer demands the full shape of a runner's summary line — counts, their
// labels, and the punctuation around them — and anything short of that falls
// through to the plain output the transcript already renders. Three runners are
// recognized: vitest, jest, and pytest.

/** Counts read off a summary line. Absent means the runner did not report it. */
export interface TestCounts {
  passed?: number;
  failed?: number;
  skipped?: number;
  errors?: number;
  /** Test count the runner itself declared, where it declares one. */
  total?: number;
}

export type TestFramework = 'vitest' | 'jest' | 'pytest';

export interface TestOutcome {
  framework: TestFramework;
  counts: TestCounts;
  /** The summary line the counts were read from, verbatim (ANSI stripped). */
  summaryLine: string;
  /** Wall time the runner reported, in seconds, where it reports one. */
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
 * Lines scanned backwards from the end looking for a summary. Runners print it
 * last; scanning the whole of a large output would let an unrelated line
 * earlier in the log stand in for a summary the run never printed.
 */
const SUMMARY_SEARCH_LINES = 40;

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

/** CSI escape sequences, which runners emit around every count. */
const ANSI_PATTERN = /\u001B\[[0-9;]*[A-Za-z]/g;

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
const PYTEST_FAILURE_PATTERN = /^(FAILED|ERROR)\s+\S/;
const VITEST_FAILURE_PATTERN = /^(FAIL\s+\S|[×✕]\s+\S)/;
const JEST_FAILURE_PATTERN = /^([●✕]\s+\S|FAIL\s+\S)/;

/** Term separators: vitest writes "a | b", jest and pytest write "a, b". */
const PIPE_SEPARATOR = /\|/;
const COMMA_SEPARATOR = /,/;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, '');
}

/**
 * The shell exit code the CLI recorded, when the tool result opens with one.
 * Successful Bash results carry no exit code at all, which is why absent is
 * read as "not reported" rather than as zero.
 */
export function parseExitCode(text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  const firstLine = stripAnsi(text).split('\n', 1)[0] ?? '';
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

function failurePatternFor(framework: TestFramework): RegExp {
  switch (framework) {
    case 'pytest':
      return PYTEST_FAILURE_PATTERN;
    case 'vitest':
      return VITEST_FAILURE_PATTERN;
    case 'jest':
      return JEST_FAILURE_PATTERN;
  }
}

function collectFailures(lines: string[], framework: TestFramework): string[] {
  const pattern = failurePatternFor(framework);
  const found: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (pattern.test(trimmed)) {
      if (!found.includes(trimmed)) found.push(trimmed);
      if (found.length >= MAX_FAILURE_LINES) break;
    }
  }
  return found;
}

/**
 * Recognizes a test run in tool output, or returns undefined when the output
 * does not confidently look like one. Undefined is the expected answer for most
 * Bash results and callers render them as plain output.
 */
export function parseTestOutput(text: string, exitCode?: number): TestOutcome | undefined {
  if (text.length === 0) return undefined;
  const lines = stripAnsi(text).split('\n');
  const searchFrom = Math.max(0, lines.length - SUMMARY_SEARCH_LINES);
  let summary: SummaryMatch | undefined;
  for (let i = lines.length - 1; i >= searchFrom; i -= 1) {
    summary = matchSummaryLine(lines[i] ?? '');
    if (summary !== undefined) break;
  }
  if (summary === undefined) return undefined;

  const failed = (summary.counts.failed ?? 0) + (summary.counts.errors ?? 0);
  const outcome: TestOutcome = {
    framework: summary.framework,
    counts: summary.counts,
    summaryLine: summary.summaryLine,
    failures: failed > 0 ? collectFailures(lines, summary.framework) : [],
    lineCount: lines.length,
  };
  if (summary.durationSeconds !== undefined) outcome.durationSeconds = summary.durationSeconds;
  if (exitCode !== undefined) outcome.exitCode = exitCode;
  return outcome;
}

/** True when the run reported any failure or error. */
export function testRunFailed(outcome: TestOutcome): boolean {
  return (outcome.counts.failed ?? 0) + (outcome.counts.errors ?? 0) > 0;
}

/** "8 passed · 2 failed · 1 skipped" — only the counts the runner reported. */
export function testCountsText(counts: TestCounts): string {
  const parts: string[] = [];
  if (counts.passed !== undefined) parts.push(`${counts.passed} passed`);
  if (counts.failed !== undefined) parts.push(`${counts.failed} failed`);
  if (counts.errors !== undefined) {
    parts.push(`${counts.errors} ${counts.errors === 1 ? 'error' : 'errors'}`);
  }
  if (counts.skipped !== undefined) parts.push(`${counts.skipped} skipped`);
  return parts.join(' · ');
}
