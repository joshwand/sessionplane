// The blocking bar: which prompt is expanded when several are pending, how the
// waiting ones are summarised, and that answering one promotes the next.

import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  BlockingBar,
  activeRequest,
  blockingHeaderText,
  promptSummary,
} from '../src/BlockingBar.js';
import type { PermissionRequestState } from '../src/permissions.js';

afterEach(cleanup);

const posted: unknown[] = [];

beforeEach(() => {
  posted.length = 0;
  (globalThis as { acquireVsCodeApi?: unknown }).acquireVsCodeApi = () => ({
    postMessage: (m: unknown) => posted.push(m),
  });
});

const bashPrompt: PermissionRequestState = {
  requestId: 'r1',
  toolName: 'Bash',
  input: { command: 'ls -la' },
};

const askPrompt: PermissionRequestState = {
  requestId: 'r2',
  toolName: 'AskUserQuestion',
  input: {
    questions: [
      {
        question: 'Which library should we use?',
        header: 'Library',
        options: [{ label: 'luxon' }, { label: 'date-fns' }],
        multiSelect: false,
      },
    ],
  },
};

const planPrompt: PermissionRequestState = {
  requestId: 'r3',
  toolName: 'ExitPlanMode',
  input: { plan: '# Plan\n\nDo the thing.' },
};

describe('blocking bar: header and summaries', () => {
  it('counts only when more than one prompt is pending', () => {
    expect(blockingHeaderText(1)).toBe('Waiting on you');
    expect(blockingHeaderText(3)).toBe('Waiting on you · 3');
  });

  it('summarises a question with its header chip and text', () => {
    expect(promptSummary(askPrompt)).toBe('Library: Which library should we use?');
  });

  it('summarises a plan approval and a plain tool call', () => {
    expect(promptSummary(planPrompt)).toBe('Plan approval');
    expect(promptSummary(bashPrompt)).toBe('Run Bash');
  });

  it('elides a long question', () => {
    const long = 'x'.repeat(200);
    const summary = promptSummary({
      requestId: 'r9',
      toolName: 'AskUserQuestion',
      input: { questions: [{ question: long, header: '', options: [{ label: 'a' }] }] },
    });
    expect(summary.length).toBe(80);
    expect(summary.endsWith('…')).toBe(true);
  });

  it('falls back to the tool name when the question payload is malformed', () => {
    expect(promptSummary({ requestId: 'r8', toolName: 'AskUserQuestion', input: {} })).toBe(
      'Run AskUserQuestion',
    );
  });
});

describe('blocking bar: stacking', () => {
  it('renders nothing when no prompt is pending', () => {
    const { container } = render(<BlockingBar requests={[]} />);
    expect(container.querySelector('.blocking-bar')).toBeNull();
  });

  it('expands the oldest prompt and lists the rest as waiting rows', () => {
    const { container } = render(<BlockingBar requests={[bashPrompt, askPrompt, planPrompt]} />);
    expect(container.querySelector('.blocking-bar-header')?.textContent).toBe('Waiting on you · 3');
    expect(container.querySelector('.blocking-bar-body')?.textContent).toContain('ls -la');
    const waiting = container.querySelectorAll('.blocking-waiting-row');
    expect([...waiting].map((w) => w.textContent)).toEqual([
      'Library: Which library should we use?',
      'Plan approval',
    ]);
  });

  it('brings a waiting prompt forward when it is clicked', () => {
    const { container } = render(<BlockingBar requests={[bashPrompt, planPrompt]} />);
    fireEvent.click(container.querySelector('.blocking-waiting-row')!);
    expect(container.querySelector('.blocking-bar-body')?.textContent).toContain(
      'Agent proposes a plan',
    );
    expect(container.querySelector('.blocking-waiting-row')?.textContent).toBe('Run Bash');
  });

  it('promotes the next prompt once the chosen one is answered', () => {
    // activeRequest is what App's re-render lands on after a resolved prompt
    // leaves the list: the chosen id is gone, so the oldest takes over.
    expect(activeRequest([bashPrompt, planPrompt], 'r3')?.requestId).toBe('r3');
    expect(activeRequest([bashPrompt], 'r3')?.requestId).toBe('r1');
    expect(activeRequest([], 'r3')).toBeUndefined();
  });

  it('answering the expanded prompt still posts through the card', () => {
    const { container } = render(<BlockingBar requests={[bashPrompt, planPrompt]} />);
    fireEvent.click(container.querySelector('.permission-actions .allow')!);
    expect(posted).toEqual([{ type: 'respondPermission', requestId: 'r1', behavior: 'allow' }]);
  });
});
