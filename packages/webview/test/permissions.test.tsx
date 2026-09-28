import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PermissionCard } from '../src/permissions.js';

afterEach(cleanup);

const posted: unknown[] = [];

beforeEach(() => {
  posted.length = 0;
  (globalThis as { acquireVsCodeApi?: unknown }).acquireVsCodeApi = () => ({
    postMessage: (m: unknown) => posted.push(m),
  });
});

const askInput = {
  questions: [
    {
      question: 'Which library should we use?',
      header: 'Library',
      options: [
        { label: 'luxon', description: 'Immutable, tz-aware' },
        { label: 'date-fns', description: 'Tree-shakeable functions' },
      ],
      multiSelect: false,
    },
    {
      question: 'Which features do you want to enable?',
      header: 'Features',
      options: [
        { label: 'caching', description: 'Cache results' },
        { label: 'retries', description: 'Retry on failure' },
        { label: 'metrics', description: 'Emit metrics' },
      ],
      multiSelect: true,
    },
  ],
};

describe('PermissionCard: AskUserQuestion', () => {
  it('renders headers, questions, options with descriptions, and an Other input per question', () => {
    render(
      <PermissionCard
        request={{ requestId: 'r1', toolName: 'AskUserQuestion', input: askInput }}
      />,
    );
    expect(screen.getByText('Library')).toBeTruthy();
    expect(screen.getByText('Features')).toBeTruthy();
    expect(screen.getByText('Which library should we use?')).toBeTruthy();
    expect(screen.getByText('Immutable, tz-aware')).toBeTruthy();
    expect(screen.getAllByPlaceholderText('Type your own answer')).toHaveLength(2);
    // Single-select renders radios, multi-select renders checkboxes
    // (each question also has one Other control of the same type).
    expect(document.querySelectorAll('input[type="radio"]')).toHaveLength(3);
    expect(document.querySelectorAll('input[type="checkbox"]')).toHaveLength(4);
  });

  it('keeps Submit disabled until every question has an answer', () => {
    render(
      <PermissionCard
        request={{ requestId: 'r1', toolName: 'AskUserQuestion', input: askInput }}
      />,
    );
    const submit = screen.getByRole('button', { name: 'Submit' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/luxon/));
    expect(submit.disabled).toBe(true);
    expect(screen.getByText(/Still needs an answer/).textContent).toContain('Features');
    expect(screen.getByText(/Still needs an answer/).textContent).not.toContain('Library');
    fireEvent.click(screen.getByLabelText(/caching/));
    expect(submit.disabled).toBe(false);
    expect(screen.queryByText(/Still needs an answer/)).toBeNull();
  });

  it('submits allow with answers merged into updatedInput, multi-select comma-separated', () => {
    render(
      <PermissionCard
        request={{ requestId: 'r1', toolName: 'AskUserQuestion', input: askInput }}
      />,
    );
    fireEvent.click(screen.getByLabelText(/luxon/));
    fireEvent.click(screen.getByLabelText(/caching/));
    fireEvent.click(screen.getByLabelText(/metrics/));
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(posted).toEqual([
      {
        type: 'respondPermission',
        requestId: 'r1',
        behavior: 'allow',
        updatedInput: {
          ...askInput,
          answers: {
            'Which library should we use?': 'luxon',
            'Which features do you want to enable?': 'caching, metrics',
          },
        },
      },
    ]);
  });

  it('uses Other free text as the answer for a single-select question', () => {
    render(
      <PermissionCard
        request={{ requestId: 'r1', toolName: 'AskUserQuestion', input: askInput }}
      />,
    );
    const [otherFirst] = screen.getAllByPlaceholderText('Type your own answer');
    fireEvent.change(otherFirst!, { target: { value: 'dayjs' } });
    fireEvent.click(screen.getByLabelText(/retries/));
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const message = posted[0] as { updatedInput: { answers: Record<string, string> } };
    expect(message.updatedInput.answers['Which library should we use?']).toBe('dayjs');
    expect(message.updatedInput.answers['Which features do you want to enable?']).toBe('retries');
  });

  it('appends Other free text to multi-select selections', () => {
    render(
      <PermissionCard
        request={{ requestId: 'r1', toolName: 'AskUserQuestion', input: askInput }}
      />,
    );
    fireEvent.click(screen.getByLabelText(/luxon/));
    fireEvent.click(screen.getByLabelText(/caching/));
    const others = screen.getAllByPlaceholderText('Type your own answer');
    fireEvent.change(others[1]!, { target: { value: 'tracing' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const message = posted[0] as { updatedInput: { answers: Record<string, string> } };
    expect(message.updatedInput.answers['Which features do you want to enable?']).toBe(
      'caching, tracing',
    );
  });

  it('cancel denies with a message', () => {
    render(
      <PermissionCard
        request={{ requestId: 'r1', toolName: 'AskUserQuestion', input: askInput }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(posted).toHaveLength(1);
    const message = posted[0] as { behavior: string; message?: string };
    expect(message.behavior).toBe('deny');
    expect(typeof message.message).toBe('string');
  });

  it('falls back to the generic card when questions are malformed', () => {
    render(
      <PermissionCard
        request={{ requestId: 'r1', toolName: 'AskUserQuestion', input: { questions: 'nope' } }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Allow' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Deny' })).toBeTruthy();
  });
});

describe('PermissionCard: ExitPlanMode', () => {
  const planInput = { plan: '## Steps\n\n1. Do the *thing*' };

  it('renders the plan as markdown with Approve and Reject', () => {
    const { container } = render(
      <PermissionCard
        request={{ requestId: 'p1', toolName: 'ExitPlanMode', input: planInput }}
      />,
    );
    expect(container.querySelector('.plan-body h2')?.textContent).toBe('Steps');
    expect(container.querySelector('.plan-body em')?.textContent).toBe('thing');
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeTruthy();
  });

  it('approve allows without updatedInput', () => {
    render(
      <PermissionCard
        request={{ requestId: 'p1', toolName: 'ExitPlanMode', input: planInput }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(posted).toEqual([{ type: 'respondPermission', requestId: 'p1', behavior: 'allow' }]);
  });

  it('reject denies with a message', () => {
    render(
      <PermissionCard
        request={{ requestId: 'p1', toolName: 'ExitPlanMode', input: planInput }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const message = posted[0] as { behavior: string; message?: string };
    expect(message.behavior).toBe('deny');
    expect(typeof message.message).toBe('string');
  });
});

describe('PermissionCard: generic fallback', () => {
  it('renders tool name and raw input with Allow/Deny', () => {
    const { container } = render(
      <PermissionCard
        request={{ requestId: 'g1', toolName: 'Bash', input: { command: 'rm -rf build' } }}
      />,
    );
    expect(container.querySelector('code')?.textContent).toBe('Bash');
    expect(container.querySelector('.permission-input')?.textContent).toContain('rm -rf build');
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }));
    expect(posted).toEqual([{ type: 'respondPermission', requestId: 'g1', behavior: 'deny' }]);
  });
});
