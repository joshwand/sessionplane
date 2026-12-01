// Sidebar view state and the row list it renders: how host pushes fold into
// the state, and how the shared shaping rules come out as the group and
// session rows mock 4a asks for. The grouping rules themselves are covered
// against @sessionplane/session-view elsewhere; what is tested here is the sidebar's
// own reduction, flattening and row shaping.

import { describe, expect, it } from 'vitest';

import type { SearchHit, Session, TaskSummary } from '@sessionplane/protocol';
import type { SidebarHostMessage } from '@sessionplane/session-view';
import { sessionTimeBucket, TIME_BUCKET_LABELS } from '@sessionplane/session-view';

import {
  allExpanded,
  applySearchMessage,
  applySidebarMessage,
  canSearch,
  expansionKey,
  filterSessions,
  initialSidebarState,
  scopeChips,
  searchFooterRow,
  searchRows,
  searchScope,
  sessionActivityLine,
  sessionMetaTrailing,
  sessionRowState,
  sessionStatusWord,
  sidebarRows,
  snippetSegments,
  startSearch,
  taskAffordance,
  taskDetailLine,
  taskTokensLabel,
  taskTokensSpoken,
  treeRowMeta,
  unreadRowSessionIds,
  type SidebarGroupRow,
  type SidebarHitRow,
  type SidebarHitSessionRow,
  type SidebarSearch,
  type SidebarSessionRow,
  type SidebarTaskRow,
  type SidebarState,
} from '../src/sidebar/model.js';

const NOW = Date.parse('2026-08-12T15:00:00.000Z');
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

function iso(msAgo: number): string {
  return new Date(NOW - msAgo).toISOString();
}

/**
 * A timestamp on NOW's local calendar day, or one `dayOffset` away from it.
 * The Today scope asks a local-calendar question, so its boundary cases have
 * to be built in local terms rather than as UTC offsets from NOW.
 */
function localIso(dayOffset: number, hours: number, minutes: number): string {
  const anchor = new Date(NOW);
  return new Date(
    anchor.getFullYear(),
    anchor.getMonth(),
    anchor.getDate() + dayOffset,
    hours,
    minutes,
  ).toISOString();
}

/** Days old, which is the age the auto-archive rule also wants to see. */
function older(sessionId: string, overrides: Partial<Session> = {}): Session {
  return session(sessionId, { lastActivityAt: iso(3 * DAY_MS), ...overrides });
}

function session(sessionId: string, overrides: Partial<Session> = {}): Session {
  const rootPath = overrides.project?.rootPath ?? '/repos/alpha';
  return {
    project: { rootPath, name: rootPath.split('/').pop() ?? rootPath },
    title: `session ${sessionId}`,
    status: 'running',
    liveness: 'live',
    lastActivityAt: iso(5 * MINUTE_MS),
    transcriptPath: `/transcripts/${sessionId}.jsonl`,
    sessionId,
    ...overrides,
  };
}

/** A session the auto-archive heuristic takes: trivial, unchanged, and old. */
function archivable(sessionId: string): Session {
  return session(sessionId, {
    status: 'done',
    turnCount: 1,
    assistantTurnCount: 1,
    diffStat: { added: 0, removed: 0, files: 0 },
    lastActivityAt: iso(4 * DAY_MS),
  });
}

function task(overrides: Partial<TaskSummary> & { taskId: string }): TaskSummary {
  return {
    kind: 'subagent',
    label: 'map v1 call sites',
    state: 'running',
    ...overrides,
  };
}

/** A row the daemon derived from a sidecar: closed, no metrics, no handle. */
function cold(overrides: Partial<TaskSummary> & { taskId: string }): TaskSummary {
  return task({
    label: 'map the store',
    state: 'closed',
    origin: 'transcript',
    agentType: 'Explore',
    ...overrides,
  });
}

function state(overrides: Partial<SidebarState> = {}): SidebarState {
  return { ...initialSidebarState, status: undefined, ...overrides };
}

function tasks(rows: readonly ReturnType<typeof sidebarRows>[number][]): SidebarTaskRow[] {
  return rows.filter((r): r is SidebarTaskRow => r.kind === 'task');
}

/** The expansion map with the given rows open, which is what a click leaves. */
function opened(...rowIds: string[]): Map<string, boolean> {
  return new Map(rowIds.map((id) => [id, true]));
}

function groups(rows: readonly ReturnType<typeof sidebarRows>[number][]): SidebarGroupRow[] {
  return rows.filter((r): r is SidebarGroupRow => r.kind === 'group');
}

function sessions(rows: readonly ReturnType<typeof sidebarRows>[number][]): SidebarSessionRow[] {
  return rows.filter((r): r is SidebarSessionRow => r.kind === 'session');
}

describe('applySidebarMessage', () => {
  it('starts out saying it is connecting, so the view is never blank', () => {
    expect(initialSidebarState.status).toBe('Connecting to daemon…');
    expect(sidebarRows(initialSidebarState, NOW)).toEqual([
      { kind: 'message', id: 'status', text: 'Connecting to daemon…' },
    ]);
  });

  it('takes the session list and clears the standing status', () => {
    const next = applySidebarMessage(initialSidebarState, {
      type: 'sessions',
      sessions: [session('a')],
    });
    expect(next.status).toBeUndefined();
    expect(next.sessions.map((s) => s.sessionId)).toEqual(['a']);
  });

  it('appends an unknown session on upsert and replaces a known one in place', () => {
    const listed = state({ sessions: [session('a'), session('b')] });
    const added = applySidebarMessage(listed, { type: 'sessionUpsert', session: session('c') });
    expect(added.sessions.map((s) => s.sessionId)).toEqual(['a', 'b', 'c']);

    const replaced = applySidebarMessage(added, {
      type: 'sessionUpsert',
      session: session('b', { status: 'needs-input' }),
    });
    expect(replaced.sessions.map((s) => s.sessionId)).toEqual(['a', 'b', 'c']);
    expect(replaced.sessions[1].status).toBe('needs-input');
  });

  it('leaves a standing status in place when an upsert arrives under it', () => {
    const connecting = applySidebarMessage(initialSidebarState, {
      type: 'sessionUpsert',
      session: session('a'),
    });
    expect(connecting.status).toBe('Connecting to daemon…');
    expect(connecting.sessions).toHaveLength(1);
  });

  it('never mutates the state it is given', () => {
    const before = state({ sessions: [session('a')] });
    const snapshot = before.sessions;
    applySidebarMessage(before, { type: 'sessionUpsert', session: session('b') });
    applySidebarMessage(before, { type: 'sessions', sessions: [] });
    expect(before.sessions).toBe(snapshot);
    expect(before.sessions).toHaveLength(1);
  });

  it('returns a fresh state object for every message, even one that changes nothing', () => {
    // The view re-renders on a new state object and on nothing else: useReducer
    // bails out on an identical reference, and Sidebar's useMemo recomputes the
    // rows only when one of its inputs changes. The host re-pushes arrays it
    // already holds — the same `sessions` array on every catch-up, the same
    // pinned ids after a no-op edit — so folding one of those must still
    // produce a new object, or the push is silently dropped. The rows' elapsed
    // times do not ride on this: the view refreshes its clock from the message
    // itself, which is separate state.
    const before = state({
      sessions: [session('a')],
      pinnedSessionIds: ['a'],
      scope: 'workspace',
      workspaceRoots: ['/repos/alpha'],
    });
    const unchanged: SidebarHostMessage[] = [
      { type: 'sessions', sessions: before.sessions },
      { type: 'sessionUpsert', session: before.sessions[0] },
      { type: 'pinned', sessionIds: before.pinnedSessionIds },
      { type: 'scope', scope: before.scope },
      { type: 'workspaceRoots', roots: before.workspaceRoots },
      { type: 'status', text: 'Reconnecting to daemon…' },
    ];
    for (const message of unchanged) {
      expect(applySidebarMessage(before, message), message.type).not.toBe(before);
    }
  });

  it('takes pins, scope and workspace roots', () => {
    let next = applySidebarMessage(state(), { type: 'pinned', sessionIds: ['a'] });
    next = applySidebarMessage(next, { type: 'scope', scope: 'workspace' });
    next = applySidebarMessage(next, { type: 'workspaceRoots', roots: ['/repos/alpha'] });
    expect(next.pinnedSessionIds).toEqual(['a']);
    expect(next.scope).toBe('workspace');
    expect(next.workspaceRoots).toEqual(['/repos/alpha']);
  });

  it('takes a status that stands in for the list', () => {
    const next = applySidebarMessage(state({ sessions: [session('a')] }), {
      type: 'status',
      text: 'Reconnecting to daemon…',
    });
    expect(next.status).toBe('Reconnecting to daemon…');
    expect(sidebarRows(next, NOW)).toEqual([
      { kind: 'message', id: 'status', text: 'Reconnecting to daemon…' },
    ]);
  });
});

