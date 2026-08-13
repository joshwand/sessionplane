import { describe, expect, it } from 'vitest';

import {
  failedDespitePassingCounts,
  frameworksText,
  parseExitCode,
  parseTestOutput,
  stripAnsi,
  testCountsText,
  testRunFailed,
} from '../src/test-output.js';

const ESC = '\u001B';
/** BEL, the terminator an OSC sequence usually closes with. */
const BEL = '\u0007';

describe('parseTestOutput', () => {
  it('reads a vitest summary with mixed counts', () => {
    const output = [
      ' Test Files  1 failed | 5 passed (6)',
      '      Tests  2 failed | 126 passed (128)',
      '   Start at  10:12:33',
    ].join('\n');
    const outcome = parseTestOutput(output);
    expect(outcome?.frameworks).toEqual(['vitest']);
    expect(outcome?.counts).toEqual({ failed: 2, passed: 126, total: 128 });
    expect(testRunFailed(outcome!)).toBe(true);
  });

  it('reads a vitest summary with skipped tests', () => {
    const outcome = parseTestOutput('      Tests  128 passed | 2 skipped (130)');
    expect(outcome?.counts).toEqual({ passed: 128, skipped: 2, total: 130 });
    expect(testRunFailed(outcome!)).toBe(false);
  });

  it('reads a jest summary', () => {
    const output = ['Test Suites: 3 passed, 3 total', 'Tests:       11 passed, 11 total'].join(
      '\n',
    );
    const outcome = parseTestOutput(output);
    expect(outcome?.frameworks).toEqual(['jest']);
    expect(outcome?.counts).toEqual({ passed: 11, total: 11 });
  });

  it('reads a fenced pytest summary and its duration', () => {
    const output = '========================= 9 failed, 2 passed in 1.51s =========================';
    const outcome = parseTestOutput(output);
    expect(outcome?.frameworks).toEqual(['pytest']);
    expect(outcome?.counts).toEqual({ failed: 9, passed: 2 });
    expect(outcome?.durationSeconds).toBe(1.51);
  });

  it('reads the undecorated pytest -q summary through its colour codes', () => {
    const output = [
      '-- Docs: https://docs.pytest.org/en/stable/how-to/capture-warnings.html',
      `${ESC}[31m${ESC}[1m1 failed${ESC}[0m, ${ESC}[32m69 passed${ESC}[0m, ${ESC}[33m1 warning${ESC}[0m${ESC}[31m in 13.36s${ESC}[0m`,
    ].join('\n');
    const outcome = parseTestOutput(output);
    expect(outcome?.frameworks).toEqual(['pytest']);
    expect(outcome?.counts).toEqual({ failed: 1, passed: 69 });
    expect(outcome?.durationSeconds).toBe(13.36);
  });

  it('reads a pytest collection error as an error count', () => {
    const outcome = parseTestOutput(
      '=============================== 1 error in 0.15s ===============================',
    );
    expect(outcome?.counts).toEqual({ errors: 1 });
    expect(testRunFailed(outcome!)).toBe(true);
  });

  it('collects pytest failure lines only when something failed', () => {
    const output = [
      '=========================== short test summary info ============================',
      'FAILED tests/test_asks.py::test_round_trips - IndexError: list index out of range',
      'FAILED tests/test_asks.py::test_claims - AssertionError: assert 409 == 200',
      '========================= 2 failed, 3 passed in 1.51s =========================',
    ].join('\n');
    const outcome = parseTestOutput(output);
    expect(outcome?.failures).toEqual([
      'FAILED tests/test_asks.py::test_round_trips - IndexError: list index out of range',
      'FAILED tests/test_asks.py::test_claims - AssertionError: assert 409 == 200',
    ]);
    expect(parseTestOutput('===== 5 passed in 1.0s =====')?.failures).toEqual([]);
  });

  it('carries the exit code it is given and counts the output lines', () => {
    const output = ['Exit code 1', 'Tests  1 failed (1)'].join('\n');
    const outcome = parseTestOutput(output, parseExitCode(output));
    expect(outcome?.exitCode).toBe(1);
    expect(outcome?.lineCount).toBe(2);
  });
});

describe('parseTestOutput declining', () => {
  it('declines ordinary command output', () => {
    expect(parseTestOutput('total 0\ndrwxr-xr-x  2 dev  admin  64 Aug 12 10:00 .')).toBeUndefined();
  });

  it('declines empty output', () => {
    expect(parseTestOutput('')).toBeUndefined();
  });

  it('declines a GUT (Godot) totals block, whose shape it does not know', () => {
    const output = [
      'Totals',
      '------',
      'Scripts               3',
      'Tests                13',
      'Passing Tests         9',
      'Failing Tests         4',
      'Asserts           38/43',
    ].join('\n');
    expect(parseTestOutput(output)).toBeUndefined();
  });

  it('declines prose that merely mentions tests', () => {
    expect(parseTestOutput('Tests: see the README for how to run them')).toBeUndefined();
    expect(parseTestOutput('Tests  everything passed (probably)')).toBeUndefined();
  });

  it('declines a vitest-shaped line whose terms are not counts', () => {
    expect(parseTestOutput('Tests  some failed | most passed (lots)')).toBeUndefined();
  });

  it('declines a jest-shaped line with no total', () => {
    expect(parseTestOutput('Tests:       11 passed')).toBeUndefined();
  });

  it('declines a pytest-shaped line whose words are not outcomes', () => {
    expect(parseTestOutput('==== 3 files, 2 directories in 1.0s ====')).toBeUndefined();
    expect(parseTestOutput('12 warnings in 0.5s')).toBeUndefined();
  });

  it('declines a summary buried far above the end of the output', () => {
    const output = ['Tests  2 passed (2)', ...Array.from({ length: 60 }, (_, i) => `line ${i}`)].join(
      '\n',
    );
    expect(parseTestOutput(output)).toBeUndefined();
  });
});

