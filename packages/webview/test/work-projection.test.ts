import { describe, expect, it, vi } from 'vitest';
import type { DetachedJob, TaskNode, TaskSummary } from '@sessionplane/protocol';
import { WorkProjection, selectComposerWorkSummary, selectWorkSummary } from '../src/work-projection.js';

const task = (key: string, state: TaskNode['summary']['state'] = 'running', lifetime: TaskNode['lifetime'] = 'background'): TaskNode => ({
  ref: { rootSessionId: 'root', taskKey: key }, parent: null, parentage: 'verified',
  summary: { taskId: key, kind: 'subagent', label: key, state }, provider: 'claude', lifetime,
  relationToOwnerTurn: 'non-blocking', observation: 'live', control: { canStop: true, canOpenTranscript: true, stopScope: 'task' }, revision: '1',
});
const job = (jobId: string, state: DetachedJob['state'] = 'running'): DetachedJob => ({
  jobId, kind: 'shell', ownership: 'managed', label: jobId, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', provenance: { createdBy: 'user' }, state,
  control: { canStop: true, canOpenTerminal: true }, output: { startCursor: '0', endCursor: '0', retainedBytes: 0, retainedLines: 0 }, sampling: { mode: 'off' },
});
const snapshot = (tasks: TaskNode[] = [], jobs: DetachedJob[] = []) => ({ tasks, taskRevision: '1', discoveryComplete: true, jobs, jobRevision: '1', taskTree: 'ready' as const, detachedJobs: 'ready' as const });
const sessionTask = (taskId: string, state: TaskSummary['state'] = 'running'): TaskSummary => ({ taskId, kind: 'subagent', label: taskId, state });