describe('session row state', () => {
  it('reads the row state and its status word off the session status', () => {
    expect(sessionRowState(session('a', { status: 'running' }))).toBe('running');
    expect(sessionStatusWord(session('a', { status: 'needs-input' }))).toBe('needs you');
    expect(sessionStatusWord(session('a', { status: 'done' }))).toBe('done');
    expect(sessionStatusWord(session('a', { status: 'error' }))).toBe('failed');
    expect(sessionStatusWord(session('a', { status: 'idle' }))).toBe('idle');
  });

  it('falls back to activity.kind when the status itself says nothing', () => {
    const unknown = session('a', { status: 'unknown' });
    expect(sessionRowState(unknown)).toBe('unknown');
    expect(sessionStatusWord(unknown)).toBe('status unknown');

    const described = session('a', {
      status: 'unknown',
      activity: { summary: 'editing src/a.ts', kind: 'running' },
    });
    expect(sessionRowState(described)).toBe('running');
    expect(sessionStatusWord(described)).toBe('running');
    expect(sessionRowState(session('a', { status: 'unknown', activity: { summary: 'x', kind: 'result' } }))).toBe(
      'done',
    );
  });

  it('says "no tasks" only for an idle session whose runner reported none', () => {
    // Absent tasks mean no runner is attached, which makes the count unknown
    // rather than zero; an empty array is a runner saying there is nothing.
    expect(sessionStatusWord(session('a', { status: 'idle' }))).toBe('idle');
    expect(sessionStatusWord(session('a', { status: 'idle', tasks: [] }))).toBe('idle · no tasks');
  });

  it('keeps the plain word for a session that is not idle, whatever its tasks say', () => {
    expect(sessionStatusWord(session('a', { status: 'done', tasks: [] }))).toBe('done');
    expect(
      sessionStatusWord(
        session('a', {
          status: 'idle',
          tasks: [
            {
              taskId: 't1',
              kind: 'subagent',
              state: 'running',
              title: 'Map v1 call sites',
              startedAt: iso(MINUTE_MS),
            },
          ],
        }),
      ),
    ).toBe('idle');
  });

  it('lets the session status win over an activity kind that disagrees', () => {
    const settled = session('a', {
      status: 'done',
      activity: { summary: 'editing src/a.ts', kind: 'running' },
    });
    expect(sessionRowState(settled)).toBe('done');
  });
});

describe('sessionActivityLine', () => {
  it('gives a running session its path line, truncated head-first when drawn', () => {
    const line = sessionActivityLine(
      session('a', { activity: { summary: 'editing packages/protocol/src/decode.ts', kind: 'running' } }),
    );
    expect(line).toEqual({
      text: 'editing packages/protocol/src/decode.ts',
      style: 'running',
      kind: 'running',
    });
  });

  it('gives a waiting session what it is waiting for, as prose', () => {
    const line = sessionActivityLine(
      session('a', {
        status: 'needs-input',
        activity: { summary: 'approve 3 file edits · waiting 4m', kind: 'needs-input' },
      }),
    );
    expect(line).toEqual({
      text: 'approve 3 file edits · waiting 4m',
      style: 'needs-you',
      kind: 'needs-input',
    });
  });

  it('falls back to the blocking need when the daemon composed no sentence', () => {
    const line = sessionActivityLine(session('a', { status: 'needs-input', needs: 'approve edit' }));
    // The daemon composed nothing, so there is no kind to carry either: the
    // line is the thing the session is waiting to be told.
    expect(line).toEqual({ text: 'approve edit', style: 'needs-you', kind: 'needs-input' });
  });

  it('carries the kind the daemon reported, which the row state does not say', () => {
    // A running row can hold a phrase the daemon marked as a result. The line
    // is styled as the row is, and the kind travels beside it for the glyph.
    const line = sessionActivityLine(
      session('a', { status: 'running', activity: { summary: 'tests passed', kind: 'result' } }),
    );
    expect(line).toEqual({ text: 'tests passed', style: 'running', kind: 'result' });
  });

  it('leaves settled sessions two lines tall', () => {
    expect(sessionActivityLine(session('a', { status: 'done' }))).toBeUndefined();
    expect(sessionActivityLine(session('a', { status: 'idle' }))).toBeUndefined();
    expect(sessionActivityLine(session('a', { status: 'running' }))).toBeUndefined();
  });
});

describe('sessionMetaTrailing', () => {
  it('names the worktree only where the branch chip does not already show it', () => {
    // No branch, so the chip itself falls back to the worktree's own name and
    // the meta line has nothing left to add.
    expect(
      sessionMetaTrailing(
        session('a', { worktreePath: '/repos/wt/rpc-2', repoRootPath: '/repos/alpha' }),
      ),
    ).toEqual([]);
    // A worktree whose branch was renamed: two different names, both drawn.
    expect(
      sessionMetaTrailing(
        session('a', {
          worktreePath: '/repos/wt/rpc-2',
          repoRootPath: '/repos/alpha',
          gitBranch: 'rpc-3',
        }),
      ),
    ).toEqual(['rpc-2']);
    // The usual case: the worktree was made branch-named, so the chip beside it
    // already says "rpc-2" and the meta line says nothing. What is left to say —
    // that this is a worktree at all — is said by the chip's glyph.
    expect(
      sessionMetaTrailing(
        session('a', {
          worktreePath: '/repos/wt/rpc-2',
          repoRootPath: '/repos/alpha',
          gitBranch: 'rpc-2',
        }),
      ),
    ).toEqual([]);
  });

  it('renders the diff stat with a typographic minus, and drops an empty one', () => {
    expect(sessionMetaTrailing(session('a', { diffStat: { added: 312, removed: 44, files: 7 } }))).toEqual([
      '+312 −44',
    ]);
    expect(
      sessionMetaTrailing(session('a', { diffStat: { added: 0, removed: 0, files: 0 } })),
    ).toEqual([]);
  });

  it('carries both facts when a worktree names something the chip does not', () => {
    expect(
      sessionMetaTrailing(
        session('a', {
          worktreePath: '/repos/wt/scratch',
          repoRootPath: '/repos/alpha',
          gitBranch: 'rpc-2',
          diffStat: { added: 12, removed: 3, files: 2 },
        }),
      ),
    ).toEqual(['scratch', '+12 −3']);
  });
});

