import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { DetachedJob, TaskNode } from '@sessionplane/protocol';

import { BackgroundWorkDock } from '../src/BackgroundWorkDock.js';
import type { WorkProjectionState } from '../src/work-projection.js';

const task = (key: string, lifetime: TaskNode['lifetime'] = 'background', parent: TaskNode['parent'] = null): TaskNode => ({
  ref: { rootSessionId: 'root', taskKey: key }, parent, parentage: 'verified', provider: 'claude', lifetime,
  relationToOwnerTurn: 'non-blocking', observation: 'live', revision: '1',
  summary: { taskId: key, kind: 'subagent', label: key, state: 'running' },
  control: { canStop: false, canOpenTranscript: true, stopScope: 'unknown' },
});
type CompletionDelivery = { state: 'pending' | 'delivered' | 'failed'; reason?: string; deliveredAt?: string };

const job = (jobId: string, state: DetachedJob['state'] = 'running', completion?: CompletionDelivery): DetachedJob & { completion?: CompletionDelivery } => ({
  jobId, kind: 'shell', ownership: 'managed', label: 'build', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', state,
  provenance: { createdBy: 'agent', task: { rootSessionId: 'root', taskKey: 'agent' } }, control: { canStop: true, canOpenTerminal: true },
  output: { startCursor: '0', endCursor: '2', retainedBytes: 2, retainedLines: 1, unreadBytes: 2, unreadLines: 1 },
  sampling: { mode: 'manual', sampledCursor: '0', lastSampleResult: 'ok' }, command: { executable: 'pnpm', args: ['test'], display: 'pnpm test' },
  ...(completion === undefined ? {} : { completion }),
});
const state = (tasks: TaskNode[] = [task('agent')], jobs: DetachedJob[] = [job('job')]): WorkProjectionState => ({
  tasks, jobs, discoveryComplete: true, taskTree: 'ready', detachedJobs: 'ready', stale: false, refreshRequired: false, taskFactsStale: false, jobFactsStale: false,
});

