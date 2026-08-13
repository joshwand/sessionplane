import { describe, expect, it } from 'vitest';

import {
  parseExitCode,
  parseTestOutput,
  testCountsText,
  testRunFailed,
} from '../src/test-output.js';

const ESC = '\u001B';

describe('parseTestOutput', () => {
  it('reads a vitest summary with mixed counts', () => {
    const output = [
      ' Test Files  1 failed | 5 passed (6)',
      '      Tests  2 failed | 126 passed (128)',
      '   Start at  10:12:33',
    ].join('\n');
    const outcome = parseTestOutput(output);
    expect(outcome?.framework).toBe('vitest');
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
    expect(outcome?.framework).toBe('jest');
    expect(outcome?.counts).toEqual({ passed: 11, total: 11 });
  });

  it('reads a fenced pytest summary and its duration', () => {
    const output = '========================= 9 failed, 2 passed in 1.51s =========================';
    const outcome = parseTestOutput(output);
    expect(outcome?.framework).toBe('pytest');
    expect(outcome?.counts).toEqual({ failed: 9, passed: 2 });
    expect(outcome?.durationSeconds).toBe(1.51);
  });

  it('reads the undecorated pytest -q summary through its colour codes', () => {
    const output = [
      '-- Docs: https://docs.pytest.org/en/stable/how-to/capture-warnings.html',
      `${ESC}[31m${ESC}[1m1 failed${ESC}[0m, ${ESC}[32m69 passed${ESC}[0m, ${ESC}[33m1 warning${ESC}[0m${ESC}[31m in 13.36s${ESC}[0m`,
    ].join('\n');
    const outcome = parseTestOutput(output);
    expect(outcome?.framework).toBe('pytest');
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
  it('names only the counts the runner reported', () => {
    expect(testCountsText({ passed: 128, failed: 2, skipped: 1 })).toBe(
      '128 passed · 2 failed · 1 skipped',
    );
    expect(testCountsText({ passed: 5 })).toBe('5 passed');
    expect(testCountsText({ errors: 1 })).toBe('1 error');
    expect(testCountsText({ errors: 3 })).toBe('3 errors');
  });
});
