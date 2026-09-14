import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { DetachedJob, TaskNode } from '@vsagent/protocol';

import { BackgroundWorkDock } from '../src/BackgroundWorkDock.js';
import type { WorkProjectionState } from '../src/work-projection.js';

const task = (key: string, lifetime: TaskNode['lifetime'] = 'background', parent: TaskNode['parent'] = null): TaskNode => ({
  ref: { rootSessionId: 'root', taskKey: key }, parent, parentage: 'verified', provider: 'claude', lifetime,
  relationToOwnerTurn: 'non-blocking', observation: 'live', revision: '1',
  summary: { taskId: key, kind: 'subagent', label: key, state: 'running' },
  control: { canStop: false, canOpenTranscript: true, stopScope: 'unknown' },
});
const job = (jobId: string, state: DetachedJob['state'] = 'running'): DetachedJob => ({
  jobId, kind: 'shell', ownership: 'managed', label: 'build', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', state,
  provenance: { createdBy: 'agent', task: { rootSessionId: 'root', taskKey: 'agent' } }, control: { canStop: true, canOpenTerminal: true },
  output: { startCursor: '0', endCursor: '2', retainedBytes: 2, retainedLines: 1, unreadBytes: 2, unreadLines: 1 },
  sampling: { mode: 'manual', sampledCursor: '0', lastSampleResult: 'ok' }, command: { executable: 'pnpm', args: ['test'], display: 'pnpm test' },
});
const state = (tasks: TaskNode[] = [task('agent')], jobs: DetachedJob[] = [job('job')]): WorkProjectionState => ({
  tasks, jobs, discoveryComplete: true, taskTree: 'ready', detachedJobs: 'ready', stale: false, refreshRequired: false, taskFactsStale: false, jobFactsStale: false,
});

describe('BackgroundWorkDock', () => {
  afterEach(cleanup);
  it('counts only explicit background agents and separate root-scoped jobs', () => {
    const { getByRole, queryByText, queryAllByText } = render(<BackgroundWorkDock state={state([task('agent'), task('unknown', 'unknown')])} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} />);
    expect(getByRole('button', { name: /background work.*1 agent.*1 job/i })).toBeTruthy();
    fireEvent.click(getByRole('button', { name: /background work/i }));
    expect(queryByText('unknown')).toBeNull();
    expect(queryAllByText(/unread by agent/)).toHaveLength(2);
  });

  it('opens canonical agent navigation and reads output without an acknowledgement action', () => {
    const opened: string[] = []; const read: string[] = [];
    const { container, getByRole } = render(<BackgroundWorkDock state={state()} output={{}} onReadOutput={(id) => read.push(id)} onOpenTranscript={(ref) => opened.push(ref.taskKey)} />);
    fireEvent.click(getByRole('button', { name: /background work/i }));
    fireEvent.click(getByRole('button', { name: 'Open transcript' }));
    const outputDetails = container.querySelector<HTMLDetailsElement>('.background-work-output')!;
    outputDetails.open = true;
    fireEvent(outputDetails, new Event('toggle'));
    expect(opened).toEqual(['agent']);
    expect(read).toEqual(['job']);
  });

  it('keeps stale and unknown process wording visible and restores focus when a row disappears', () => {
    const remaining = { ...job('remaining', 'exited'), output: { ...job('remaining', 'exited').output, unreadBytes: 0 } };
    const { container, getByRole, rerender } = render(<BackgroundWorkDock state={{ ...state([], [job('lost', 'lost'), remaining]), stale: true }} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} />);
    const toggle = getByRole('button', { name: /detached work/i });
    fireEvent.click(toggle);
    const output = container.querySelector<HTMLElement>('[data-background-work-row="job:lost"]')!;
    output.focus();
    expect(document.activeElement).toBe(output);
    expect(getByRole('button', { name: /detached work/i }).textContent).toMatch(/Reconnecting — status may be stale/);
    expect(document.body.textContent).toMatch(/lost — process is absent/);
    rerender(<BackgroundWorkDock state={state([], [remaining])} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} />);
    expect(document.activeElement).toBe(getByRole('button', { name: /detached work/i }));
  });

  it('reads only an opened output disclosure once per cursor, freezes stale reads, and retries explicitly', () => {
    const reads: string[] = [];
    const { container, getByRole, getByText, rerender } = render(<BackgroundWorkDock state={state([], [job('only')])} output={{}} onReadOutput={(id) => reads.push(id)} onOpenTranscript={() => {}} />);
    fireEvent.click(getByRole('button', { name: /detached work/i }));
    const details = container.querySelector<HTMLDetailsElement>('.background-work-output')!;
    details.open = true; fireEvent(details, new Event('toggle'));
    expect(reads).toEqual(['only']);
    details.open = false; fireEvent(details, new Event('toggle'));
    const advanced = { ...job('only'), output: { ...job('only').output, endCursor: '3' } };
    rerender(<BackgroundWorkDock state={state([], [advanced])} output={{ only: { chunks: [], truncated: false, hasMore: false, end: '2' } }} onReadOutput={(id) => reads.push(id)} onOpenTranscript={() => {}} />);
    expect(reads).toEqual(['only']);
    details.open = true; fireEvent(details, new Event('toggle'));
    expect(reads).toEqual(['only', 'only']);
    rerender(<BackgroundWorkDock state={state([], [advanced])} output={{ only: { chunks: [], truncated: false, hasMore: false, end: '', error: 'offline' } }} onReadOutput={(id) => reads.push(id)} onOpenTranscript={() => {}} />);
    expect(reads).toEqual(['only', 'only']);
    fireEvent.click(getByText('Retry output read'));
    expect(reads).toEqual(['only', 'only', 'only']);
    rerender(<BackgroundWorkDock state={{ ...state([], [job('only')]), stale: true }} output={{}} onReadOutput={(id) => reads.push(id)} onOpenTranscript={() => {}} />);
    expect(reads).toEqual(['only', 'only', 'only']);
  });

  it('keeps a stable fallback toggle when the last focused row disappears and traverses nested agents', () => {
    const parent = task('parent'); const child = task('child', 'background', { kind: 'task', ref: parent.ref });
    const { container, getByRole, getByText, rerender } = render(<BackgroundWorkDock state={state([parent, child], [])} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} />);
    fireEvent.click(getByRole('button', { name: /background work/i }));
    expect(getByText('Nested background agents (1)')).toBeTruthy();
    const focusable = container.querySelector<HTMLElement>('[data-background-work-row^="agent:"]')!;
    focusable.focus();
    rerender(<BackgroundWorkDock state={state([], [])} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} />);
    expect(getByRole('button', { name: /detached work/i })).toBe(document.activeElement);
    expect(getByText('No background work is currently visible.')).toBeTruthy();
  });
});
