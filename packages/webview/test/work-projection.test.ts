import { describe, expect, it } from 'vitest';
import type { DetachedJob, TaskNode } from '@vsagent/protocol';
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

describe('WorkProjection', () => {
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
  it('marks unresolved ancestry partial even after a complete page', () => {
    const projection = new WorkProjection();
    projection.replace(snapshot([{ ...task('orphan'), parentage: 'unresolved' }]));
    expect(selectWorkSummary(projection.state()).partialTasks).toBe(true);
  });
});
