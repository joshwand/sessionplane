// Sidebar view state and the flat row list it renders: how host pushes fold
// into the state, and how the shared shaping rules come out as rows. The
// grouping rules themselves are covered against @vsagent/protocol elsewhere;
// what is tested here is the sidebar's own reduction and flattening.

import { describe, expect, it } from 'vitest';

import type { Session, SidebarHostMessage } from '@vsagent/protocol';

import {
  applySidebarMessage,
  initialSidebarState,
  sessionRowDescription,
  sidebarRows,
  type SidebarState,
} from '../src/sidebar/model.js';

const NOW = Date.parse('2026-08-12T15:00:00.000Z');
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

function iso(msAgo: number): string {
  return new Date(NOW - msAgo).toISOString();
}

/** Old enough that the Today group does not also list it. */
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

function state(overrides: Partial<SidebarState> = {}): SidebarState {
  return { ...initialSidebarState, status: undefined, ...overrides };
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
    // The relative times in the rows advance because the host re-pushes the
    // same list on a timer. Nothing about that push differs from the last one,
    // so the only thing that makes the view re-render is a new state object:
    // useReducer bails out on an identical reference, and Sidebar's
    // useMemo([state]) recomputes the rows only when the reference changes.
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

describe('sessionRowDescription', () => {
  it('reads the status word, then how long ago', () => {
    expect(sessionRowDescription(session('a', { status: 'needs-input' }), NOW)).toBe(
      'needs you · 5m',
    );
    expect(sessionRowDescription(session('a', { status: 'error' }), NOW)).toBe('failed · 5m');
  });

  it('drops the status word for a session whose status is unknown', () => {
    expect(sessionRowDescription(session('a', { status: 'unknown' }), NOW)).toBe('5m');
  });
});

describe('sidebarRows', () => {
  it('renders a project heading followed by its sessions', () => {
    const rows = sidebarRows(state({ sessions: [older('a'), older('b')] }), NOW);
    expect(rows.map((r) => r.kind)).toEqual(['heading', 'session', 'session']);
    // The heading reads the shared projectDescription: active count, then total.
    expect(rows[0]).toMatchObject({
      id: 'project:/repos/alpha',
      label: 'alpha',
      description: '2 active · 2',
    });
    expect(rows[1]).toMatchObject({ sessionId: 'a', title: 'session a' });
  });

  it('gives rows of the same session under two groups ids of their own', () => {
    const rows = sidebarRows(
      state({ sessions: [session('a'), session('b')], pinnedSessionIds: ['a'] }),
      NOW,
    );
    const ids = rows.map((r) => r.id);
    expect(ids).toContain('pinned/a');
    expect(ids).toContain('/repos/alpha/b');
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('marks pinned rows and heads them with the Pinned group', () => {
    const rows = sidebarRows(
      state({ sessions: [session('a'), session('b')], pinnedSessionIds: ['a'] }),
      NOW,
    );
    expect(rows[0]).toMatchObject({ kind: 'heading', label: 'Pinned' });
    expect(rows[1]).toMatchObject({ kind: 'session', sessionId: 'a', pinned: true });
    expect(rows.find((r) => r.kind === 'session' && r.sessionId === 'b')).toMatchObject({
      pinned: false,
    });
  });

  it('groups by project, most recently active project first', () => {
    const rows = sidebarRows(
      state({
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
    expect(rows.filter((r) => r.kind === 'heading').map((r) => r.label)).toEqual(['beta', 'alpha']);
  });

  it('lists a session under Today as well as its project, with a row id per copy', () => {
    const rows = sidebarRows(
      state({ sessions: [session('a', { lastActivityAt: iso(MINUTE_MS) })] }),
      NOW,
    );
    expect(rows.filter((r) => r.kind === 'heading').map((r) => r.label)).toEqual([
      'Today',
      'alpha',
    ]);
    expect(rows.filter((r) => r.kind === 'session').map((r) => r.id)).toEqual([
      'today/a',
      '/repos/alpha/a',
    ]);
  });

  it('renders a footer heading for a project the scope hid entirely', () => {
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
      kind: 'heading',
      label: 'beta',
      description: '1 hidden',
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
      kind: 'heading',
      label: 'beta',
      description: '2 hidden · 1 need you',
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

  it('renders nothing at all when the daemon has no sessions to report', () => {
    expect(sidebarRows(state(), NOW)).toEqual([]);
  });
});