describe('WorkProjection', () => {
  it('uses current session tasks only while the recursive tree is unavailable', () => {
    const projection = new WorkProjection();
    projection.replace(snapshot([task('tree')]));
    projection.replace({ ...snapshot(), taskTree: 'unsupported' });
    const fallback = selectWorkSummary(projection.state(), [sessionTask('local'), sessionTask('local')]);
    expect(fallback).toMatchObject({ taskCount: 1, activeTaskCount: 1, agentSource: 'session', backgroundAgentCount: 0, taskControlsAvailable: false });
    expect(selectWorkSummary(projection.state(), [])).toMatchObject({ taskCount: 0, activeTaskCount: 0, agentSource: 'none', backgroundAgentCount: 0 });

    projection.replace(snapshot([task('tree')]));
    const authoritative = selectWorkSummary(projection.state(), [sessionTask('local', 'ok')]);
    expect(authoritative).toMatchObject({ taskCount: 1, activeTaskCount: 1, agentSource: 'task-tree', backgroundAgentCount: 1 });
  });
  it('replays a race after its snapshot and ignores an old duplicate', () => {
    const projection = new WorkProjection();
    projection.apply({ type: 'taskUpdated', node: task('new'), revision: '2' });
    projection.replace(snapshot([task('old')]));
    projection.apply({ type: 'taskUpdated', node: task('old', 'ok'), revision: '1' });
    expect(projection.state().tasks.map((node) => node.ref.taskKey).sort()).toEqual(['new', 'old']);
  });
  it('accepts globally sparse revisions and freezes facts on disconnect', () => {
    const projection = new WorkProjection(); projection.replace(snapshot([task('a')], [job('j')]));
    projection.apply({ type: 'jobRemoved', jobId: 'j', revision: '3' });
    expect(projection.state().refreshRequired).toBe(false);
    expect(projection.state().jobs).toHaveLength(0);
    projection.disconnect();
    expect(selectWorkSummary(projection.state()).jobControlsAvailable).toBe(false);
  });
  it('accepts distinct job updates that share one daemon batch revision', () => {
    const projection = new WorkProjection(); projection.replace(snapshot());
    projection.apply({ type: 'jobUpdated', job: job('first'), revision: '2' });
    projection.apply({ type: 'jobUpdated', job: job('second'), revision: '2' });
    expect(projection.state().jobs.map((entry) => entry.jobId).sort()).toEqual(['first', 'second']);
    expect(projection.state().jobRevision).toBe('2');
  });
  it('keeps a removal tombstone from being resurrected by an older update', () => {
    const projection = new WorkProjection(); projection.replace(snapshot([], [job('gone')]));
    projection.apply({ type: 'jobRemoved', jobId: 'gone', revision: '3' });
    projection.apply({ type: 'jobUpdated', job: job('gone'), revision: '2' });
    expect(projection.state().jobs).toEqual([]);
  });
  it('drops buffered events from a prior daemon epoch', () => {
    const projection = new WorkProjection(); projection.replace(snapshot());
    projection.apply({ type: 'taskUpdated', node: task('old-daemon'), revision: '99' });
    projection.disconnect();
    projection.replace(snapshot([task('new-daemon')]));
    expect(projection.state().tasks.map((node) => node.ref.taskKey)).toEqual(['new-daemon']);
  });
  it('counts duplicate appearances once and leaves completed ancestors separate from active descendants', () => {
    const projection = new WorkProjection();
    const ancestor = task('ancestor', 'ok'); const child = { ...task('child'), parent: { kind: 'task' as const, ref: ancestor.ref } };
    projection.replace(snapshot([ancestor, child, child, { ...task('tool'), summary: { ...task('tool').summary, kind: 'tool-run' } }], [job('j')]));
    expect(selectWorkSummary(projection.state())).toMatchObject({ taskCount: 2, activeTaskCount: 1, backgroundAgentCount: 1, jobCount: 1, activeJobCount: 1 });
    expect(selectComposerWorkSummary(projection.state())).toEqual(selectWorkSummary(projection.state()));
  });
  it('keeps unsupported and incomplete discovery distinct from empty', () => {
    const projection = new WorkProjection();
    projection.replace({ ...snapshot(), discoveryComplete: false, taskTree: 'unsupported', detachedJobs: 'unsupported' });
    expect(selectWorkSummary(projection.state())).toMatchObject({ taskCount: 0, jobCount: 0, partialTasks: true, jobControlsAvailable: false, taskControlsAvailable: false });
  });
  it('keeps prior facts when one resource refresh fails and fences only that resource', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const projection = new WorkProjection(); projection.replace(snapshot([task('kept-task')], [job('old-job')]));
    const first = projection.state();
    vi.setSystemTime(new Date('2026-01-01T00:01:00Z'));
    projection.replace({ ...snapshot([], [job('fresh-job')]), taskTree: 'error', detachedJobs: 'ready' });
    const state = projection.state(); const summary = selectWorkSummary(state);
    expect(state.tasks.map((node) => node.ref.taskKey)).toEqual(['kept-task']);
    expect(state.taskTree).toBe('error');
    expect(state.taskVerifiedAt).toBe(first.taskVerifiedAt);
    expect(state.jobVerifiedAt).toBeGreaterThan(first.jobVerifiedAt ?? 0);
    projection.apply({ type: 'taskUpdated', node: task('should-stay-frozen'), revision: '2' });
    expect(projection.state().tasks.map((node) => node.ref.taskKey)).toEqual(['kept-task']);
    expect(state).toMatchObject({ stale: false, taskFactsStale: true, jobFactsStale: false });
    expect(summary).toMatchObject({ partialTasks: true, taskControlsAvailable: false, jobControlsAvailable: true });
    vi.useRealTimers();
  });
  it('keeps disconnected facts stale after a failed refresh', () => {
    const projection = new WorkProjection(); projection.replace(snapshot([task('kept')], [job('kept-job')]));
    projection.disconnect();
    projection.replace({ ...snapshot(), taskTree: 'error', detachedJobs: 'unsupported' });
    const state = projection.state();
    expect(state).toMatchObject({ stale: false, refreshRequired: false, taskTree: 'error', detachedJobs: 'unsupported', taskFactsStale: true, jobFactsStale: true });
    expect(state.tasks.map((node) => node.ref.taskKey)).toEqual(['kept']);
    expect(state.jobs.map((entry) => entry.jobId)).toEqual(['kept-job']);
    expect(selectWorkSummary(state)).toMatchObject({ taskControlsAvailable: false, jobControlsAvailable: false });
  });
  it('clears the reconnect fence when jobs refresh but tasks are unsupported', () => {
    const projection = new WorkProjection(); projection.replace(snapshot([task('old-task')], [job('old-job')]));
    projection.disconnect();
    projection.replace({ ...snapshot([], [job('fresh-job')]), taskTree: 'unsupported', detachedJobs: 'ready' });
    const state = projection.state();
    expect(state).toMatchObject({ stale: false, taskTree: 'unsupported', detachedJobs: 'ready', taskFactsStale: true, jobFactsStale: false });
    expect(state.tasks.map((node) => node.ref.taskKey)).toEqual(['old-task']);
    expect(state.jobs.map((entry) => entry.jobId)).toEqual(['fresh-job']);
    expect(selectWorkSummary(state)).toMatchObject({ taskControlsAvailable: false, jobControlsAvailable: true });
  });
  it('marks unresolved ancestry partial even after a complete page', () => {
    const projection = new WorkProjection();
    projection.replace(snapshot([{ ...task('orphan'), parentage: 'unresolved' }]));
    expect(selectWorkSummary(projection.state()).partialTasks).toBe(true);
  });
});
