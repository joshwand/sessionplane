// The session subtitle: one builder owns the wording for every client, so the
// sentences it produces are pinned here.

import { describe, expect, it } from 'vitest';

import { buildActivity, diffStatSentence, formatDuration } from '../src/activity.js';

const NOW = Date.UTC(2026, 7, 12, 12, 0, 0);

describe('buildActivity for a running session', () => {
  it('names the file being edited, relative to the project root', () => {
    const activity = buildActivity({
      status: 'running',
      projectRoot: '/repo',
      lastToolUse: { name: 'Edit', target: '/repo/src/foo.ts' },
    });
    expect(activity).toEqual({ summary: 'editing src/foo.ts', kind: 'running' });
  });

  it('keeps only the basename for a file outside the project', () => {
    const activity = buildActivity({
      status: 'running',
      projectRoot: '/repo',
      lastToolUse: { name: 'Read', target: '/elsewhere/deep/notes.md' },
    });
    expect(activity?.summary).toBe('reading notes.md');
  });

  it('uses a written tool description verbatim', () => {
    const activity = buildActivity({
      status: 'running',
      lastToolUse: { name: 'Bash', target: 'running tests', targetField: 'description' },
    });
    expect(activity).toEqual({ summary: 'running tests', kind: 'running' });
  });

  it('introduces a bare shell command with a verb', () => {
    const activity = buildActivity({
      status: 'running',
      lastToolUse: { name: 'Bash', target: 'pnpm -r test', targetField: 'command' },
    });
    expect(activity?.summary).toBe('running pnpm -r test');
  });

  it('falls back to a generic phrase with no tool call recorded', () => {
    expect(buildActivity({ status: 'running' })).toEqual({ summary: 'working', kind: 'running' });
  });

  it('describes an unknown tool by name', () => {
    const activity = buildActivity({
      status: 'running',
      lastToolUse: { name: 'ExoticTool', target: 'thing' },
    });
    expect(activity?.summary).toBe('ExoticTool: thing');
  });
});

describe('buildActivity for a blocked session', () => {
  it('counts pending permission requests and how long they have waited', () => {
    const activity = buildActivity({
      status: 'needs-input',
      pendingPermissions: { toolNames: ['Edit', 'Edit', 'Write'] },
      statusSinceMs: NOW - 4 * 60 * 1000,
      nowMs: NOW,
    });
    expect(activity).toEqual({
      summary: 'approve 3 file edits · waiting 4m',
      kind: 'needs-input',
    });
  });

  it('collapses the noun when the pending tools differ', () => {
    const activity = buildActivity({
      status: 'needs-input',
      pendingPermissions: { toolNames: ['Edit', 'Bash'] },
      nowMs: NOW,
    });
    expect(activity?.summary).toBe('approve 2 tool calls');
  });

  it('uses the observed needs text when no permission requests are ours', () => {
    const activity = buildActivity({
      status: 'needs-input',
      needs: 'Which branch should I use?',
      statusSinceMs: NOW - 90 * 60 * 1000,
      nowMs: NOW,
    });
    expect(activity?.summary).toBe('Which branch should I use? · waiting 1h 30m');
  });

  it('renders no negative duration for a start time in the future', () => {
    // A skewed clock or a sync service touching the state file can date the
    // status ahead of now. The row still has to say what it is doing.
    const activity = buildActivity({
      status: 'needs-input',
      needs: 'Which branch should I use?',
      statusSinceMs: NOW + 60 * 60 * 1000,
      nowMs: NOW,
    });
    expect(activity?.summary).toBe('Which branch should I use?');
    expect(activity?.summary).not.toContain('-');
  });

  it('says something even with neither a reason nor a start time', () => {
    expect(buildActivity({ status: 'needs-input' })).toEqual({
      summary: 'waiting for input',
      kind: 'needs-input',
    });
  });
});

describe('buildActivity for a session that is neither running nor blocked', () => {
  // Clients carry diffStat as a field and render it as a segment they can drop
  // when the row runs out of width. A subtitle that repeated the numbers put
  // them on the row twice, in two notations: "done · +312 −440 · 7 files · 3h ·
  // +312 -440 · main". The daemon says nothing here instead.
  it('says nothing for a finished session, edits or no edits', () => {
    expect(buildActivity({ status: 'done', diffStat: { added: 312, removed: 44, files: 7 } })).toBeUndefined();
    expect(buildActivity({ status: 'done' })).toBeUndefined();
  });

  it('says nothing for an errored session', () => {
    expect(buildActivity({ status: 'error', diffStat: { added: 1, removed: 0, files: 1 } })).toBeUndefined();
  });

  it('says nothing for an idle or unknown session', () => {
    expect(buildActivity({ status: 'idle', diffStat: { added: 5, removed: 2, files: 2 } })).toBeUndefined();
    expect(buildActivity({ status: 'idle' })).toBeUndefined();
    expect(buildActivity({ status: 'unknown' })).toBeUndefined();
  });

  it('never produces the result kind, which no builder claims right now', () => {
    const statuses = ['done', 'error', 'idle', 'unknown', 'running', 'needs-input'] as const;
    const kinds = statuses.map((status) => buildActivity({ status })?.kind);
    expect(kinds).not.toContain('result');
  });
});

describe('sentence helpers', () => {
  it('formats durations by the largest useful unit', () => {
    expect(formatDuration(9_000)).toBe('9s');
    expect(formatDuration(4 * 60_000)).toBe('4m');
    expect(formatDuration(2 * 3_600_000)).toBe('2h');
    expect(formatDuration(2 * 3_600_000 + 5 * 60_000)).toBe('2h 5m');
  });

  it('renders the diff stat sentence without a status', () => {
    expect(diffStatSentence({ added: 10, removed: 3, files: 4 })).toBe('+10 −3 · 4 files');
    expect(diffStatSentence(undefined)).toBeUndefined();
  });

  it('clamps a long summary to a single line', () => {
    const activity = buildActivity({
      status: 'running',
      lastToolUse: { name: 'Bash', target: 'x'.repeat(200), targetField: 'command' },
    });
    expect(activity?.summary.length).toBeLessThanOrEqual(80);
    expect(activity?.summary.endsWith('…')).toBe(true);
  });
});