describe('parseExitCode', () => {
  it('reads the leading exit-code line the CLI writes on failure', () => {
    expect(parseExitCode('Exit code 127\n(eval):1: command not found: pytest')).toBe(127);
  });

  it('reports nothing when the output does not open with one', () => {
    expect(parseExitCode(undefined)).toBeUndefined();
    expect(parseExitCode('all good')).toBeUndefined();
    expect(parseExitCode('some output\nExit code 1')).toBeUndefined();
  });
});

describe('testCountsText', () => {
  it('leads with the failure count and names only what was reported', () => {
    expect(testCountsText({ passed: 128, failed: 2, skipped: 1 })).toBe(
      '2 failed · 128 passed · 1 skipped',
    );
    expect(testCountsText({ passed: 5 })).toBe('5 passed');
    expect(testCountsText({ errors: 1 })).toBe('1 error');
    expect(testCountsText({ errors: 3 })).toBe('3 errors');
  });
});

describe('several runs in one command', () => {
  it('sums the counts instead of reporting only the last run', () => {
    const output = [
      '========================= 2 failed, 11 passed in 1.89s =========================',
      'rerunning after the fix',
      '============================== 13 passed in 1.42s ==============================',
    ].join('\n');
    const outcome = parseTestOutput(output);
    expect(outcome?.counts).toEqual({ failed: 2, passed: 24 });
    expect(outcome?.runs).toBe(2);
    expect(testRunFailed(outcome!)).toBe(true);
  });

  it('never lets an earlier failure render as a pass', () => {
    // The exact corpus case: a failing run followed by a passing one.
    const output = [
      '=========== 2 failed, 17 passed, 1 warning in 2.60s ============',
      '===================== 19 passed in 2.71s =======================',
    ].join('\n');
    const outcome = parseTestOutput(output);
    expect(outcome?.counts.failed).toBe(2);
    expect(testRunFailed(outcome!)).toBe(true);
  });

  it('sums a workspace run whose packages each report a summary', () => {
    const output = [
      '      Tests  3 passed (3)',
      '      Tests  68 passed (68)',
      '      Tests  171 passed (171)',
    ].join('\n');
    const outcome = parseTestOutput(output);
    expect(outcome?.counts).toEqual({ passed: 242, total: 242 });
    expect(outcome?.runs).toBe(3);
    expect(outcome?.summaryLines.length).toBe(3);
  });

  it('records every runner that reported, and sums their durations', () => {
    const output = [
      '===================== 4 passed in 1.50s =====================',
      '      Tests  6 passed (6)',
    ].join('\n');
    const outcome = parseTestOutput(output);
    expect(outcome?.frameworks).toEqual(['pytest', 'vitest']);
    expect(frameworksText(outcome!.frameworks)).toBe('pytest + vitest');
    expect(outcome?.counts.passed).toBe(10);
    expect(outcome?.durationSeconds).toBe(1.5);
  });

  it('says one run when there is only one summary', () => {
    expect(parseTestOutput('===== 5 passed in 1.0s =====')?.runs).toBe(1);
  });
});

describe('exit code against the counts', () => {
  it('treats a non-zero exit as a failure even when every test passed', () => {
    // The corpus case: "561 passed, 4 warnings" alongside Exit code 1.
    const outcome = parseTestOutput('===== 561 passed, 4 warnings in 30.00s =====', 1);
    expect(testRunFailed(outcome!)).toBe(true);
    expect(failedDespitePassingCounts(outcome!)).toBe(true);
  });

  it('leaves a zero exit alone', () => {
    const outcome = parseTestOutput('===== 5 passed in 1.0s =====', 0);
    expect(testRunFailed(outcome!)).toBe(false);
    expect(failedDespitePassingCounts(outcome!)).toBe(false);
  });

  it('does not call a counted failure unexplained', () => {
    const outcome = parseTestOutput('===== 1 failed, 5 passed in 1.0s =====', 1);
    expect(testRunFailed(outcome!)).toBe(true);
    expect(failedDespitePassingCounts(outcome!)).toBe(false);
  });
});

describe('terminal control sequences', () => {
  it('strips the cursor-hide a spinner opens with', () => {
    const outcome = parseTestOutput(`${ESC}[?25l${ESC}[32m      Tests  8 passed (8)${ESC}[0m`);
    expect(outcome?.counts.passed).toBe(8);
  });

  it('strips an OSC title sequence on either terminator, and a character-set reset', () => {
    // OSC closes with BEL or with a string terminator; both appear in the wild.
    expect(stripAnsi(`${ESC}]0;running tests${BEL}${ESC}(Bdone`)).toBe('done');
    expect(stripAnsi(`${ESC}]2;title${ESC}\\kept`)).toBe('kept');
  });

  it('keeps only what survives a carriage-return rewrite', () => {
    const outcome = parseTestOutput('running 3/8\rrunning 8/8\r      Tests  8 passed (8)');
    expect(outcome?.counts.passed).toBe(8);
  });

  it('does not mistake a CRLF line ending for a rewrite', () => {
    const outcome = parseTestOutput('some output\r\n      Tests  8 passed (8)\r\n');
    expect(outcome?.counts.passed).toBe(8);
  });
});