describe('BackgroundWorkDock', () => {
  afterEach(cleanup);
  it('hides an empty projection regardless of discovery, availability, or transport diagnostics', () => {
    const { queryByRole, rerender } = render(<BackgroundWorkDock state={{ ...state([], []), discoveryComplete: false, taskTree: 'loading', detachedJobs: 'loading', stale: true }} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} />);
    expect(queryByRole('region', { name: 'Background work' })).toBeNull();
    rerender(<BackgroundWorkDock state={{ ...state([], []), taskTree: 'unsupported', detachedJobs: 'error' }} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} />);
    expect(queryByRole('region', { name: 'Background work' })).toBeNull();
  });

  it('appears when an initially empty projection gains work and keeps applicable diagnostics', () => {
    const { getByRole, queryByRole, rerender } = render(<BackgroundWorkDock state={{ ...state([], []), taskTree: 'unsupported', detachedJobs: 'loading' }} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} />);
    expect(queryByRole('region', { name: 'Background work' })).toBeNull();
    rerender(<BackgroundWorkDock state={{ ...state([], [job('job')]), taskTree: 'unsupported' }} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} />);
    fireEvent.click(getByRole('button', { name: /background work/i }));
    expect(getByRole('region', { name: 'Background work' }).textContent).toMatch(/Background-agent inspection is unsupported/);
    expect(getByRole('region', { name: 'Background work' }).textContent).toMatch(/build/);
  });

  it('counts only explicit background agents and separate root-scoped jobs', () => {
    const { getByRole, queryByText, queryAllByText } = render(<BackgroundWorkDock state={state([task('agent'), task('unknown', 'unknown')])} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} />);
    expect(getByRole('button', { name: /background work.*1 agent.*1 job/i })).toBeTruthy();
    fireEvent.click(getByRole('button', { name: /background work/i }));
    expect(queryByText('unknown')).toBeNull();
    expect(queryAllByText(/unread by agent/)).toHaveLength(2);
  });

  it('shows a running background tool run beside a running subagent, each with its own badge and stop control', () => {
    const agent = { ...task('agent'), control: { canStop: true, canOpenTranscript: true, stopScope: 'task' as const }, executionId: 'exec-agent' };
    const toolRun = {
      ...task('run'),
      summary: { ...task('run').summary, kind: 'tool-run' as const },
      control: { canStop: true, canOpenTranscript: true, stopScope: 'task' as const },
      executionId: 'exec-run',
    };
    const { getByRole, getAllByText } = render(<BackgroundWorkDock state={state([agent, toolRun], [])} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} />);
    fireEvent.click(getByRole('button', { name: /background work.*2 agent/i }));
    expect(getAllByText('AGENT')).toHaveLength(1);
    expect(getAllByText('RUN')).toHaveLength(1);
    expect(getAllByText('Stop task')).toHaveLength(2);
  });

  const finished = (key: string, kind: 'subagent' | 'tool-run' = 'subagent', st: TaskNode['summary']['state'] = 'ok'): TaskNode => ({ ...task(key), summary: { ...task(key).summary, kind, state: st } });
  const renderDock = (s: WorkProjectionState) => render(<BackgroundWorkDock state={s} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} />);

  it('counts and lists running-only background agents', () => {
    const { getByRole, getByText } = renderDock(state([task('a'), task('b')], []));
    fireEvent.click(getByRole('button', { name: /background work.*2 agents/i }));
    expect(getByText('a')).toBeTruthy();
    expect(getByText('b')).toBeTruthy();
  });

  it('hides the dock when every background agent or tool run has finished and there are no jobs', () => {
    for (const st of ['ok', 'failed', 'cancelled', 'unknown'] as const) {
      const { queryByRole, unmount } = renderDock(state([finished('agent', 'subagent', st), finished('run', 'tool-run', st)], []));
      expect(queryByRole('region', { name: 'Background work' })).toBeNull();
      unmount();
    }
  });

  it('counts and lists only running agents when finished ones are mixed in, and keeps jobs', () => {
    const { getByRole, queryByText, getByText } = renderDock(state([task('live'), finished('done')], [job('job')]));
    expect(getByRole('button', { name: /background work.*1 agent.*1 job/i })).toBeTruthy();
    fireEvent.click(getByRole('button', { name: /background work/i }));
    expect(getByText('live')).toBeTruthy();
    expect(queryByText('done')).toBeNull();
  });

  it('shows a finished-only agent list as job-only dock when jobs exist', () => {
    const { getByRole } = renderDock(state([finished('done')], [job('job')]));
    expect(getByRole('button', { name: /detached work.*0 agents.*1 job/i })).toBeTruthy();
  });

  it('restores focus to the toggle when a focused agent row disappears because the agent finished', () => {
    const { container, getByRole, getByText, rerender } = renderDock(state([task('agent')], []));
    fireEvent.click(getByRole('button', { name: /background work/i }));
    container.querySelector<HTMLElement>('[data-background-work-row^="agent:"]')!.focus();
    rerender(<BackgroundWorkDock state={state([finished('agent')], [])} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} />);
    expect(getByRole('button', { name: /detached work/i })).toBe(document.activeElement);
    expect(getByText('No background work is currently visible.')).toBeTruthy();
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

  it('guards same-tick actions, matches completions to the request, and keeps unread facts projection-owned', () => {
    const feeds: string[] = []; const samples: string[] = []; const modes: string[] = [];
    const current = job('guarded');
    const { getByRole, rerender } = render(<BackgroundWorkDock state={state([], [current])} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}}
      onFeedJob={(_, request) => feeds.push(request)} onSampleJob={(_, request) => samples.push(request)} onSetSampling={(_, mode, request) => modes.push(`${mode}/${request}`)} />);
    fireEvent.click(getByRole('button', { name: /detached work/i }));
    const feed = getByRole('button', { name: 'Feed to this session' });
    fireEvent.click(feed); fireEvent.click(feed);
    expect(feeds).toHaveLength(1);
    expect(feed.disabled).toBe(true);
    // An older result cannot clear this action, and visible unread stays a projection fact.
    rerender(<BackgroundWorkDock state={state([], [current])} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} actionResults={{ 'feed:guarded': 'old-request\u0000old failure' }} onFeedJob={(_, request) => feeds.push(request)} onSampleJob={(_, request) => samples.push(request)} onSetSampling={(_, mode, request) => modes.push(`${mode}/${request}`)} />);
    expect(getByRole<HTMLButtonElement>('button', { name: 'Feed to this session' }).disabled).toBe(true);
    expect(document.body.textContent).toMatch(/old failure/);
    rerender(<BackgroundWorkDock state={state([], [current])} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} actionResults={{ 'feed:guarded': `${feeds[0]}\u0000delivery refused` }} onFeedJob={(_, request) => feeds.push(request)} onSampleJob={(_, request) => samples.push(request)} onSetSampling={(_, mode, request) => modes.push(`${mode}/${request}`)} />);
    expect(getByRole<HTMLButtonElement>('button', { name: 'Feed to this session' }).disabled).toBe(false);
    expect(document.body.textContent).toMatch(/delivery refused/);
    expect(document.body.textContent).toMatch(/1 line unread by agent/);
    fireEvent.click(getByRole('button', { name: 'Sample' }));
    fireEvent.click(getByRole('button', { name: 'Turn sampling off' }));
    expect(samples).toHaveLength(1); expect(modes).toHaveLength(1);
    expect(document.body.textContent).toMatch(/Periodic sampling is unavailable/);
  });

  it('shows configured completion delivery without replacing manual Feed controls', () => {
    const configured = [
      job('enabled', 'running', { state: 'pending' }),
      job('pending', 'exited', { state: 'pending', reason: 'target is busy' }),
      job('delivered', 'stopped', { state: 'delivered', deliveredAt: '2026-01-01T00:02:00Z' }),
      job('failed', 'failed', { state: 'failed', reason: 'target was detached' }),
      job('unknown', 'unknown', { state: 'pending', reason: 'process status needs verification' }),
    ];
    const { getByRole, queryAllByText } = render(<BackgroundWorkDock state={state([], configured)} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} onFeedJob={() => {}} />);
    fireEvent.click(getByRole('button', { name: /detached work/i }));
    expect(document.body.textContent).toMatch(/Send result on exit/);
    expect(document.body.textContent).toMatch(/Result delivery pending — target is busy/);
    expect(document.body.textContent).toMatch(/Result delivered on exit at 2026-01-01T00:02:00Z/);
    expect(document.body.textContent).toMatch(/Result delivery failed — target was detached/);
    expect(document.body.textContent).toMatch(/Result on exit awaits job-state verification/);
    expect(document.querySelectorAll('.background-job')[4]?.textContent).not.toMatch(/Result delivery pending/);
    expect(queryAllByText('Feed to this session')).toHaveLength(configured.length);
  });

  it('keeps the default dock free of completion-delivery feedback', () => {
    const { getByRole } = render(<BackgroundWorkDock state={state([], [job('ordinary')])} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} />);
    fireEvent.click(getByRole('button', { name: /detached work/i }));
    expect(document.body.textContent).not.toMatch(/result (delivered|delivery|on exit)|send result on exit/i);
  });

  it('does not invoke unavailable stale or observed controls and shows nested task failures', () => {
    const parent = { ...task('parent'), executionId: 'parent-run', control: { canStop: true, canOpenTranscript: true, stopScope: 'task' as const } };
    const child = task('child', 'background', { kind: 'task', ref: parent.ref });
    const observed = { ...job('observed'), ownership: 'observed' as const, control: { canStop: false, canOpenTerminal: false } };
    const stops: string[] = []; const { getByRole, getByText, rerender } = render(<BackgroundWorkDock state={state([parent, child], [observed])} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} onStopTask={(node) => stops.push(node.ref.taskKey)} />);
    fireEvent.click(getByRole('button', { name: /background work/i }));
    expect(getByText(/observed processes are read-only/)).toBeTruthy();
    expect(getByText(/provider cannot verify this task/)).toBeTruthy();
    fireEvent.click(getByRole('button', { name: 'Stop task' }));
    expect(stops).toEqual(['parent']);
    rerender(<BackgroundWorkDock state={state([parent, child], [observed])} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} onStopTask={(node) => stops.push(node.ref.taskKey)} actionResults={{ 'task-stop:root\u0000parent': 'dock-action-1\u0000provider refused' }} />);
    expect(getByText(/provider refused/)).toBeTruthy();
    rerender(<BackgroundWorkDock state={{ ...state([parent, child], [observed]), stale: true }} output={{}} onReadOutput={() => {}} onOpenTranscript={() => {}} onStopTask={(node) => stops.push(node.ref.taskKey)} />);
    expect(getByRole<HTMLButtonElement>('button', { name: 'Feed to this session' }).disabled).toBe(true);
    expect(stops).toEqual(['parent']);
  });
});
