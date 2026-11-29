import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { DetachedJob, Session, TaskNode, TaskSummary } from '@sessionplane/protocol';

import { App } from '../src/App.js';
import { ComposerWorkSummary, SETTLED_AGENT_GRACE_MS } from '../src/ComposerWorkSummary.js';
import type { HostMessage, ViewMessage } from '../src/bridge.js';
import type { WorkProjectionState } from '../src/work-projection.js';

afterEach(() => { vi.useRealTimers(); cleanup(); posted.length = 0; });

const posted: ViewMessage[] = [];

beforeAll(() => {
  (globalThis as Record<string, unknown>).acquireVsCodeApi = () => ({ postMessage: (message: ViewMessage) => posted.push(message) });
  (globalThis as Record<string, unknown>).ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} };
  globalThis.requestAnimationFrame = (callback: FrameRequestCallback) => { callback(0); return 0; };
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 800 });
});

function dispatch(message: HostMessage): void {
  act(() => { window.dispatchEvent(new MessageEvent('message', { data: message })); });
}

const task = (key: string, lifetime: TaskNode['lifetime'], parent: TaskNode['parent'] = null): TaskNode => ({
  ref: { rootSessionId: 'root', taskKey: key }, parent, parentage: 'verified', provider: 'claude', lifetime,
  relationToOwnerTurn: 'non-blocking', observation: 'live', revision: '1',
  summary: { taskId: key, kind: 'subagent', label: key, state: 'running' },
  control: { canStop: false, canOpenTranscript: true, stopScope: 'unknown' },
});

const job = (state: DetachedJob['state'] = 'running'): DetachedJob => ({
  jobId: 'watch', kind: 'shell', ownership: 'managed', label: 'watch', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', state,
  provenance: { createdBy: 'agent' }, control: { canStop: false, canOpenTerminal: false },
  output: { startCursor: '0', endCursor: '2', retainedBytes: 2, retainedLines: 1, unreadBytes: 2, unreadLines: 1 },
  sampling: { mode: 'manual', sampledCursor: '0', lastSampleResult: 'ok' }, command: { executable: 'pnpm', args: ['test'], display: 'pnpm test' },
});

const sessionTask = (taskId: string, state: TaskSummary['state'] = 'running', overrides: Partial<TaskSummary> = {}): TaskSummary => ({ taskId, kind: 'subagent', label: taskId, state, ...overrides });

const state = (overrides: Partial<WorkProjectionState> = {}): WorkProjectionState => ({
  tasks: [task('direct', 'turn-bound', { kind: 'session', sessionId: 'root' }), task('child', 'background', { kind: 'task', ref: { rootSessionId: 'root', taskKey: 'direct' } }), task('unknown', 'unknown')],
  jobs: [job('failed')], discoveryComplete: true, taskTree: 'ready', detachedJobs: 'ready', stale: false, refreshRequired: false,
  taskFactsStale: false, jobFactsStale: false, ...overrides,
});

