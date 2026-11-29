// Shaping rules behind the sessions view: scope filtering, project grouping,
// the auto-archive heuristic, pinning, and the task rows a session expands
// into. Ported here from the extension's tree.test.ts when the native tree and
// its TreeItem layer were deleted: the rules under test moved into this
// package, and both the extension host and the sidebar webview render from
// them, so the tests live with the rules rather than with either renderer.

import { describe, expect, it } from 'vitest';

import type { Session, TaskSummary } from '@sessionplane/protocol';

import {
  buildSessionTree,
  formatTaskElapsed,
  hasTaskRows,
  isWorktreeSession,
  otherProjectDescription,
  sessionTaskRows,
  sessionTimeBucket,
  shouldAutoArchive,
  taskKindBadge,
  TIME_BUCKET_MONTH,
  TIME_BUCKET_OLDER,
  TIME_BUCKET_TODAY,
  TIME_BUCKET_WEEK,
  TIME_BUCKET_YESTERDAY,
  type BuildTreeOptions,
  type SessionScope,
  type TreeNode,
} from '../src/session-view.js';

const NOW = Date.parse('2026-08-12T15:00:00.000Z');
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

function iso(msAgo: number): string {
  return new Date(NOW - msAgo).toISOString();
}

/**
 * A timestamp on NOW's local calendar day, or one `dayOffset` away from it.
 * "Today" is a local-calendar question, so the boundary cases have to be built
 * in local terms rather than as UTC offsets from NOW, or the test would pass
 * only in the timezone it was written in.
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

function session(overrides: Partial<Session> & { sessionId: string }): Session {
  const rootPath = overrides.project?.rootPath ?? '/repos/alpha';
  return {
    project: { rootPath, name: rootPath.split('/').pop() ?? rootPath },
    title: `session ${overrides.sessionId}`,
    status: 'done',
    liveness: 'cold',
    lastActivityAt: iso(5 * MINUTE_MS),
    transcriptPath: `/transcripts/${overrides.sessionId}.jsonl`,
    ...overrides,
  };
}

function build(options: Partial<BuildTreeOptions> & { sessions: Session[] }): TreeNode[] {
  return buildSessionTree({
    pinnedSessionIds: [],
    scope: 'all' as SessionScope,
    workspaceRoots: [],
    now: NOW,
    ...options,
  });
}

function groupIds(nodes: TreeNode[]): string[] {
  return nodes.map((node) => {
    switch (node.kind) {
      case 'group':
        return node.id;
      case 'project':
        return `project:${node.project.name}`;
      case 'other-project':
        return `other:${node.project.name}`;
      case 'message':
        return `message:${node.text}`;
      default:
        return node.kind;
    }
  });
}

function sessionIdsIn(nodes: TreeNode[], id: string): string[] {
  const node = nodes.find(
    (n) =>
      (n.kind === 'group' && n.id === id) || (n.kind === 'project' && n.project.name === id),
  );
  if (node === undefined) return [];
  if (node.kind === 'group' || node.kind === 'project') {
    return node.sessions.map((s) => s.sessionId);
  }
  return [];
}

describe('isWorktreeSession', () => {
  it('is true only when the worktree differs from the repo root', () => {
    expect(
      isWorktreeSession(
        session({ sessionId: 'a', repoRootPath: '/repos/alpha', worktreePath: '/repos/alpha/wt' }),
      ),
    ).toBe(true);
    expect(
      isWorktreeSession(
        session({ sessionId: 'a', repoRootPath: '/repos/alpha', worktreePath: '/repos/alpha' }),
      ),
    ).toBe(false);
    expect(isWorktreeSession(session({ sessionId: 'a' }))).toBe(false);
  });
});

describe('shouldAutoArchive', () => {
  const archivable = {
    sessionId: 'a',
    status: 'done' as const,
    turnCount: 1,
    assistantTurnCount: 1,
    diffStat: { added: 0, removed: 0, files: 0 },
    lastActivityAt: iso(2 * DAY_MS),
  };

  it('archives a short, edit-free session older than a day', () => {
    expect(shouldAutoArchive(session(archivable), NOW)).toBe(true);
  });

  it('never archives when turnCount is absent, however old and edit-free', () => {
    const { turnCount: _turnCount, ...withoutTurns } = archivable;
    expect(shouldAutoArchive(session(withoutTurns), NOW)).toBe(false);
  });

  it('never archives when assistantTurnCount is absent, as an older daemon proves nothing', () => {
    const { assistantTurnCount: _count, ...withoutReplies } = archivable;
    expect(shouldAutoArchive(session(withoutReplies), NOW)).toBe(false);
    // Neither count present: an older daemon archives nothing at all.
    const { turnCount: _turns, ...withNeither } = withoutReplies;
    expect(shouldAutoArchive(session(withNeither), NOW)).toBe(false);
  });

  it('keeps a slash-command-driven session the assistant worked hard on', () => {
    // The project-b case: one /command invocation, 6 distinct assistant
    // responses. Few human turns alone must never make a session look trivial.
    expect(
      shouldAutoArchive(session({ ...archivable, turnCount: 1, assistantTurnCount: 6 }), NOW),
    ).toBe(false);
    // The threshold itself. Responses are deduplicated by message id, so 2
    // covers a question answered after one tool round-trip and 3 is already a
    // conversation: archived just under the line, kept at it.
    expect(shouldAutoArchive(session({ ...archivable, assistantTurnCount: 2 }), NOW)).toBe(true);
    expect(shouldAutoArchive(session({ ...archivable, assistantTurnCount: 3 }), NOW)).toBe(false);
  });

  it('never archives when diffStat is absent, since nothing proves it made no edits', () => {
    const { diffStat: _diffStat, ...withoutDiff } = archivable;
    expect(shouldAutoArchive(session(withoutDiff), NOW)).toBe(false);
  });

  it('keeps sessions that made edits, took two or more turns, or are recent', () => {
    expect(
      shouldAutoArchive(
        session({ ...archivable, diffStat: { added: 1, removed: 0, files: 1 } }),
        NOW,
      ),
    ).toBe(false);
    expect(shouldAutoArchive(session({ ...archivable, turnCount: 2 }), NOW)).toBe(false);
    expect(
      shouldAutoArchive(session({ ...archivable, lastActivityAt: iso(2 * HOUR_MS) }), NOW),
    ).toBe(false);
  });

  it('keeps a session that is still in play', () => {
    expect(shouldAutoArchive(session({ ...archivable, status: 'needs-input' }), NOW)).toBe(false);
    expect(shouldAutoArchive(session({ ...archivable, status: 'running' }), NOW)).toBe(false);
  });
});

describe('buildSessionTree grouping', () => {
  it('groups by repo root, most recently active project first', () => {
    const nodes = build({
      sessions: [
        session({ sessionId: 'a', lastActivityAt: iso(3 * DAY_MS) }),
        session({
          sessionId: 'b',
          project: { rootPath: '/repos/beta', name: 'beta' },
          lastActivityAt: iso(2 * DAY_MS),
        }),
      ],
    });
    expect(groupIds(nodes)).toEqual(['project:beta', 'project:alpha']);
  });

  it('files a worktree session under its parent repo', () => {
    const nodes = build({
      sessions: [
        session({
          sessionId: 'a',
          project: { rootPath: '/repos/alpha/.claude/worktrees/fix', name: 'fix' },
          repoRootPath: '/repos/alpha',
          worktreePath: '/repos/alpha/.claude/worktrees/fix',
          lastActivityAt: iso(3 * DAY_MS),
        }),
        session({ sessionId: 'b', lastActivityAt: iso(4 * DAY_MS) }),
      ],
    });
    expect(groupIds(nodes)).toEqual(['project:alpha']);
    expect(sessionIdsIn(nodes, 'alpha')).toEqual(['a', 'b']);
  });

  it('counts active sessions per project', () => {
    const nodes = build({
      sessions: [
        session({ sessionId: 'a', status: 'running', lastActivityAt: iso(3 * DAY_MS) }),
        session({ sessionId: 'b', status: 'done', lastActivityAt: iso(4 * DAY_MS) }),
      ],
    });
    const project = nodes.find((n) => n.kind === 'project');
    expect(project?.kind === 'project' && project.activeCount).toBe(1);
  });

  it('lists today’s sessions in Today and again under their project', () => {
    const nodes = build({
      sessions: [
        session({ sessionId: 'a', lastActivityAt: iso(HOUR_MS) }),
        session({ sessionId: 'b', lastActivityAt: iso(5 * DAY_MS) }),
      ],
    });
    expect(groupIds(nodes)).toEqual(['today', 'project:alpha']);
    expect(sessionIdsIn(nodes, 'today')).toEqual(['a']);
    expect(sessionIdsIn(nodes, 'alpha')).toEqual(['a', 'b']);
  });

  it('leaves Today out when the caller asks for project grouping alone', () => {
    // What the sidebar passes: mock 4a groups by project, and the project
    // groups already arrive most-recently-active first.
    const nodes = build({
      sessions: [
        session({ sessionId: 'a', lastActivityAt: iso(HOUR_MS) }),
        session({ sessionId: 'b', lastActivityAt: iso(5 * DAY_MS) }),
      ],
      includeTodayGroup: false,
    });
    expect(groupIds(nodes)).toEqual(['project:alpha']);
    expect(sessionIdsIn(nodes, 'alpha')).toEqual(['a', 'b']);
  });

  it('moves archived sessions out of their project group', () => {
    const nodes = build({
      sessions: [
        session({ sessionId: 'a', lastActivityAt: iso(3 * DAY_MS) }),
        session({
          sessionId: 'stale',
          turnCount: 1,
          assistantTurnCount: 1,
          diffStat: { added: 0, removed: 0, files: 0 },
          lastActivityAt: iso(4 * DAY_MS),
        }),
      ],
    });
    expect(groupIds(nodes)).toEqual(['project:alpha', 'archived']);
    expect(sessionIdsIn(nodes, 'alpha')).toEqual(['a']);
    expect(sessionIdsIn(nodes, 'archived')).toEqual(['stale']);
  });

  it('labels the archive group "Archived", covering manual and auto entries alike', () => {
    const nodes = build({
      sessions: [session({ sessionId: 'a', lastActivityAt: iso(HOUR_MS) })],
      archivedSessionIds: ['a'],
    });
    const group = nodes.find((n) => n.kind === 'group' && n.id === 'archived');
    expect(group?.kind === 'group' && group.label).toBe('Archived');
  });

  it('leaves the archive group out when nothing qualifies', () => {
    const nodes = build({
      sessions: [session({ sessionId: 'a', lastActivityAt: iso(3 * DAY_MS) })],
    });
    expect(groupIds(nodes)).toEqual(['project:alpha']);
  });
});

describe('buildSessionTree pinning', () => {
  it('lifts pinned sessions into a Pinned group and out of their project', () => {
    const nodes = build({
      sessions: [
        session({ sessionId: 'a', lastActivityAt: iso(3 * DAY_MS) }),
        session({ sessionId: 'b', lastActivityAt: iso(4 * DAY_MS) }),
      ],
      pinnedSessionIds: ['b'],
    });
    expect(groupIds(nodes)).toEqual(['pinned', 'project:alpha']);
    expect(sessionIdsIn(nodes, 'pinned')).toEqual(['b']);
    expect(sessionIdsIn(nodes, 'alpha')).toEqual(['a']);
  });

  it('keeps a pinned session out of Today when it is not also archived', () => {
    const nodes = build({
      sessions: [session({ sessionId: 'fresh', lastActivityAt: iso(HOUR_MS) })],
      pinnedSessionIds: ['fresh'],
    });
    expect(groupIds(nodes)).toEqual(['pinned']);
    expect(sessionIdsIn(nodes, 'pinned')).toEqual(['fresh']);
  });

  it('archive wins over pin: a pinned session that also qualifies as archived is archived, not pinned', () => {
    const nodes = build({
      sessions: [
        session({
          sessionId: 'stale',
          turnCount: 1,
          assistantTurnCount: 1,
          diffStat: { added: 0, removed: 0, files: 0 },
          lastActivityAt: iso(4 * DAY_MS),
        }),
      ],
      pinnedSessionIds: ['stale'],
    });
    expect(groupIds(nodes)).toEqual(['archived']);
    expect(sessionIdsIn(nodes, 'archived')).toEqual(['stale']);
  });

  it('ignores a pin for a session the daemon no longer reports', () => {
    const nodes = build({
      sessions: [session({ sessionId: 'a', lastActivityAt: iso(3 * DAY_MS) })],
      pinnedSessionIds: ['gone'],
    });
    expect(groupIds(nodes)).toEqual(['project:alpha']);
  });
});

describe('buildSessionTree manual archive', () => {
  it('archives a session that would otherwise stay live', () => {
    const nodes = build({
      sessions: [session({ sessionId: 'a', lastActivityAt: iso(HOUR_MS) })],
      archivedSessionIds: ['a'],
    });
    expect(groupIds(nodes)).toEqual(['archived']);
    expect(sessionIdsIn(nodes, 'archived')).toEqual(['a']);
  });

  it('exempts an otherwise-archivable session, leaving it in its project group', () => {
    const nodes = build({
      sessions: [
        session({
          sessionId: 'stale',
          turnCount: 1,
          assistantTurnCount: 1,
          diffStat: { added: 0, removed: 0, files: 0 },
          lastActivityAt: iso(4 * DAY_MS),
        }),
      ],
      unarchivedSessionIds: ['stale'],
    });
    expect(groupIds(nodes)).toEqual(['project:alpha']);
    expect(sessionIdsIn(nodes, 'alpha')).toEqual(['stale']);
  });

  it('the exemption does not itself pin or otherwise relocate a live session', () => {
    const nodes = build({
      sessions: [
        session({ sessionId: 'a', lastActivityAt: iso(3 * DAY_MS) }),
        session({ sessionId: 'b', lastActivityAt: iso(4 * DAY_MS) }),
      ],
      unarchivedSessionIds: ['b'],
    });
    expect(groupIds(nodes)).toEqual(['project:alpha']);
    expect(sessionIdsIn(nodes, 'alpha')).toEqual(['a', 'b']);
  });

  it('archive wins over pin: a manually archived session is pulled out of Pinned', () => {
    const nodes = build({
      sessions: [session({ sessionId: 'a', lastActivityAt: iso(HOUR_MS) })],
      pinnedSessionIds: ['a'],
      archivedSessionIds: ['a'],
    });
    expect(groupIds(nodes)).toEqual(['archived']);
    expect(sessionIdsIn(nodes, 'archived')).toEqual(['a']);
  });
});

describe('buildSessionTree scopes', () => {
  const sessions = [
    session({ sessionId: 'running', status: 'running', lastActivityAt: iso(3 * DAY_MS) }),
    session({ sessionId: 'waiting', status: 'needs-input', lastActivityAt: iso(4 * DAY_MS) }),
    session({ sessionId: 'finished', status: 'done', lastActivityAt: iso(5 * DAY_MS) }),
    session({
      sessionId: 'other',
      status: 'needs-input',
      project: { rootPath: '/repos/beta', name: 'beta' },
      lastActivityAt: iso(6 * DAY_MS),
    }),
  ];

  it('shows everything under the All scope', () => {
    const nodes = build({ sessions, scope: 'all' });
    expect(sessionIdsIn(nodes, 'alpha')).toEqual(['running', 'waiting', 'finished']);
    expect(sessionIdsIn(nodes, 'beta')).toEqual(['other']);
  });

  it('keeps only live sessions under the Active scope', () => {
    const nodes = build({ sessions, scope: 'active' });
    expect(sessionIdsIn(nodes, 'alpha')).toEqual(['running', 'waiting']);
    // Alpha is already on screen, so the hidden finished session earns no
    // footer row of its own.
    expect(nodes.some((n) => n.kind === 'other-project')).toBe(false);
  });

  it('keeps only sessions last active today under the Today scope', () => {
    const nodes = build({
      sessions: [
        session({ sessionId: 'this-morning', lastActivityAt: localIso(0, 9, 30) }),
        session({ sessionId: 'yesterday', lastActivityAt: localIso(-1, 9, 30) }),
      ],
      scope: 'today',
    });
    expect(sessionIdsIn(nodes, 'alpha')).toEqual(['this-morning']);
  });

  it('cuts the Today scope at local midnight', () => {
    const nodes = build({
      sessions: [
        session({ sessionId: 'just-before', lastActivityAt: localIso(-1, 23, 59) }),
        session({ sessionId: 'just-after', lastActivityAt: localIso(0, 0, 1) }),
      ],
      scope: 'today',
    });
    expect(sessionIdsIn(nodes, 'alpha')).toEqual(['just-after']);
  });

  it('excludes a session with a malformed lastActivityAt from the Today scope', () => {
    const nodes = build({
      sessions: [session({ sessionId: 'bad-date', lastActivityAt: 'not-a-date' })],
      scope: 'today',
    });
    expect(sessionIdsIn(nodes, 'alpha')).toEqual([]);
  });

  it('excludes a session whose lastActivityAt falls on a future local day', () => {
    const nodes = build({
      sessions: [session({ sessionId: 'tomorrow', lastActivityAt: localIso(1, 12, 0) })],
      scope: 'today',
    });
    expect(sessionIdsIn(nodes, 'alpha')).toEqual([]);
  });

  it('holds a pinned session back from the Today scope like any other', () => {
    const nodes = build({
      sessions: [
        session({ sessionId: 'pinned-old', lastActivityAt: localIso(-1, 9, 30) }),
        session({ sessionId: 'today-one', lastActivityAt: localIso(0, 9, 30) }),
      ],
      pinnedSessionIds: ['pinned-old'],
      scope: 'today',
      includeTodayGroup: false,
    });
    expect(groupIds(nodes)).toEqual(['project:alpha']);
    expect(sessionIdsIn(nodes, 'alpha')).toEqual(['today-one']);
  });

  it('says the Today filter is what emptied the list', () => {
    const nodes = build({
      sessions: [session({ sessionId: 'a', lastActivityAt: localIso(-2, 9, 30) })],
      scope: 'today',
    });
    expect(groupIds(nodes)).toEqual([
      'message:1 session hidden by the Today filter',
      'other:alpha',
    ]);
  });

  it('keeps only workspace sessions under the This workspace scope, with a footer for the rest', () => {
    const nodes = build({ sessions, scope: 'workspace', workspaceRoots: ['/repos/alpha'] });
    expect(sessionIdsIn(nodes, 'alpha')).toEqual(['running', 'waiting', 'finished']);
    const footer = nodes.find((n) => n.kind === 'other-project');
    expect(footer?.kind === 'other-project' && footer.project.name).toBe('beta');
    expect(footer?.kind === 'other-project' && footer.needsYouCount).toBe(1);
  });

  it('does not treat a sibling directory as inside the workspace', () => {
    const nodes = build({
      sessions: [session({ sessionId: 'a', project: { rootPath: '/repos/alpha-two', name: 'alpha-two' } })],
      scope: 'workspace',
      workspaceRoots: ['/repos/alpha'],
    });
    expect(groupIds(nodes)).toEqual([
      'message:1 session hidden by the This workspace filter',
      'other:alpha-two',
    ]);
  });

  it('shows everything under the workspace scope when no folder is open', () => {
    const nodes = build({ sessions, scope: 'workspace', workspaceRoots: [] });
    expect(sessionIdsIn(nodes, 'alpha')).toEqual(['running', 'waiting', 'finished']);
    expect(nodes.some((n) => n.kind === 'other-project')).toBe(false);
  });

  it('still footers a project whose only visible session is pinned', () => {
    const nodes = build({
      sessions: [
        session({ sessionId: 'pinned-one', status: 'running' }),
        session({
          sessionId: 'beta-one',
          status: 'needs-input',
          project: { rootPath: '/repos/beta', name: 'beta' },
        }),
        session({
          sessionId: 'alpha-hidden',
          status: 'done',
          lastActivityAt: iso(2 * DAY_MS),
        }),
      ],
      pinnedSessionIds: ['pinned-one'],
      scope: 'active',
    });
    // Alpha has no project header of its own (its live session is pinned away),
    // so its hidden session has to be accounted for by a footer.
    expect(groupIds(nodes)).toContain('other:alpha');
    // Alpha is on screen under Pinned, though, so the footer speaks for the
    // remainder rather than for the whole project.
    const footer = nodes.find((n) => n.kind === 'other-project');
    expect(footer?.kind === 'other-project' && footer.partlyShown).toBe(true);
    expect(footer?.kind === 'other-project' && otherProjectDescription(footer)).toBe(
      '1 more hidden',
    );
  });

  it('words a footer for a wholly hidden project as the project itself', () => {
    const nodes = build({
      sessions: [
        session({ sessionId: 'alpha-one', status: 'running' }),
        session({
          sessionId: 'beta-one',
          status: 'needs-input',
          project: { rootPath: '/repos/beta', name: 'beta' },
        }),
      ],
      scope: 'workspace',
      workspaceRoots: ['/repos/alpha'],
    });
    const footer = nodes.find((n) => n.kind === 'other-project');
    expect(footer?.kind === 'other-project' && footer.partlyShown).toBe(false);
    expect(footer?.kind === 'other-project' && otherProjectDescription(footer)).toBe(
      '1 hidden · 1 needs you',
    );
  });

  it('still footers a project whose only visible session is auto-archived', () => {
    const nodes = build({
      sessions: [
        // Same repo, opened in a worktree the workspace has open.
        session({
          sessionId: 'archivable',
          status: 'done',
          project: { rootPath: '/repos/alpha/.claude/worktrees/x', name: 'x' },
          repoRootPath: '/repos/alpha',
          worktreePath: '/repos/alpha/.claude/worktrees/x',
          turnCount: 1,
          assistantTurnCount: 1,
          diffStat: { added: 0, removed: 0, files: 0 },
          lastActivityAt: iso(2 * DAY_MS),
        }),
        session({
          sessionId: 'alpha-hidden',
          status: 'done',
          turnCount: 9,
          diffStat: { added: 4, removed: 1, files: 1 },
          lastActivityAt: iso(3 * DAY_MS),
        }),
      ],
      scope: 'workspace',
      workspaceRoots: ['/repos/alpha/.claude/worktrees/x'],
    });
    expect(groupIds(nodes)).toContain('archived');
    expect(groupIds(nodes)).toContain('other:alpha');
    const footer = nodes.find((n) => n.kind === 'other-project');
    expect(footer?.kind === 'other-project' && footer.hiddenCount).toBe(1);
  });

  it('explains an empty tree rather than showing nothing', () => {
    const nodes = build({
      sessions: [session({ sessionId: 'a', status: 'done' })],
      scope: 'active',
      workspaceRoots: [],
    });
    const message = nodes.find((n) => n.kind === 'message');
    expect(message?.kind === 'message' && message.text).toContain('Active');
    expect(nodes.some((n) => n.kind === 'other-project')).toBe(true);
  });
});

describe('sessionTimeBucket', () => {
  // A fixed local Wednesday, chosen (rather than reusing the module NOW) so
  // the week and month edges below land on known, hand-checkable days: 2024
  // is a leap year, which also gives a February 29 to use as a month
  // boundary. Built with the local Date constructor, not Date.parse on a UTC
  // string, so "today" means the same local calendar day the function itself
  // reads with `new Date(now)`.
  const WED_NOW = new Date(2024, 2, 13, 12, 0, 0).getTime(); // Wed 13 Mar 2024, noon

  function at(year: number, month: number, day: number, hours = 12, minutes = 0): string {
    return new Date(year, month, day, hours, minutes).toISOString();
  }

  function bucketOf(iso: string, now: number = WED_NOW): string {
    return sessionTimeBucket(session({ sessionId: 'x', lastActivityAt: iso }), now);
  }

  it('buckets same local calendar day as Today, including exactly at midnight', () => {
    expect(bucketOf(at(2024, 2, 13, 23, 59))).toBe(TIME_BUCKET_TODAY);
    expect(bucketOf(at(2024, 2, 13, 0, 0))).toBe(TIME_BUCKET_TODAY);
  });

  it('buckets a future local day as Today rather than inventing a bucket for it', () => {
    expect(bucketOf(at(2024, 2, 14, 0, 1))).toBe(TIME_BUCKET_TODAY);
  });

  it('buckets the previous local calendar day as Yesterday', () => {
    expect(bucketOf(at(2024, 2, 12, 23, 59))).toBe(TIME_BUCKET_YESTERDAY);
    expect(bucketOf(at(2024, 2, 12, 0, 0))).toBe(TIME_BUCKET_YESTERDAY);
  });

  it('buckets Monday of the current week as This week, Monday-start', () => {
    // Today is Wednesday 13 Mar; Monday of that week is 11 Mar, and it is
    // older than yesterday (12 Mar), so it lands in This week rather than
    // Yesterday.
    expect(bucketOf(at(2024, 2, 11, 9, 0))).toBe(TIME_BUCKET_WEEK);
  });

  it('buckets the Sunday before this week as This month, not This week', () => {
    // 10 Mar 2024 is the Sunday before the Monday-start week containing 13
    // Mar: it is one calendar week further back, so it must not read as
    // "this week" even though it is only three days before Monday.
    expect(bucketOf(at(2024, 2, 10, 9, 0))).toBe(TIME_BUCKET_MONTH);
  });

  it('keeps Yesterday as its own bucket even when it falls in the previous ISO week', () => {
    // Today is Monday: yesterday is Sunday, which belongs to last week by the
    // Monday-start rule. Yesterday still wins over This week.
    const mondayNow = new Date(2024, 2, 11, 9, 0, 0).getTime();
    expect(sessionTimeBucket(session({ sessionId: 'x', lastActivityAt: at(2024, 2, 10, 9, 0) }), mondayNow)).toBe(
      TIME_BUCKET_YESTERDAY,
    );
  });

  it('buckets the first of the current month as This month', () => {
    expect(bucketOf(at(2024, 2, 1, 9, 0))).toBe(TIME_BUCKET_MONTH);
  });

  it('buckets the last day of the previous month as Older', () => {
    // 29 Feb 2024 (a leap day) is one day before 1 Mar: same distance as the
    // This month case above, but the wrong month.
    expect(bucketOf(at(2024, 1, 29, 9, 0))).toBe(TIME_BUCKET_OLDER);
  });

  it('buckets a session from last year as Older', () => {
    expect(bucketOf(at(2023, 2, 13, 12, 0))).toBe(TIME_BUCKET_OLDER);
  });

  it('buckets an unparseable lastActivityAt as Older rather than throwing', () => {
    expect(bucketOf('not-a-date')).toBe(TIME_BUCKET_OLDER);
  });
});

describe('task rows', () => {
  function task(overrides: Partial<TaskSummary> & { taskId: string }): TaskSummary {
    return {
      kind: 'subagent',
      label: 'explore the transcript protocol',
      state: 'running',
      ...overrides,
    };
  }

  it('gives no rows and no chevron when the session reports no tasks field', () => {
    // Absent means no runner is watching, so whether the session has tasks is
    // unknown; an unknown must not render as a chevron onto an empty list.
    const cold = session({ sessionId: 'a' });
    expect(cold.tasks).toBeUndefined();
    expect(hasTaskRows(cold)).toBe(false);
    expect(sessionTaskRows(cold)).toEqual([]);
  });

  it('gives no rows and no chevron when an attached runner reports an empty list', () => {
    const attached = session({ sessionId: 'a', liveness: 'attached', tasks: [] });
    expect(hasTaskRows(attached)).toBe(false);
    expect(sessionTaskRows(attached)).toEqual([]);
  });

  it('gives a chevron as soon as one task is reported', () => {
    const busy = session({
      sessionId: 'a',
      liveness: 'attached',
      tasks: [task({ taskId: 't1' })],
    });
    expect(hasTaskRows(busy)).toBe(true);
    expect(sessionTaskRows(busy).map((t) => t.taskId)).toEqual(['t1']);
  });

  it('drops a tool run once it settles, but keeps a settled subagent', () => {
    const busy = session({
      sessionId: 'a',
      liveness: 'attached',
      tasks: [
        task({ taskId: 'run-live', kind: 'tool-run', state: 'running' }),
        task({ taskId: 'run-done', kind: 'tool-run', state: 'ok' }),
        task({ taskId: 'agent-done', kind: 'subagent', state: 'ok' }),
      ],
    });
    expect(sessionTaskRows(busy).map((t) => t.taskId)).toEqual(['run-live', 'agent-done']);
  });

  it('offers no chevron once its only task is a settled tool run', () => {
    const settledRunOnly = session({
      sessionId: 'a',
      liveness: 'attached',
      tasks: [task({ taskId: 'run-done', kind: 'tool-run', state: 'ok' })],
    });
    expect(hasTaskRows(settledRunOnly)).toBe(false);
    expect(sessionTaskRows(settledRunOnly)).toEqual([]);
  });

  it('keeps settled tasks in the list, running ones first', () => {
    const busy = session({
      sessionId: 'a',
      liveness: 'attached',
      tasks: [
        task({ taskId: 'done', state: 'ok' }),
        task({ taskId: 'stopped', state: 'stopped' }),
        task({ taskId: 'live', state: 'running' }),
        task({ taskId: 'failed', state: 'error' }),
      ],
    });
    expect(sessionTaskRows(busy).map((t) => t.taskId)).toEqual([
      'live',
      'failed',
      'stopped',
      'done',
    ]);
  });

  it('leaves the session own array in the order it arrived', () => {
    const tasks = [task({ taskId: 'done', state: 'ok' }), task({ taskId: 'live' })];
    const busy = session({ sessionId: 'a', tasks });
    sessionTaskRows(busy);
    expect(tasks.map((t) => t.taskId)).toEqual(['done', 'live']);
  });

  it('badges a row with the kind it is', () => {
    expect(taskKindBadge('subagent')).toBe('SUB');
    expect(taskKindBadge('tool-run')).toBe('RUN');
  });

  it('derives a badge for a kind this build has never heard of', () => {
    // Detached jobs arrive with the M3 substrate; a row from a newer daemon
    // still has to say what it is rather than render blank.
    expect(taskKindBadge('detached-job')).toBe('DET…');
    expect(taskKindBadge('bg')).toBe('BG');
  });

  it('formats elapsed time in the unit the row has space for', () => {
    expect(formatTaskElapsed(0)).toBe('0s');
    expect(formatTaskElapsed(59_999)).toBe('59s');
    expect(formatTaskElapsed(60_000)).toBe('1m');
    expect(formatTaskElapsed(3_599_999)).toBe('59m');
    expect(formatTaskElapsed(7_200_000)).toBe('2h');
    expect(formatTaskElapsed(-1)).toBe('');
  });
});