describe('sidebarRows', () => {
  it('renders a project group over its sessions, with a path and a count pill', () => {
    // Workspace scope, not All: this is about the group/session nesting
    // itself, not the All-scope time subgroups a project's sessions also
    // split into (B-sidebar-time-subgroups), which is its own describe block.
    const rows = sidebarRows(state({ scope: 'workspace', sessions: [older('a'), older('b')] }), NOW);
    expect(rows.map((r) => r.kind)).toEqual(['group', 'session', 'session']);
    expect(rows[0]).toMatchObject({
      id: 'project:/repos/alpha',
      label: 'alpha',
      variant: 'project',
      subtext: '/repos/alpha',
      subtextIsRollup: false,
      count: 2,
      collapsed: false,
      collapsible: true,
      sessionIds: ['a', 'b'],
    });
    expect(rows[1]).toMatchObject({ sessionId: 'a', title: 'session a' });
  });

  it('carries no sessionIds on the Pinned, Archived or hidden-project groups', () => {
    // The bulk-archive control only ever appears on a project header, so
    // only that variant needs its group's session ids at hand.
    const rows = sidebarRows(
      state({
        scope: 'workspace',
        workspaceRoots: ['/repos/alpha'],
        sessions: [
          older('a'),
          older('b', { project: { rootPath: '/repos/beta', name: 'beta' } }),
          archivable('stale'),
        ],
        pinnedSessionIds: ['a'],
      }),
      NOW,
    );
    for (const g of groups(rows)) {
      if (g.variant === 'project') continue;
      expect(g.sessionIds).toEqual([]);
    }
    expect(groups(rows).some((g) => g.variant === 'other')).toBe(true);
  });

  it('shapes a session row into its three lines', () => {
    const rows = sidebarRows(
      state({
        sessions: [
          session('a', {
            gitBranch: 'rpc-2',
            worktreePath: '/repos/wt/rpc-2',
            repoRootPath: '/repos/alpha',
            lastActivityAt: iso(2 * MINUTE_MS),
            activity: { summary: 'editing packages/protocol/src/decode.ts', kind: 'running' },
          }),
        ],
      }),
      NOW,
    );
    expect(sessions(rows)[0]).toMatchObject({
      state: 'running',
      statusWord: 'running',
      time: '2m',
      branch: 'rpc-2',
      // The worktree is branch-named, so its name is already on the chip and
      // the meta line spends nothing on saying it again.
      trailing: [],
      isWorktree: true,
      activity: { text: 'editing packages/protocol/src/decode.ts', style: 'running' },
      hasChildren: false,
    });
  });

  it('drops the lines a session has nothing to say on from its tooltip', () => {
    // An idle session with no branch, no worktree, no diff and no activity: the
    // tooltip is the facts that exist. The runner and auth lines are always in
    // hand — absent provider reads as Claude, absent activeProfileId reads as
    // the local CLI's own credentials. Model and permission mode remain
    // absent, while context explicitly says it is unavailable.
    const rows = sidebarRows(
      state({ sessions: [session('a', { status: 'idle', tasks: [] })] }),
      NOW,
    );
    expect(sessions(rows)[0].tooltip).toBe(
      [
        'session a',
        'idle · no tasks · 5m',
        '/repos/alpha',
        'id a',
        'runner Claude',
        'auth local CLI credentials',
        'context unavailable',
      ].join('\n'),
    );
  });

  it('names the runner, model, auth, context and permission mode on the tooltip when known', () => {
    const rows = sidebarRows(
      state({
        sessions: [
          session('a', {
            status: 'idle',
            tasks: [],
            provider: 'codex',
            model: 'gpt-5-codex',
            permissionMode: 'acceptEdits',
            activeProfileId: 'openrouter-fallback',
            contextUsage: { usedTokens: 12_000, maxTokens: 200_000 },
          }),
        ],
      }),
      NOW,
    );
    expect(sessions(rows)[0].tooltip).toBe(
      [
        'session a',
        'idle · no tasks · 5m',
        '/repos/alpha',
        'id a',
        'runner Codex',
        'model gpt-5-codex',
        'auth openrouter-fallback',
        'mode acceptEdits',
        'context 12k / 200k · 6%',
      ].join('\n'),
    );
  });

  it('reads a session with no provider as Claude, and one with no fallback chain as the local CLI', () => {
    const rows = sidebarRows(
      state({ sessions: [session('a', { status: 'idle', tasks: [] })] }),
      NOW,
    );
    const tooltip = sessions(rows)[0].tooltip;
    expect(tooltip).toContain('runner Claude');
    expect(tooltip).toContain('auth local CLI credentials');
    expect(tooltip).not.toContain('model ');
    expect(tooltip).not.toContain('mode ');
    expect(tooltip).toContain('context unavailable');
  });

  it('shapes the needs-you variant', () => {
    const rows = sidebarRows(
      state({
        sessions: [
          session('a', {
            status: 'needs-input',
            activity: { summary: 'approve 3 file edits · waiting 4m', kind: 'needs-input' },
          }),
        ],
      }),
      NOW,
    );
    expect(sessions(rows)[0]).toMatchObject({
      state: 'needs-you',
      statusWord: 'needs you',
      activity: { text: 'approve 3 file edits · waiting 4m', style: 'needs-you' },
    });
  });

  it('carries the runner’s failure text onto the row, and nothing when there is none', () => {
    const failed = sessions(
      sidebarRows(
        state({ sessions: [session('a', { status: 'error', statusDetail: 'spawn claude ENOENT' })] }),
        NOW,
      ),
    )[0];
    expect(failed.statusDetail).toBe('spawn claude ENOENT');
    expect(failed.accessibleName).toContain('error: spawn claude ENOENT');

    const fine = sessions(sidebarRows(state({ sessions: [session('b')] }), NOW))[0];
    expect(fine.statusDetail).toBeUndefined();
    expect(fine.accessibleName).not.toContain('error');
  });

  it('treats failure text of nothing but whitespace as none, and folds the rest onto one line', () => {
    const blank = sessions(
      sidebarRows(state({ sessions: [session('a', { status: 'error', statusDetail: '  \n ' })] }), NOW),
    )[0];
    expect(blank.statusDetail).toBeUndefined();

    // A runner's message can arrive with its own line breaks; the row is a
    // tooltip and a name, both of which want it as one run of prose.
    const wrapped = sessions(
      sidebarRows(
        state({
          sessions: [session('a', { status: 'error', statusDetail: 'spawn claude ENOENT\n  at run()' })],
        }),
        NOW,
      ),
    )[0];
    expect(wrapped.statusDetail).toBe('spawn claude ENOENT at run()');
  });

  it('marks a session with delegated work so the twisty gutter can say so', () => {
    const withTasks = session('a', {
      tasks: [
        {
          taskId: 't1',
          kind: 'subagent',
          state: 'running',
          title: 'Map v1 call sites',
          startedAt: iso(MINUTE_MS),
        },
      ],
    });
    expect(sessions(sidebarRows(state({ sessions: [withTasks] }), NOW))[0].hasChildren).toBe(true);
    expect(sessions(sidebarRows(state({ sessions: [session('b')] }), NOW))[0].hasChildren).toBe(
      false,
    );
  });

  it('gives rows of the same session under two groups ids of their own', () => {
    // Workspace scope keeps session b directly under its project row, so its
    // id is the one this asserts rather than a time-subgroup-nested one.
    const rows = sidebarRows(
      state({ scope: 'workspace', sessions: [session('a'), session('b')], pinnedSessionIds: ['a'] }),
      NOW,
    );
    const ids = rows.map((r) => r.id);
    expect(ids).toContain('group:pinned/a');
    expect(ids).toContain('project:/repos/alpha/b');
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('marks pinned rows and heads them with the Pinned group', () => {
    const rows = sidebarRows(
      state({ sessions: [session('a'), session('b')], pinnedSessionIds: ['a'] }),
      NOW,
    );
    expect(rows[0]).toMatchObject({ kind: 'group', label: 'Pinned', variant: 'pinned', count: 1 });
    expect(rows[1]).toMatchObject({ kind: 'session', sessionId: 'a', pinned: true });
    expect(sessions(rows).find((r) => r.sessionId === 'b')).toMatchObject({ pinned: false });
  });

  it('groups by project, most recently active project first', () => {
    const rows = sidebarRows(
      state({
        scope: 'workspace',
        sessions: [
          older('a', { project: { rootPath: '/repos/alpha', name: 'alpha' } }),
          older('b', {
            project: { rootPath: '/repos/beta', name: 'beta' },
            lastActivityAt: iso(2 * DAY_MS),
          }),
        ],
      }),
      NOW,
    );
    expect(groups(rows).map((r) => r.label)).toEqual(['beta', 'alpha']);
  });

  it('lists a session once, under its project, with no Today group above it', () => {
    // Mock 4a groups by project alone. Today used to list the same session a
    // second time, and the project order already carries the recency it was
    // there for, so the sidebar drops it: one session, one row. Workspace
    // scope, so this legacy "Today" group is not confused with the unrelated
    // Today time subgroup the All scope nests under a project header
    // (B-sidebar-time-subgroups).
    const rows = sidebarRows(
      state({ scope: 'workspace', sessions: [session('a', { lastActivityAt: iso(MINUTE_MS) })] }),
      NOW,
    );
    expect(groups(rows).map((r) => r.label)).toEqual(['alpha']);
    expect(sessions(rows).map((r) => r.id)).toEqual(['project:/repos/alpha/a']);
  });

  it('closes the list with the Archived bucket, shut until it is asked for', () => {
    const rows = sidebarRows(
      state({ scope: 'workspace', sessions: [older('a'), archivable('stale')] }),
      NOW,
    );
    const archive = groups(rows).find((r) => r.id === 'group:archived');
    expect(archive).toMatchObject({
      label: 'Archived',
      variant: 'archived',
      count: 1,
      collapsed: true,
      collapsible: true,
    });
    expect(sessions(rows).map((r) => r.sessionId)).toEqual(['a']);
  });

  it('reveals the archived sessions once the bucket is opened', () => {
    const rows = sidebarRows(
      state({ scope: 'workspace', sessions: [older('a'), archivable('stale')] }),
      NOW,
      new Map([['group:archived', true]]),
    );
    expect(groups(rows).find((r) => r.id === 'group:archived')?.collapsed).toBe(false);
    expect(sessions(rows).map((r) => r.sessionId)).toEqual(['a', 'stale']);
  });

  it('hides a collapsed project group’s sessions and rolls up what waits behind it', () => {
    const rows = sidebarRows(
      state({ sessions: [older('a'), older('b', { status: 'needs-input' })] }),
      NOW,
      new Map([['project:/repos/alpha', false]]),
    );
    expect(sessions(rows)).toEqual([]);
    expect(groups(rows)[0]).toMatchObject({
      collapsed: true,
      subtext: '1 needs you',
      subtextIsRollup: true,
      count: 2,
    });
  });

  it('shows the path again, not a rollup, once the group is open', () => {
    const rows = sidebarRows(
      state({ sessions: [older('a', { status: 'needs-input' })] }),
      NOW,
    );
    expect(groups(rows)[0]).toMatchObject({
      collapsed: false,
      subtext: '/repos/alpha',
      subtextIsRollup: false,
    });
  });

  it('renders a footer row for a project the scope hid entirely', () => {
    const rows = sidebarRows(
      state({
        scope: 'workspace',
        workspaceRoots: ['/repos/alpha'],
        sessions: [
          session('a'),
          session('b', { project: { rootPath: '/repos/beta', name: 'beta' } }),
        ],
      }),
      NOW,
    );
    expect(rows.find((r) => r.id === 'other:/repos/beta')).toMatchObject({
      kind: 'group',
      label: 'beta',
      variant: 'other',
      subtext: '1 hidden',
      count: 1,
      // Its sessions are the ones the filter is holding back, so there is
      // nothing behind the row to open.
      collapsible: false,
      collapsed: false,
    });
  });

  it('rolls the needs-you count into the footer of a project the scope hid', () => {
    const rows = sidebarRows(
      state({
        scope: 'workspace',
        workspaceRoots: ['/repos/alpha'],
        sessions: [
          session('a'),
          session('b', {
            project: { rootPath: '/repos/beta', name: 'beta' },
            status: 'needs-input',
          }),
          session('c', { project: { rootPath: '/repos/beta', name: 'beta' } }),
        ],
      }),
      NOW,
    );
    expect(rows.find((r) => r.id === 'other:/repos/beta')).toMatchObject({
      kind: 'group',
      label: 'beta',
      subtext: '2 hidden · 1 needs you',
      subtextIsRollup: true,
      count: 2,
    });
  });

  it('says so when the scope hid every session, rather than rendering nothing', () => {
    const rows = sidebarRows(
      state({ scope: 'active', sessions: [session('a', { status: 'done' })] }),
      NOW,
    );
    expect(rows[0]).toMatchObject({ kind: 'message' });
    expect(rows[0].kind === 'message' && rows[0].text).toContain('hidden by the Active filter');
  });

  it('offers an empty state when the daemon has no sessions to report', () => {
    // A webview view gets no viewsWelcome contribution, so an empty list with
    // nothing in it reads as a broken panel.
    expect(sidebarRows(state(), NOW)).toEqual([
      {
        kind: 'message',
        id: 'empty',
        text: 'No agent sessions yet.',
        hint: 'Run "SessionPlane: New Session" to start one.',
      },
    ]);
  });

  it('tells the two empty states apart, so the answer offered is the right one', () => {
    const nothing = sidebarRows(state(), NOW);
    const hidden = sidebarRows(
      state({ scope: 'active', sessions: [session('a', { status: 'done' })] }),
      NOW,
    );
    expect(nothing[0].kind === 'message' && nothing[0].hint).toContain('New Session');
    expect(hidden[0].kind === 'message' && hidden[0].text).toContain('hidden by the Active filter');
  });
});

describe('time subgroups (B-sidebar-time-subgroups)', () => {
  // NOW is a Wednesday, so a session 3 days old falls before that week's
  // Monday and lands in This month rather than This week — bucketOf below
  // reads the bucket off the same rule the row builder uses, rather than
  // hand-computing the boundary again here.
  const recent = 'a';
  const old = 'b';

  function twoBuckets(overrides: Partial<SidebarState> = {}): SidebarState {
    return state({
      sessions: [session(recent), older(old)],
      ...overrides,
    });
  }

  function bucketOf(s: Session): string {
    return TIME_BUCKET_LABELS[sessionTimeBucket(s, NOW)];
  }

  it('splits a project’s sessions into time subgroups only under the All scope', () => {
    const all = sidebarRows(twoBuckets({ scope: 'all' }), NOW);
    const allLabels = groups(all)
      .filter((g) => g.variant === 'time')
      .map((g) => g.label);
    expect(allLabels).toEqual([bucketOf(session(recent)), bucketOf(older(old))]);

    for (const scope of ['active', 'today', 'workspace'] as const) {
      const rows = sidebarRows(twoBuckets({ scope }), NOW);
      expect(groups(rows).some((g) => g.variant === 'time')).toBe(false);
    }
  });

  it('opens the Today subgroup by default and leaves the rest collapsed', () => {
    const rows = sidebarRows(twoBuckets(), NOW);
    const today = groups(rows).find((g) => g.variant === 'time' && g.label === 'Today');
    const other = groups(rows).find(
      (g) => g.variant === 'time' && g.label === bucketOf(older(old)),
    );
    expect(today).toMatchObject({ collapsed: false });
    expect(other).toMatchObject({ collapsed: true });
    // The collapsed bucket's own session is not on screen until it opens.
    expect(sessions(rows).map((r) => r.sessionId)).toEqual([recent]);
  });

  it('emits no row at all for a bucket with nothing in it', () => {
    const rows = sidebarRows(state({ sessions: [session(recent)] }), NOW);
    const timeGroups = groups(rows).filter((g) => g.variant === 'time');
    expect(timeGroups).toHaveLength(1);
    expect(timeGroups[0].label).toBe('Today');
  });

  it('gives a session a unique row id per bucket, even across two sessions of the same age', () => {
    const rows = sidebarRows(
      state({ sessions: [session('a'), session('b'), older('c'), older('d')] }),
      NOW,
    );
    const ids = sessions(rows).map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('lets a user toggle override the Today-open, rest-closed default', () => {
    const todayRowId = 'project:/repos/alpha/time:today';
    const monthRowId = 'project:/repos/alpha/time:this-month';
    // Today closed by the user, the older bucket opened by the user: both the
    // opposite of what defaultExpanded alone would give.
    const rows = sidebarRows(
      twoBuckets(),
      NOW,
      new Map([
        [todayRowId, false],
        [monthRowId, true],
      ]),
    );
    const today = groups(rows).find((g) => g.id === todayRowId);
    const month = groups(rows).find((g) => g.id === monthRowId);
    expect(today).toMatchObject({ collapsed: true });
    expect(month).toMatchObject({ collapsed: false });
    expect(sessions(rows).map((r) => r.sessionId)).toEqual([old]);
  });

  it('expand-all opens a bucket even inside a project the user left collapsed', () => {
    const collapsedProject = new Map([['project:/repos/alpha', false]]);
    const before = sidebarRows(twoBuckets(), NOW, collapsedProject);
    // Nothing from alpha is on screen to expand-all from: the project itself
    // is shut, so its buckets have no rows in `before` either.
    expect(groups(before).filter((g) => g.variant === 'time')).toEqual([]);

    const expansion = allExpanded(before, twoBuckets().sessions, true, NOW);
    const after = sidebarRows(twoBuckets(), NOW, expansion);
    expect(groups(after).find((g) => g.id === 'project:/repos/alpha')).toMatchObject({
      collapsed: false,
    });
    const monthRowId = 'project:/repos/alpha/time:this-month';
    expect(groups(after).find((g) => g.id === monthRowId)).toMatchObject({ collapsed: false });
    expect(sessions(after).map((r) => r.sessionId).sort()).toEqual([old, recent].sort());
  });

  it('opens only Today by default even when the project root itself contains the bucket infix', () => {
    // A directory literally named `time:machine` is legal on POSIX, and its
    // project row id (`project:/Users/dev/time:machine`) contains the same
    // `/time:` infix a time subgroup's own row id uses. Parsing a row id back
    // apart to find its bucket used to mis-slice a case like this — see
    // TIME_GROUP_ID_INFIX's comment — and default every bucket open instead
    // of just Today. The bucket is now threaded through explicitly rather
    // than recovered from the id, so this project sees the same Today-open,
    // rest-closed default as any other.
    const trickyPath = '/Users/dev/time:machine';
    const trickyProject = { rootPath: trickyPath, name: 'time:machine' };
    const rows = sidebarRows(
      state({
        scope: 'all',
        sessions: [
          session(recent, { project: trickyProject }),
          older(old, { project: trickyProject }),
        ],
      }),
      NOW,
    );
    const timeGroups = groups(rows).filter((g) => g.variant === 'time');
    expect(timeGroups.map((g) => ({ label: g.label, collapsed: g.collapsed }))).toEqual([
      { label: 'Today', collapsed: false },
      { label: bucketOf(older(old)), collapsed: true },
    ]);
    expect(sessions(rows).map((r) => r.sessionId)).toEqual([recent]);
  });
});

describe('search', () => {
  it('matches on the things a session is known by, and keeps the rest out', () => {
    const sessions = [
      session('a', { title: 'Decode the RPC frames' }),
      session('b', { title: 'Something else', gitBranch: 'rpc-2' }),
      session('c', {
        title: 'Third',
        project: { rootPath: '/repos/rpc-tools', name: 'rpc-tools' },
      }),
      session('unrelated', { title: 'Nothing to do with it' }),
    ];
    expect(filterSessions(sessions, 'rpc').map((s) => s.sessionId)).toEqual(['a', 'b', 'c']);
    // The id is searchable because it is what "Copy Session ID" hands out.
    expect(filterSessions(sessions, 'unrelated').map((s) => s.sessionId)).toEqual(['unrelated']);
  });

  it('is case-insensitive, and a blank query matches everything', () => {
    const sessions = [session('a', { title: 'Decode' }), session('b', { title: 'Encode' })];
    expect(filterSessions(sessions, 'DECODE').map((s) => s.sessionId)).toEqual(['a']);
    expect(filterSessions(sessions, '   ')).toHaveLength(2);
    expect(filterSessions(sessions, '')).toHaveLength(2);
  });

  it('shapes the rows against the search, counts and rollups included', () => {
    const rows = sidebarRows(
      state({
        query: 'keep',
        sessions: [
          session('a', { title: 'keep this one' }),
          session('b', { title: 'drop this one' }),
        ],
      }),
      NOW,
    );
    expect(sessions(rows).map((r) => r.sessionId)).toEqual(['a']);
    expect(groups(rows)[0].count).toBe(1);
  });

  it('lists only today under the Today scope, and names the filter when it empties the list', () => {
    const shown = sidebarRows(
      state({
        scope: 'today',
        sessions: [
          session('a', { lastActivityAt: localIso(0, 9, 30) }),
          session('b', { lastActivityAt: localIso(-1, 23, 59) }),
        ],
      }),
      NOW,
    );
    expect(sessions(shown).map((r) => r.sessionId)).toEqual(['a']);

    const empty = sidebarRows(
      state({ scope: 'today', sessions: [session('b', { lastActivityAt: localIso(-1, 9, 30) })] }),
      NOW,
    );
    expect(empty[0].kind === 'message' && empty[0].text).toBe(
      '1 session hidden by the Today filter',
    );
  });

  it('says the search is what emptied the list, not the scope', () => {
    const rows = sidebarRows(state({ query: 'nothing matches this', sessions: [session('a')] }), NOW);
    expect(rows[0].kind === 'message' && rows[0].text).toBe('No sessions match that search.');
  });
});

function hit(overrides: Partial<SearchHit> = {}): SearchHit {
  return {
    sessionId: 'a',
    projectPath: '/repos/alpha',
    sessionTitle: 'session a',
    uuid: 'uuid-1',
    timestamp: iso(5 * MINUTE_MS),
    field: 'assistant',
    snippet: 'the answer is over there',
    ranges: [[4, 6]],
    cursor: '1024',
    score: 1,
    ...overrides,
  };
}

describe('transcript search (B43 increment 3)', () => {
  it('canSearch rejects a blank or whitespace-only query', () => {
    expect(canSearch('')).toBe(false);
    expect(canSearch('   ')).toBe(false);
    expect(canSearch('rpc')).toBe(true);
  });

  it('startSearch begins in the pending phase, trimmed and capped', () => {
    const search = startSearch({ query: '  rpc  ', requestId: 'r1', scope: 'all' });
    expect(search).toMatchObject({
      query: 'rpc',
      requestId: 'r1',
      phase: 'pending',
      scope: 'all',
      fields: {},
      maxHitsPerSession: 5,
    });
  });

  it('startSearch (B43 increment 5) carries the field toggles the request was sent with', () => {
    const search = startSearch({
      query: 'rpc',
      requestId: 'r1',
      scope: 'all',
      fields: { toolOutputs: true, thinking: false },
    });
    expect(search.fields).toEqual({ toolOutputs: true, thinking: false });
  });

  it('applySearchMessage drops an answer for a request no longer being waited on', () => {
    const search = startSearch({ query: 'rpc', requestId: 'r1', scope: 'all' });
    const stale: SidebarHostMessage = {
      type: 'searchResults',
      requestId: 'r0',
      query: 'rpc',
      hits: [hit()],
      stats: { filesScanned: 1, filesTotal: 1, elapsedMs: 5, truncated: false },
    };
    expect(applySearchMessage(search, stale)).toBe(search);
    // Also dropped when no search is open at all — Escape already closed it.
    expect(applySearchMessage(undefined, stale)).toBeUndefined();
  });

  it('applySearchMessage folds a matching result into the results phase', () => {
    const search = startSearch({ query: 'rpc', requestId: 'r1', scope: 'all' });
    const message: SidebarHostMessage = {
      type: 'searchResults',
      requestId: 'r1',
      query: 'rpc',
      hits: [hit()],
      stats: { filesScanned: 2, filesTotal: 2, elapsedMs: 10, truncated: false },
    };
    const next = applySearchMessage(search, message);
    expect(next?.phase).toBe('results');
    expect(next?.hits).toEqual([hit()]);
    expect(next?.stats).toEqual(message.stats);
  });

  it('applySearchMessage folds a matching failure into the error phase', () => {
    const search = startSearch({ query: 'rpc', requestId: 'r1', scope: 'all' });
    const message: SidebarHostMessage = {
      type: 'searchFailed',
      requestId: 'r1',
      query: 'rpc',
      message: 'not connected to the SessionPlane daemon',
    };
    const next = applySearchMessage(search, message);
    expect(next).toMatchObject({ phase: 'error', message: 'not connected to the SessionPlane daemon' });
  });

  it('searchScope resolves Active and This workspace to session ids, and Today to a local midnight', () => {
    const s = state({
      sessions: [
        session('a', { status: 'running', liveness: 'live' }),
        session('b', { status: 'done', liveness: 'live' }),
      ],
      workspaceRoots: ['/repos/alpha'],
    });
    expect(searchScope(s, 'active', NOW)).toEqual({ sessionIds: ['a'] });
    expect(searchScope(s, 'workspace', NOW)).toEqual({ sessionIds: ['a', 'b'] });
    expect(searchScope(s, 'all', NOW)).toBeUndefined();
    const today = searchScope(s, 'today', NOW);
    expect(today?.since).toBeDefined();
    expect(new Date(today?.since as string).getHours()).toBe(0);
  });

  it('searchScope sends no scope for This workspace when no folder is open', () => {
    const s = state({ sessions: [session('a')], workspaceRoots: [] });
    expect(searchScope(s, 'workspace', NOW)).toBeUndefined();
  });

  it('snippetSegments splits verbatim text into matched and unmatched runs that rejoin exactly', () => {
    const snippet = 'the answer is over there';
    const segments = snippetSegments(snippet, [[4, 6]]);
    expect(segments.map((s) => s.text).join('')).toBe(snippet);
    expect(segments.filter((s) => s.match).map((s) => s.text)).toEqual(['answer']);
  });

  it('snippetSegments clamps out-of-range offsets and merges overlapping ranges', () => {
    const snippet = 'abcdef';
    const segments = snippetSegments(snippet, [
      [-3, 5],
      [2, 3],
      [4, 100],
    ]);
    expect(segments.map((s) => s.text).join('')).toBe(snippet);
    // Everything from 0 collides into one run since the ranges overlap end to end.
    expect(segments.every((s) => s.match)).toBe(true);
  });

  it('searchRows says a search is running while pending', () => {
    const search = startSearch({ query: 'rpc', requestId: 'r1', scope: 'all' });
    const rows = searchRows(search, NOW);
    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe('message');
    expect(rows[0].kind === 'message' && rows[0].text).toContain('rpc');
  });

  it('searchRows reports the daemon-supplied failure message with isError set', () => {
    const search: SidebarSearch = {
      ...startSearch({ query: 'rpc', requestId: 'r1', scope: 'all' }),
      phase: 'error',
      message: 'not connected to the SessionPlane daemon',
    };
    const rows = searchRows(search, NOW);
    expect(rows[0].kind === 'message' && rows[0].isError).toBe(true);
    expect(rows[0].kind === 'message' && rows[0].hint).toBe('not connected to the SessionPlane daemon');
  });

  it('searchRows groups hits by session, ordered by first appearance (the score order the daemon sent)', () => {
    const search: SidebarSearch = {
      ...startSearch({ query: 'rpc', requestId: 'r1', scope: 'all' }),
      phase: 'results',
      hits: [
        hit({ sessionId: 'b', sessionTitle: 'session b', uuid: 'u1' }),
        hit({ sessionId: 'a', sessionTitle: 'session a', uuid: 'u2' }),
        hit({ sessionId: 'b', sessionTitle: 'session b', uuid: 'u3' }),
      ],
      stats: { filesScanned: 2, filesTotal: 2, elapsedMs: 10, truncated: false },
    };
    const rows = searchRows(search, NOW);
    const hitSessions = rows.filter((r): r is SidebarHitSessionRow => r.kind === 'hit-session');
    expect(hitSessions.map((r) => r.sessionId)).toEqual(['b', 'a']);
    expect(hitSessions[0].hitCount).toBe(2);
    const hitRows = rows.filter((r): r is SidebarHitRow => r.kind === 'hit');
    expect(hitRows).toHaveLength(3);
  });

  it('searchRows notes the per-session cap without inventing a hidden count', () => {
    const search: SidebarSearch = {
      ...startSearch({ query: 'rpc', requestId: 'r1', scope: 'all', maxHitsPerSession: 2 }),
      phase: 'results',
      hits: [
        hit({ sessionId: 'a', uuid: 'u1' }),
        hit({ sessionId: 'a', uuid: 'u2' }),
      ],
      stats: { filesScanned: 1, filesTotal: 1, elapsedMs: 5, truncated: false },
    };
    const rows = searchRows(search, NOW);
    const group = rows.find((r): r is SidebarHitSessionRow => r.kind === 'hit-session');
    expect(group?.capNote).toBe("First 2 shown — this session's 2-match limit");
  });

  it('searchRows shows an empty-results message with an Escape hint when nothing matched', () => {
    const search: SidebarSearch = {
      ...startSearch({ query: 'rpc', requestId: 'r1', scope: 'all' }),
      phase: 'results',
      hits: [],
      stats: { filesScanned: 3, filesTotal: 3, elapsedMs: 5, truncated: false },
    };
    const rows = searchRows(search, NOW);
    expect(rows[0].kind === 'message' && rows[0].text).toContain('No transcript matches');
    expect(rows[0].kind === 'message' && rows[0].hint).toContain('Escape');
  });

  it('searchFooterRow reports the daemon-supplied counts verbatim and flags truncation', () => {
    const search: SidebarSearch = {
      ...startSearch({ query: 'rpc', requestId: 'r1', scope: 'all' }),
      phase: 'results',
      hits: [hit({ sessionId: 'a' }), hit({ sessionId: 'b' })],
      stats: { filesScanned: 40, filesTotal: 200, elapsedMs: 123, truncated: true },
    };
    const footer = searchFooterRow(search);
    expect(footer?.text).toContain('2 hits');
    expect(footer?.text).toContain('2 sessions');
    expect(footer?.text).toContain('40/200 transcripts searched');
    expect(footer?.text).toContain('123 ms');
    expect(footer?.note).toBeDefined();
  });

  it('sidebarRows switches into results mode when state.search is set, ahead of the normal list', () => {
    const search: SidebarSearch = {
      ...startSearch({ query: 'rpc', requestId: 'r1', scope: 'all' }),
      phase: 'results',
      hits: [hit({ sessionId: 'a' })],
      stats: { filesScanned: 1, filesTotal: 1, elapsedMs: 1, truncated: false },
    };
    const rows = sidebarRows(state({ sessions: [session('a')], search }), NOW);
    expect(rows.some((r) => r.kind === 'hit-session')).toBe(true);
    expect(rows.some((r) => r.kind === 'session')).toBe(false);
  });

  it('a status still outranks results mode: a dropped connection leaves neither list on screen', () => {
    const search: SidebarSearch = {
      ...startSearch({ query: 'rpc', requestId: 'r1', scope: 'all' }),
      phase: 'results',
      hits: [hit()],
      stats: { filesScanned: 1, filesTotal: 1, elapsedMs: 1, truncated: false },
    };
    const rows = sidebarRows(
      state({ status: 'Reconnecting…', search, sessions: [session('a')] }),
      NOW,
    );
    expect(rows).toEqual([{ kind: 'message', id: 'status', text: 'Reconnecting…' }]);
  });
});

describe('scope chips', () => {
  it('counts every session behind the chips, whichever one is selected', () => {
    const chips = scopeChips(
      state({
        scope: 'active',
        sessions: [
          session('a', { status: 'running' }),
          session('b', { status: 'needs-input' }),
          session('c', { status: 'done' }),
        ],
      }),
      NOW,
    );
    expect(chips.map((c) => [c.scope, c.label, c.count, c.selected])).toEqual([
      ['active', 'Active', 2, true],
      ['today', 'Today', 3, false],
      // What the workspace chip would count depends on the folders open, which
      // is a different question from the one the other chips answer.
      ['workspace', 'This workspace', undefined, false],
      ['all', 'All', 3, false],
    ]);
  });

  it('counts only sessions last active today behind the Today chip', () => {
    const chips = scopeChips(
      state({
        sessions: [
          session('a', { lastActivityAt: localIso(0, 9, 30) }),
          session('b', { lastActivityAt: localIso(-1, 23, 59) }),
          session('c', { lastActivityAt: localIso(0, 0, 1) }),
        ],
      }),
      NOW,
    );
    expect(chips.find((c) => c.scope === 'today')?.count).toBe(2);
  });

  it('counts the whole list, not the search results', () => {
    const chips = scopeChips(
      state({ query: 'a', sessions: [session('a'), session('b'), session('c')] }),
      NOW,
    );
    expect(chips.find((c) => c.scope === 'all')?.count).toBe(3);
  });
});

describe('tree structure', () => {
  it('gives every row its depth and its place among its siblings', () => {
    // Workspace scope: this is the general parent/level bookkeeping, kept
    // clear of the extra level the All-scope time subgroups add (their own
    // depth is covered separately, in the time subgroups describe block).
    const rows = sidebarRows(
      state({
        scope: 'workspace',
        sessions: [
          session('a'),
          session('b'),
          session('c', { project: { rootPath: '/repos/beta', name: 'beta' } }),
        ],
      }),
      NOW,
    );
    const meta = treeRowMeta(rows);
    const alpha = groups(rows).find((r) => r.label === 'alpha') as SidebarGroupRow;
    expect(meta.get(alpha.id)).toEqual({
      level: 1,
      posinset: 1,
      setsize: 2,
      parentId: undefined,
    });
    const first = sessions(rows)[0];
    expect(meta.get(first.id)).toEqual({
      level: 2,
      posinset: 1,
      setsize: 2,
      parentId: alpha.id,
    });
    // Message rows are not part of the tree and get no place in it.
    expect(meta.size).toBe(rows.filter((r) => r.kind !== 'message').length);
  });
});

describe('nested task rows', () => {
  // Both tasks running: a settled tool run has no row at all (see the
  // active-only tests below), so a fixture meant to nest two visible task
  // rows needs a live one of each kind rather than a settled tool run.
  const busy = (): Session =>
    session('a', {
      liveness: 'attached',
      tasks: [
        task({ taskId: 't1' }),
        task({ taskId: 't2', kind: 'tool-run', label: 'pnpm -r test', state: 'running' }),
      ],
    });

  /** What the one session in a list files its open state under. */
  const sessionRowId = (list: Session[]): string =>
    expansionKey(sessions(sidebarRows(state({ sessions: list }), NOW))[0]) as string;

  it('keeps a session closed until it is asked to open', () => {
    const rows = sidebarRows(state({ sessions: [busy()] }), NOW);
    expect(sessions(rows)[0]).toMatchObject({ hasChildren: true, expanded: false });
    expect(tasks(rows)).toEqual([]);
  });

  it('nests the session own tasks under it once it is open, running work first', () => {
    // Workspace scope, so the session sits directly under its project group
    // rather than inside the All-scope Today time subgroup, keeping this
    // test's row-kind sequence to what it is actually about.
    const list = [busy()];
    const rows = sidebarRows(
      state({ scope: 'workspace', sessions: list }),
      NOW,
      opened(sessionRowId(list)),
    );
    expect(sessions(rows)[0].expanded).toBe(true);
    expect(tasks(rows).map((row) => row.taskId)).toEqual(['t1', 't2']);
    // The rows follow their session rather than being collected at the end.
    expect(rows.map((row) => row.kind)).toEqual(['group', 'session', 'task', 'task']);
  });

  it('shapes a task row from its kind, label and live metrics', () => {
    const list = [
      session('a', {
        liveness: 'attached',
        tasks: [
          task({
            taskId: 't1',
            label: 'map v1 call sites',
            stepCount: 41,
            tokens: 38_400,
            elapsedMs: 80_000,
          }),
        ],
      }),
    ];
    const row = tasks(sidebarRows(state({ sessions: list }), NOW, opened(sessionRowId(list))))[0];
    expect(row).toMatchObject({
      badge: 'SUB',
      title: 'map v1 call sites',
      detail: '41 steps · 1m',
      // B46: the figure has a slot of its own on the title line, so the
      // detail line no longer carries it and the row carries it twice —
      // once abbreviated for the slot, once written out for the reader.
      tokensLabel: '38k tok',
      tokensSpoken: '38,400 tokens',
      state: 'running',
      affordance: 'pulse',
      sessionId: 'a',
      taskId: 't1',
    });
  });

  it('gives a running tool run the stop affordance and a subagent the pulse', () => {
    expect(taskAffordance(task({ taskId: 't1' }))).toBe('pulse');
    expect(taskAffordance(task({ taskId: 't2', kind: 'tool-run' }))).toBe('stop');
    // Nothing to stop and nothing to pulse once the task has settled.
    expect(taskAffordance(task({ taskId: 't3', kind: 'tool-run', state: 'ok' }))).toBe('none');
    expect(taskAffordance(task({ taskId: 't4', state: 'error' }))).toBe('none');
  });

  it('rules a transcript-origin row out of every live affordance on its origin', () => {
    // A row derived from a sidecar has no handle behind it, whatever state it
    // claims: even one that read as running would offer nothing to press.
    expect(taskAffordance(cold({ taskId: 'a1' }))).toBe('none');
    expect(taskAffordance(cold({ taskId: 'a2', kind: 'tool-run' }))).toBe('none');
    expect(taskAffordance(cold({ taskId: 'a3', state: 'running' }))).toBe('none');
  });

  it('builds a cold detail line from what the sidecar holds, not the missing metrics', () => {
    expect(taskDetailLine(cold({ taskId: 'a1' }))).toBe('ended · Explore');
    expect(taskDetailLine(cold({ taskId: 'a2', agentType: undefined }))).toBe('ended');
    // Live fields are skipped outright rather than each falling away on its
    // own absence, so a stray metric on a cold row cannot leak into the line.
    expect(
      taskDetailLine(cold({ taskId: 'a3', stepCount: 41, tokens: 38_400, elapsedMs: 80_000 })),
    ).toBe('ended · Explore');
  });

  it('carries the sidecar identifiers and the read-only flag onto the row', () => {
    const list = [
      session('a', {
        liveness: 'cold',
        tasks: [cold({ taskId: 'a1', toolUseId: 'toolu_1' })],
      }),
    ];
    const row = tasks(sidebarRows(state({ sessions: list }), NOW, opened(sessionRowId(list))))[0];
    expect(row).toMatchObject({
      taskId: 'a1',
      toolUseId: 'toolu_1',
      taskKind: 'subagent',
      state: 'closed',
      readOnly: true,
      affordance: 'none',
    });
  });

  it('marks a row under a session SessionPlane only observes read-only too', () => {
    const list = [
      session('a', {
        liveness: 'observed',
        tasks: [task({ taskId: 't1' })],
      }),
    ];
    const row = tasks(sidebarRows(state({ sessions: list }), NOW, opened(sessionRowId(list))))[0];
    // The runner is somebody else's; nothing here holds a handle on the task.
    expect(row).toMatchObject({ readOnly: true });
  });

  it('leaves a runner row under an attached session drivable', () => {
    const list = [session('a', { liveness: 'attached', tasks: [task({ taskId: 't1' })] })];
    const row = tasks(sidebarRows(state({ sessions: list }), NOW, opened(sessionRowId(list))))[0];
    expect(row).toMatchObject({ readOnly: false, affordance: 'pulse' });
  });

  it('opens a settled task detail line with how it ended, and a running one with what it is doing', () => {
    expect(taskDetailLine(task({ taskId: 't1', state: 'ok', elapsedMs: 3_600_000 }))).toBe(
      'done · 1h',
    );
    expect(taskDetailLine(task({ taskId: 't2', state: 'error' }))).toBe('failed');
    expect(taskDetailLine(task({ taskId: 't3', state: 'stopped' }))).toBe('stopped');
    // A running row says nothing about its state: the pulse and the stop
    // control say it, and the words are the metrics.
    expect(taskDetailLine(task({ taskId: 't4', detail: 'reading model.ts' }))).toBe(
      'reading model.ts',
    );
  });

  it('says nothing for a metric still reported as zero', () => {
    // Every metric on this line counts up from nothing, so a zero is the
    // substrate saying it has not started rather than a fact about the task.
    // A subagent's first progress event carries stepCount 0.
    expect(
      taskDetailLine(task({ taskId: 't1', stepCount: 0, tokens: 0, elapsedMs: 0 })),
    ).toBe('');
    expect(taskDetailLine(task({ taskId: 't2', stepCount: 1, tokens: 0 }))).toBe('1 step');
  });

  it('falls back to the last tool when the substrate reports no detail', () => {
    expect(
      taskDetailLine(task({ taskId: 't1', lastToolName: 'Grep', elapsedMs: 90_000, stepCount: 1 })),
    ).toBe('Grep · 1 step · 1m');
  });

  it('says nothing at all for a task that has only just started', () => {
    expect(taskDetailLine(task({ taskId: 't1' }))).toBe('');
  });

  it('collapses whitespace in a substrate-written detail onto the one line it has', () => {
    expect(taskDetailLine(task({ taskId: 't1', detail: ' reading\n  model.ts ' }))).toBe(
      'reading model.ts',
    );
  });

  it('reads exact token counts in thousands, and small ones as they are', () => {
    expect(taskTokensLabel(task({ taskId: 't1', tokens: 38_400 }))).toBe('38k tok');
    expect(taskTokensLabel(task({ taskId: 't2', tokens: 412 }))).toBe('412 tok');
    // The detail line stopped carrying it when B46 gave it a slot of its own:
    // one row, one place the number appears.
    expect(taskDetailLine(task({ taskId: 't3', tokens: 38_400 }))).toBe('');
  });

  it('writes the token figure out for the channels that are read, not scanned', () => {
    // "38k tok" is a slot-width abbreviation. A tooltip line and a screen
    // reader both have room for the real number, and neither wants to be
    // handed "thirty-eight k tok".
    expect(taskTokensSpoken(task({ taskId: 't1', tokens: 38_400 }))).toBe('38,400 tokens');
    expect(taskTokensSpoken(task({ taskId: 't2', tokens: 412 }))).toBe('412 tokens');
    expect(taskTokensSpoken(task({ taskId: 't3', tokens: 1_216_341 }))).toBe('1,216,341 tokens');
  });

  it('shows nothing rather than a placeholder when no figure was reported', () => {
    // A row derived from a sidecar carries no metrics at all, and the first
    // progress event of a live run reports zero. Neither is a subagent that
    // cost nothing, so neither gets a number — and neither gets a dash, a
    // zero, or an em-dash standing in for one.
    expect(taskTokensLabel(task({ taskId: 't1' }))).toBeUndefined();
    expect(taskTokensLabel(task({ taskId: 't2', tokens: 0 }))).toBeUndefined();
    expect(taskTokensSpoken(cold({ taskId: 'a1' }))).toBeUndefined();
  });

  it('leaves the token slot off a row whose source reported no figure', () => {
    const list = [session('a', { liveness: 'cold', tasks: [cold({ taskId: 'a1' })] })];
    const row = tasks(sidebarRows(state({ sessions: list }), NOW, opened(sessionRowId(list))))[0];
    expect(row.tokensLabel).toBeUndefined();
    expect(row.tokensSpoken).toBeUndefined();
    expect(row.accessibleName).not.toContain('token');
    expect(row.tooltip).not.toContain('token');
  });

  it('keeps the token figure in the words of the name and the tooltip', () => {
    // It left the visible detail line, so the two text-only channels have to
    // pick it up in its new slot or a reader stops hearing it entirely.
    const list = [
      session('a', {
        liveness: 'attached',
        tasks: [task({ taskId: 't1', label: 'map v1 call sites', tokens: 38_400 })],
      }),
    ];
    const row = tasks(sidebarRows(state({ sessions: list }), NOW, opened(sessionRowId(list))))[0];
    expect(row.accessibleName).toContain('38,400 tokens');
    expect(row.tooltip).toContain('38,400 tokens');
    // Composed separately, as B33 established: the tooltip is one fact per
    // line, the name is one phrase.
    expect(row.tooltip.split('\n')).toContain('38,400 tokens');
    expect(row.accessibleName).not.toContain('\n');
  });

  it('tells an attached runner with no tasks apart from a session with no runner', () => {
    // D6: absent means nothing is watching, so the task count is unknown;
    // an empty array means a runner is watching and has nothing to report.
    // Neither draws rows, and neither may draw a chevron onto an empty list.
    const attached = [session('a', { status: 'idle', liveness: 'attached', tasks: [] })];
    const detached = [session('b', { status: 'idle' })];
    const attachedRow = sessions(
      sidebarRows(state({ sessions: attached }), NOW, opened(sessionRowId(attached))),
    )[0];
    const detachedRow = sessions(
      sidebarRows(state({ sessions: detached }), NOW, opened(sessionRowId(detached))),
    )[0];
    expect(attachedRow).toMatchObject({ hasChildren: false, expanded: false });
    expect(detachedRow).toMatchObject({ hasChildren: false, expanded: false });
    expect(attachedRow.statusWord).toBe('idle · no tasks');
    expect(detachedRow.statusWord).toBe('idle');
  });

  it('closes a session whose tasks went away while its rows were showing', () => {
    // The expansion is remembered, but a row with nothing behind it must not
    // claim to be open.
    const list = [busy()];
    const expansion = opened(sessionRowId(list));
    const gone = sessions(
      sidebarRows(state({ sessions: [session('a', { liveness: 'cold' })] }), NOW, expansion),
    )[0];
    expect(gone).toMatchObject({ hasChildren: false, expanded: false });
  });

  it('places a task row a level below its session, counted within it', () => {
    const list = [busy(), session('b')];
    const rows = sidebarRows(state({ scope: 'workspace', sessions: list }), NOW, opened('session:a'));
    const meta = treeRowMeta(rows);
    const parent = sessions(rows).find((row) => row.sessionId === 'a') as SidebarSessionRow;
    expect(meta.get(parent.id)).toMatchObject({ level: 2, posinset: 1, setsize: 2 });
    const taskRows = tasks(rows);
    expect(taskRows).toHaveLength(2);
    expect(meta.get(taskRows[0].id)).toEqual({
      level: 3,
      posinset: 1,
      setsize: 2,
      parentId: parent.id,
    });
    expect(meta.get(taskRows[1].id)).toMatchObject({ level: 3, posinset: 2, setsize: 2 });
  });
});

// A session started in a worktree has the worktree as its own project root —
// that is where it works — and the daemon names the repo behind it. The
// sidebar groups on the repo, so the two land in one group instead of the
// worktree standing up a project of its own beside the repo it came from.
// Nothing in the worktree's path says what it belongs to, which is exactly the
// case for a worktree made outside SessionPlane.
describe('a worktree session listed beside its repo', () => {
  it('sits in the repo’s group, under the repo’s name and path', () => {
    const rows = sidebarRows(
      state({
        sessions: [
          session('in-worktree', {
            project: { rootPath: '/elsewhere/feature-work', name: 'feature-work' },
            repoRootPath: '/repos/alpha',
            worktreePath: '/elsewhere/feature-work',
          }),
          session('in-repo', { project: { rootPath: '/repos/alpha', name: 'alpha' } }),
        ],
      }),
      NOW,
    );
    const projectRows = groups(rows).filter((row) => row.variant === 'project');
    expect(projectRows).toHaveLength(1);
    expect(projectRows[0]).toMatchObject({
      label: 'alpha',
      subtext: '/repos/alpha',
      count: 2,
      projectPath: '/repos/alpha',
    });
    expect(sessions(rows).map((row) => row.sessionId)).toEqual(['in-worktree', 'in-repo']);
    // Both rows hang off that one group, so collapsing it takes both away.
    expect(new Set(sessions(rows).map((row) => row.groupId)).size).toBe(1);
  });

  it('still says which of the two is the worktree', () => {
    const rows = sidebarRows(
      state({
        sessions: [
          session('in-worktree', {
            project: { rootPath: '/elsewhere/feature-work', name: 'feature-work' },
            repoRootPath: '/repos/alpha',
            worktreePath: '/elsewhere/feature-work',
          }),
        ],
      }),
      NOW,
    );
    const row = sessions(rows)[0] as SidebarSessionRow;
    expect(row.isWorktree).toBe(true);
    // The glyph on the chip says it on screen; the word survives in the two
    // composed strings, which is where a reader and the pointer find it.
    expect(row.worktreeLabel).toBe('feature-work');
    expect(row.accessibleName).toContain('worktree feature-work');
    expect(row.tooltip.split('\n')).toContain('worktree feature-work');
  });
});

describe('row facts the native context menu reads', () => {
  it('marks a worktree session and names a project row’s repo', () => {
    const rows = sidebarRows(
      state({
        sessions: [
          session('a', { repoRootPath: '/repos/alpha', worktreePath: '/repos/wt/a' }),
          session('b'),
        ],
      }),
      NOW,
    );
    const rowFor = (id: string): SidebarSessionRow =>
      sessions(rows).find((r) => r.sessionId === id) as SidebarSessionRow;
    expect(rowFor('a').isWorktree).toBe(true);
    expect(rowFor('b').isWorktree).toBe(false);
    expect(groups(rows)[0].projectPath).toBe('/repos/alpha');
  });
});

describe('session removal', () => {
  it('drops the session the host says is gone and leaves the rest', () => {
    const next = applySidebarMessage(
      state({ sessions: [session('a'), session('b')] }),
      { type: 'sessionRemoved', sessionId: 'a' },
    );
    expect(next.sessions.map((s) => s.sessionId)).toEqual(['b']);
  });

  it('ignores a removal for a session it never had', () => {
    const before = state({ sessions: [session('a')] });
    expect(
      applySidebarMessage(before, { type: 'sessionRemoved', sessionId: 'ghost' }).sessions,
    ).toHaveLength(1);
  });
});

describe('read state', () => {
  it('counts unread sessions on a project group and leaves archived ones out', () => {
    const rows = sidebarRows(
      state({
        scope: 'workspace',
        sessions: [
          session('a', { unread: true }),
          session('b', { unread: false }),
          session('c'),
          { ...archivable('d'), unread: true },
        ],
      }),
      NOW,
    );
    const project = groups(rows).find((g) => g.variant === 'project');
    expect(project?.unreadSessionIds).toEqual(['a']);
    const archived = groups(rows).find((g) => g.variant === 'archived');
    expect(archived?.unreadSessionIds).toEqual([]);
  });

  it('carries unread on the row only as the daemon reported it', () => {
    const rows = sidebarRows(
      state({
        scope: 'workspace',
        sessions: [session('a', { unread: true }), session('b', { unread: false }), session('c')],
      }),
      NOW,
    );
    expect(sessions(rows).map((r) => [r.sessionId, r.unread])).toEqual([
      ['a', true],
      ['b', false],
      ['c', undefined],
    ]);
    expect(sessions(rows)[0]?.accessibleName).toContain('Unread');
    expect(sessions(rows)[1]?.accessibleName).not.toContain('Unread');
  });

  it('selects every unread session in the listing once for Mark all read', () => {
    const rows = sidebarRows(
      state({
        scope: 'workspace',
        sessions: [
          session('a', { unread: true }),
          session('b', { unread: false }),
          session('c', { unread: true, project: { rootPath: '/repos/beta', name: 'beta' } }),
        ],
      }),
      NOW,
    );
    expect(unreadRowSessionIds(rows).sort()).toEqual(['a', 'c']);
    expect(unreadRowSessionIds([])).toEqual([]);
  });
});