describe('ComposerWorkSummary', () => {
  it('keeps blocking, agents, and detached jobs distinct while using canonical unique facts', () => {
    const open = (): void => undefined;
    const { getByText, getByRole } = render(<ComposerWorkSummary permissionCount={2} state={state()} onOpenBackgroundWork={open} />);
    expect(getByText('Waiting on you · 2')).toBeTruthy();
    expect(getByRole('button', { name: /Agents · 3 active · 1 direct · 1 descendant · 1 background · 1 turn-bound · 1 unknown lifetime/ })).toBeTruthy();
    const detached = getByRole('button', { name: /Detached · 1 job · survives turns/i });
    expect(detached.getAttribute('title')).toContain('1 tracked, 1 need attention, 1 unread by agent');
  });

  it('hides diagnostic-only categories until work is actually present', () => {
    let opened = 0;
    const { queryByRole, rerender } = render(<ComposerWorkSummary permissionCount={0} state={state({ tasks: [], jobs: [], discoveryComplete: false, taskTree: 'loading', detachedJobs: 'loading', stale: true })} onOpenBackgroundWork={() => { opened += 1; }} />);
    expect(queryByRole('status', { name: 'Work summary' })).toBeNull();
    rerender(<ComposerWorkSummary permissionCount={0} state={state({ tasks: [], jobs: [], taskTree: 'unsupported', detachedJobs: 'error' })} onOpenBackgroundWork={() => { opened += 1; }} />);
    expect(queryByRole('status', { name: 'Work summary' })).toBeNull();
    expect(opened).toBe(0);
  });

  it('does not show an unrelated agent chip when only a detached job exists', () => {
    let opened = 0;
    const { getByRole, queryByRole } = render(<ComposerWorkSummary permissionCount={0} state={state({ tasks: [], jobs: [job()], taskTree: 'unsupported' })} onOpenBackgroundWork={() => { opened += 1; }} />);
    expect(queryByRole('button', { name: /agents/i })).toBeNull();
    const detached = getByRole('button', { name: /Detached · 1 job/i });
    fireEvent.click(detached);
    expect(opened).toBe(1);
  });

  it('does not offer dock navigation for known foreground-only agents', () => {
    let opened = 0;
    const foreground = task('foreground', 'turn-bound', { kind: 'session', sessionId: 'root' });
    const { getByText, queryByRole } = render(<ComposerWorkSummary permissionCount={0} state={state({ tasks: [foreground], jobs: [] })} onOpenBackgroundWork={() => { opened += 1; }} />);
    expect(getByText('Agents · 1 active · 1 direct · 1 turn-bound')).toBeTruthy();
    expect(queryByRole('button', { name: /agents/i })).toBeNull();
    expect(opened).toBe(0);
  });

  it('appears when a previously empty projection gains a detached job', () => {
    let opened = 0;
    const { getByRole, queryByRole, rerender } = render(<ComposerWorkSummary permissionCount={0} state={state({ tasks: [], jobs: [], stale: true })} onOpenBackgroundWork={() => { opened += 1; }} />);
    expect(queryByRole('status', { name: 'Work summary' })).toBeNull();
    rerender(<ComposerWorkSummary permissionCount={0} state={state({ tasks: [], jobs: [job()] })} onOpenBackgroundWork={() => { opened += 1; }} />);
    const detached = getByRole('button', { name: /Detached · 1 job/i });
    fireEvent.click(detached);
    expect(opened).toBe(1);
  });

  it('uses current session tasks for a local count until the task tree is ready', () => {
    const session: Session = { sessionId: 's1', project: { rootPath: '/tmp/project', name: 'project' }, title: 'Fallback tasks', status: 'running', liveness: 'attached', lastActivityAt: '2026-01-01T00:00:00.000Z', transcriptPath: '/tmp/s1.jsonl', tasks: [sessionTask('local')] };
    const { getByText, getByRole, queryByText } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [] });
    dispatch({ type: 'workProjectionSnapshot', tasks: [], discoveryComplete: false, jobs: [job()], taskTree: 'unsupported', detachedJobs: 'ready' });
    expect(getByText('Agents · 1 active in this session')).toBeTruthy();
    expect(getByRole('button', { name: /^Agents/ }).getAttribute('aria-expanded')).toBe('false');
    expect(getByRole('button', { name: /Detached · 1 job/i })).toBeTruthy();

    dispatch({ type: 'session', session: { ...session, tasks: [sessionTask('local', 'ok')] } });
    expect(queryByText(/Agents · 1 active/)).toBeNull();
    expect(getByRole('button', { name: /Detached · 1 job/i })).toBeTruthy();

    dispatch({ type: 'session', session });
    dispatch({ type: 'workProjectionSnapshot', tasks: [task('tree', 'background', { kind: 'session', sessionId: 's1' })], discoveryComplete: true, jobs: [job()], taskTree: 'ready', detachedJobs: 'ready' });
    expect(getByRole('button', { name: /Agents · 1 active · 1 direct · 1 background/i })).toBeTruthy();
  });

  it('expands fallback agents, opens the Codex child thread, and retains settled details until the session changes', () => {
    const active = sessionTask('child-thread', 'running', {
      label: 'Review composer fallback', detail: 'Reading the current renderer', lastToolName: 'rg', stepCount: 3, tokens: 1_200, elapsedMs: 12_000,
    });
    const session: Session = {
      sessionId: 's1', provider: 'codex', project: { rootPath: '/tmp/project', name: 'project' }, title: 'Fallback tasks', status: 'running', liveness: 'attached', lastActivityAt: '2026-01-01T00:00:00.000Z', transcriptPath: '/tmp/s1.jsonl', tasks: [active],
    };
    const { container, getByRole, getByText, queryByRole } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [] });
    dispatch({ type: 'workProjectionSnapshot', tasks: [], discoveryComplete: false, jobs: [], taskTree: 'unsupported', detachedJobs: 'unsupported' });

    const details = container.querySelector<HTMLButtonElement>('.composer-work-session-agents > button');
    expect(details?.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(getByText('Agents · 1 active in this session'));
    expect(details?.getAttribute('aria-expanded')).toBe('true');
    expect(getByRole('list', { name: 'Current-session agents' })).toBeTruthy();
    expect(getByText('Review composer fallback')).toBeTruthy();
    expect(getByText('running')).toBeTruthy();
    expect(getByText(/Reading the current renderer · Using rg · 3 steps · 1.2k tokens · 12s/)).toBeTruthy();

    fireEvent.click(getByRole('button', { name: 'Inspect' }));
    expect(posted.filter((message) => message.type === 'openSession')).toEqual([{ type: 'openSession', sessionId: 'child-thread' }]);

    dispatch({ type: 'session', session: { ...session, tasks: [{ ...active, detail: 'Writing the regression' }] } });
    expect(getByRole('list', { name: 'Current-session agents' }).textContent).toContain('Writing the regression');
    dispatch({ type: 'session', session: { ...session, tasks: [{ ...active, state: 'ok' }] } });
    expect(getByText('Agents · 0 active in this session')).toBeTruthy();
    expect(getByText('completed')).toBeTruthy();

    dispatch({ type: 'snapshot', session: { ...session, sessionId: 's2', tasks: [sessionTask('settled', 'ok')] }, items: [] });
    expect(queryByRole('status', { name: 'Work summary' })).toBeNull();
    dispatch({ type: 'snapshot', session, items: [] });
    const returnedSummary = getByRole('button', { name: /^Agents/ });
    expect(returnedSummary.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(returnedSummary);
    expect(returnedSummary.getAttribute('aria-expanded')).toBe('true');
  });

  it('hides closed agents behind a show-closed control and keeps settled-while-watched rows visible', () => {
    const active = sessionTask('active-thread', 'running', { label: 'Active agent' });
    const closedOne = sessionTask('closed-one', 'ok', { label: 'Closed agent one' });
    const closedTwo = sessionTask('closed-two', 'error', { label: 'Closed agent two' });
    const session: Session = {
      sessionId: 's1', provider: 'codex', project: { rootPath: '/tmp/project', name: 'project' }, title: 'Fallback tasks', status: 'running', liveness: 'attached', lastActivityAt: '2026-01-01T00:00:00.000Z', transcriptPath: '/tmp/s1.jsonl', tasks: [active, closedOne, closedTwo],
    };
    const { getByText, getByRole } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [] });
    dispatch({ type: 'workProjectionSnapshot', tasks: [], discoveryComplete: false, jobs: [], taskTree: 'unsupported', detachedJobs: 'unsupported' });

    fireEvent.click(getByText('Agents · 1 active in this session'));
    const list = getByRole('list', { name: 'Current-session agents' });
    expect(list.textContent).toContain('Active agent');
    expect(list.textContent).not.toContain('Closed agent one');
    expect(list.textContent).not.toContain('Closed agent two');
    expect(list.textContent).toContain('Show 2 closed');

    // Settles while the disclosure is open: stays visible without joining the closed bucket.
    dispatch({ type: 'session', session: { ...session, tasks: [{ ...active, state: 'ok' }, closedOne, closedTwo] } });
    expect(list.textContent).toContain('Active agent');
    expect(list.textContent).toContain('completed');
    expect(list.textContent).not.toContain('Closed agent one');

    fireEvent.click(getByText('Show 2 closed'));
    expect(list.textContent).toContain('Closed agent one');
    expect(list.textContent).toContain('Closed agent two');
  });

  it('shows a running tool run alongside a running subagent in the session fallback list', () => {
    const agent = sessionTask('agent-1', 'running', { label: 'Explore agent' });
    const toolRun = sessionTask('run-1', 'running', { kind: 'tool-run', label: 'pnpm -r test' });
    const session: Session = {
      sessionId: 's1', provider: 'codex', project: { rootPath: '/tmp/project', name: 'project' }, title: 'Fallback tasks', status: 'running', liveness: 'attached', lastActivityAt: '2026-01-01T00:00:00.000Z', transcriptPath: '/tmp/s1.jsonl', tasks: [agent, toolRun],
    };
    const { getByText, getByRole } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [] });
    dispatch({ type: 'workProjectionSnapshot', tasks: [], discoveryComplete: false, jobs: [], taskTree: 'unsupported', detachedJobs: 'unsupported' });

    fireEvent.click(getByText('Agents · 2 active in this session'));
    const list = getByRole('list', { name: 'Current-session agents' });
    expect(list.textContent).toContain('Explore agent');
    expect(list.textContent).toContain('pnpm -r test');
  });

  it('sends a settled tool run behind the same show-closed control as a settled subagent', () => {
    const active = sessionTask('active', 'running', { label: 'Active agent' });
    const closedRun = sessionTask('closed-run', 'ok', { kind: 'tool-run', label: 'pnpm -r test' });
    const session: Session = {
      sessionId: 's1', provider: 'codex', project: { rootPath: '/tmp/project', name: 'project' }, title: 'Fallback tasks', status: 'running', liveness: 'attached', lastActivityAt: '2026-01-01T00:00:00.000Z', transcriptPath: '/tmp/s1.jsonl', tasks: [active, closedRun],
    };
    const { getByText, getByRole } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [] });
    dispatch({ type: 'workProjectionSnapshot', tasks: [], discoveryComplete: false, jobs: [], taskTree: 'unsupported', detachedJobs: 'unsupported' });

    fireEvent.click(getByText('Agents · 1 active in this session'));
    const list = getByRole('list', { name: 'Current-session agents' });
    expect(list.textContent).not.toContain('pnpm -r test');
    expect(list.textContent).toContain('Show 1 closed');
    fireEvent.click(getByText('Show 1 closed'));
    expect(list.textContent).toContain('pnpm -r test');
  });

  it('uses the existing read-only sidecar reader for a Claude fallback subagent', () => {
    const active = sessionTask('agent-sidecar', 'running', { label: 'Read sidecar', toolUseId: 'toolu_agent' });
    const session: Session = {
      sessionId: 's1', provider: 'claude', project: { rootPath: '/tmp/project', name: 'project' }, title: 'Fallback tasks', status: 'running', liveness: 'attached', lastActivityAt: '2026-01-01T00:00:00.000Z', transcriptPath: '/tmp/s1.jsonl', tasks: [active],
    };
    const { getByRole, getByText } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [] });
    dispatch({ type: 'workProjectionSnapshot', tasks: [], discoveryComplete: false, jobs: [], taskTree: 'unsupported', detachedJobs: 'unsupported' });
    fireEvent.click(getByText('Agents · 1 active in this session'));
    fireEvent.click(getByRole('button', { name: 'Inspect' }));
    expect(posted.filter((message) => message.type === 'loadSubagentTranscript')).toEqual([
      { type: 'loadSubagentTranscript', agentId: 'agent-sidecar', toolUseId: 'toolu_agent' },
    ]);
    expect(getByRole('region', { name: 'Read sidecar' })).toBeTruthy();
  });

  it('opens and focuses the existing dock from App without changing idle composer Send behavior', () => {
    const session: Session = { sessionId: 's1', project: { rootPath: '/tmp/project', name: 'project' }, title: 'Composer work', status: 'idle', liveness: 'attached', lastActivityAt: '2026-01-01T00:00:00.000Z', transcriptPath: '/tmp/s1.jsonl' };
    const { container, getByRole } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [] });
    dispatch({ type: 'workProjectionSnapshot', tasks: [task('background', 'background', { kind: 'session', sessionId: 's1' })], discoveryComplete: true, jobs: [job()], taskTree: 'ready', detachedJobs: 'ready' });
    fireEvent.click(getByRole('button', { name: /Agents · 1 active · 1 direct · 1 background/i }));
    const dockToggle = getByRole('button', { name: /background work.*1 agent.*1 job/i });
    expect(dockToggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(dockToggle);
    const textarea = container.querySelector('textarea')!;
    fireEvent.change(textarea, { target: { value: 'keep normal send' } });
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(posted.filter((message) => message.type === 'send')).toEqual([{ type: 'send', text: 'keep normal send', clientMessageId: expect.any(String) }]);
  });

  describe('watched agent grace period', () => {
    const fallbackState = (): WorkProjectionState => state({ tasks: [], jobs: [], taskTree: 'unsupported', detachedJobs: 'unsupported', discoveryComplete: false });
    const renderWith = (tasks: TaskSummary[]) => {
      const ui = (list: TaskSummary[]): JSX.Element => <ComposerWorkSummary permissionCount={0} state={fallbackState()} sessionTasks={list} sessionKey="s1" onOpenBackgroundWork={() => undefined} />;
      const view = render(ui(tasks));
      return { ...view, update: (list: TaskSummary[]) => view.rerender(ui(list)) };
    };
    const list = (container: HTMLElement): string => container.querySelector('[aria-label="Current-session agents"]')?.textContent ?? '';

    it('keeps a settled watched row for the grace period, then moves it behind show-closed', () => {
      vi.useFakeTimers();
      const running = sessionTask('a', 'running', { label: 'Agent A' });
      const { container, getByRole, update } = renderWith([running]);
      fireEvent.click(getByRole('button', { name: /^Agents/ }));
      update([{ ...running, state: 'ok' }]);
      expect(list(container)).toContain('Agent A');
      act(() => { vi.advanceTimersByTime(SETTLED_AGENT_GRACE_MS - 1_000); });
      expect(list(container)).toContain('Agent A');
      act(() => { vi.advanceTimersByTime(2_000); });
      expect(list(container)).not.toContain('Agent A');
      expect(list(container)).toContain('Show 1 closed');
    });

    it('shows only running rows after collapsing and re-expanding', () => {
      vi.useFakeTimers();
      const a = sessionTask('a', 'running', { label: 'Agent A' });
      const b = sessionTask('b', 'running', { label: 'Agent B' });
      const { container, getByRole, update } = renderWith([a, b]);
      const chip = getByRole('button', { name: /^Agents/ });
      fireEvent.click(chip);
      update([{ ...a, state: 'ok' }, b]);
      expect(list(container)).toContain('Agent A');
      fireEvent.click(chip);
      fireEvent.click(chip);
      expect(list(container)).not.toContain('Agent A');
      expect(list(container)).toContain('Agent B');
      expect(list(container)).toContain('Show 1 closed');
    });

    it('never hides a row that is still running after the grace period', () => {
      vi.useFakeTimers();
      const a = sessionTask('a', 'running', { label: 'Agent A' });
      const b = sessionTask('b', 'running', { label: 'Agent B' });
      const { container, getByRole, update } = renderWith([a, b]);
      fireEvent.click(getByRole('button', { name: /^Agents/ }));
      update([{ ...a, state: 'ok' }, b]);
      act(() => { vi.advanceTimersByTime(SETTLED_AGENT_GRACE_MS * 2); });
      expect(list(container)).toContain('Agent B');
      expect(list(container)).not.toContain('Agent A');
    });
  });
});
