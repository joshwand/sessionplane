// The blocking bar: which prompt is expanded when several are pending, how the
// waiting ones are summarised, and that answering one promotes the next.

import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Session } from '@sessionplane/protocol';

import { App } from '../src/App.js';
import type { HostMessage } from '../src/bridge.js';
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

/** The one card the bar is currently showing; the others stay mounted, hidden. */
function activeCard(container: HTMLElement): Element | null {
  return container.querySelector('.blocking-bar-card[data-active="true"]');
}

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
    expect(activeCard(container)?.textContent).toContain('ls -la');
    const waiting = container.querySelectorAll('.blocking-waiting-row');
    expect([...waiting].map((w) => w.textContent)).toEqual([
      'Library: Which library should we use?',
      'Plan approval',
    ]);
  });

  it('brings a waiting prompt forward when it is clicked', () => {
    const { container } = render(<BlockingBar requests={[bashPrompt, planPrompt]} />);
    fireEvent.click(container.querySelector('.blocking-waiting-row')!);
    expect(activeCard(container)?.textContent).toContain('Agent proposes a plan');
    expect(container.querySelector('.blocking-waiting-row')?.textContent).toBe('Run Bash');
  });

  it('shows exactly one card and hides the rest', () => {
    const { container } = render(<BlockingBar requests={[bashPrompt, planPrompt]} />);
    const cards = [...container.querySelectorAll('.blocking-bar-card')];
    expect(cards.length).toBe(2);
    expect(cards.filter((c) => !c.hasAttribute('hidden')).length).toBe(1);
  });

  it('keeps a half-typed answer while the user peeks at another prompt', () => {
    // The inactive cards stay mounted precisely so this state survives; the
    // flat layout this bar replaced never unmounted anything.
    const { container } = render(<BlockingBar requests={[askPrompt, planPrompt]} />);
    const other = () => container.querySelector('.ask-other-input') as HTMLInputElement;
    fireEvent.change(other(), { target: { value: 'neither, use Temporal' } });
    expect(other().value).toBe('neither, use Temporal');

    fireEvent.click(container.querySelector('.blocking-waiting-row')!);
    expect(activeCard(container)?.textContent).toContain('Agent proposes a plan');
    fireEvent.click(container.querySelector('.blocking-waiting-row')!);
    expect(other().value).toBe('neither, use Temporal');
  });

  it('forgets a stale choice once the bar has emptied', () => {
    // The component stays mounted through empty periods, so a choice left over
    // from a previous prompt could otherwise beat the oldest-first rule.
    const { container, rerender } = render(<BlockingBar requests={[bashPrompt, planPrompt]} />);
    fireEvent.click(container.querySelector('.blocking-waiting-row')!);
    expect(activeCard(container)?.textContent).toContain('Agent proposes a plan');
    rerender(<BlockingBar requests={[]} />);
    rerender(<BlockingBar requests={[bashPrompt, planPrompt]} />);
    expect(activeCard(container)?.textContent).toContain('ls -la');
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
    fireEvent.click(activeCard(container)!.querySelector('.permission-actions .allow')!);
    expect(posted).toEqual([{ type: 'respondPermission', requestId: 'r1', behavior: 'allow' }]);
  });
});

describe('blocking bar: prompts arriving through App', () => {
  beforeAll(() => {
    (globalThis as Record<string, unknown>)['ResizeObserver'] ??= class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get: () => 600,
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get: () => 800,
    });
  });

  const session: Session = {
    sessionId: 's1',
    project: { rootPath: '/Users/test/alpha', name: 'alpha' },
    title: 'Prompt test',
    status: 'needs-input',
    liveness: 'attached',
    lastActivityAt: '2026-08-01T00:00:00.000Z',
    transcriptPath: '/tmp/s1.jsonl',
  };

  function dispatch(message: HostMessage): void {
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { data: message }));
    });
  }

  function permission(request: PermissionRequestState): HostMessage {
    return {
      type: 'permission',
      requestId: request.requestId,
      toolName: request.toolName,
      input: request.input,
    };
  }

  it('keeps a re-delivered prompt in its place instead of moving it to the end', () => {
    // Reordering used to be cosmetic, when every card was on screen and
    // independently answerable. Now it decides which card owns Allow, so a
    // re-delivery could swap the card under a cursor already on its way there.
    const { container } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [] });
    dispatch(permission(bashPrompt));
    dispatch(permission(planPrompt));
    expect(activeCard(container)?.textContent).toContain('ls -la');

    dispatch(permission(bashPrompt));
    expect(activeCard(container)?.textContent).toContain('ls -la');
    expect(container.querySelectorAll('.blocking-bar-card').length).toBe(2);
    expect(container.querySelector('.blocking-waiting-row')?.textContent).toBe('Plan approval');
  });

  it('promotes the next prompt when the expanded one is answered', () => {
    const { container } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [] });
    dispatch(permission(bashPrompt));
    dispatch(permission(planPrompt));
    dispatch({ type: 'permissionResolved', requestId: bashPrompt.requestId });
    expect(activeCard(container)?.textContent).toContain('Agent proposes a plan');
    expect(container.querySelector('.blocking-waiting')).toBeNull();
  });
});
