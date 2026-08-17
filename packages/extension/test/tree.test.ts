// Shaping rules behind the sessions tree: scope filtering, grouping, the
// description line, the auto-archive heuristic, and pinning. Exercises
// tree-model.ts, which SessionsTreeProvider delegates to; the provider itself
// needs the vscode module and is covered by the extension-host suite.

import { describe, expect, it, vi } from 'vitest';

import type { Session, TaskSummary } from '@vsagent/protocol';

import {
  buildSessionTree,
  composeSessionDescription,
  composeTaskDescription,
  composeTaskLabel,
  createRefreshTicker,
  createVisibilityCatchUp,
  formatTaskElapsed,
  hasTaskRows,
  isWorktreeSession,
  otherProjectDescription,
  sessionTaskRows,
  shouldAutoArchive,
  taskKindBadge,
  TREE_REFRESH_INTERVAL_MS,
  type BuildTreeOptions,
  type SessionScope,
  type TreeNode,
} from '../src/tree-model.js';

const NOW = Date.parse('2026-08-12T15:00:00.000Z');
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

function iso(msAgo: number): string {
  return new Date(NOW - msAgo).toISOString();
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

describe('composeSessionDescription', () => {
  it('leads with the status word and folds in the activity sentence', () => {
    const line = composeSessionDescription(
      session({
        sessionId: 'a',
        status: 'running',
        activity: { summary: 'editing tree.ts', kind: 'running' },
        lastActivityAt: iso(2 * MINUTE_MS),
        gitBranch: 'main',
      }),
      NOW,
    );
    expect(line).toBe('running · editing tree.ts · 2m · main');
  });

  it('falls back to needs when an older daemon sends no activity', () => {
    const line = composeSessionDescription(
      session({
        sessionId: 'a',
        status: 'needs-input',
        needs: 'approve 3 file edits',
        lastActivityAt: iso(4 * MINUTE_MS),
      }),
      NOW,
    );
    expect(line).toBe('needs you · approve 3 file edits · 4m');
  });

  it('renders only what the daemon sent when the new fields are missing', () => {
    const line = composeSessionDescription(
      session({ sessionId: 'a', status: 'done', lastActivityAt: iso(3 * HOUR_MS) }),
      NOW,
    );
    expect(line).toBe('done · 3h');
  });

  it('includes the diff stat and the context badge when present', () => {
    const line = composeSessionDescription(
      session({
        sessionId: 'a',
        status: 'idle',
        lastActivityAt: iso(MINUTE_MS),
        diffStat: { added: 312, removed: 44, files: 7 },
        contextUsage: { usedTokens: 41_200 },
      }),
      NOW,
    );
    expect(line).toBe('idle · 1m · +312 −44 · 41k');
  });

  it('writes the diff stat with a real minus sign, once', () => {
    const line = composeSessionDescription(
      session({
        sessionId: 'a',
        status: 'done',
        lastActivityAt: iso(3 * HOUR_MS),
        diffStat: { added: 312, removed: 440, files: 7 },
        gitBranch: 'main',
      }),
      NOW,
    );
    // A current daemon sends no activity sentence for a finished session, so
    // the extension's own diff segment is the only place the counts appear.
    expect(line).toBe('done · 3h · +312 −440 · main');
    expect(line).not.toContain('-440');
    expect(line.match(/\+312/g)).toHaveLength(1);
  });

  it('truncates on whole code points, never splitting a surrogate pair', () => {
    const line = composeSessionDescription(
      session({
        sessionId: 'a',
        status: 'running',
        lastActivityAt: iso(3 * HOUR_MS),
        activity: { summary: `${'😀'.repeat(40)} tail`, kind: 'running' },
      }),
      NOW,
    );
    expect(line.length).toBeLessThanOrEqual(72);
    const hasLoneSurrogate = [...line].some((ch) => {
      const code = ch.charCodeAt(0);
      return ch.length === 1 && code >= 0xd800 && code <= 0xdfff;
    });
    expect(hasLoneSurrogate).toBe(false);
    expect(line).toContain('…');
  });

  it('keeps the relative time alongside a maximally long activity sentence', () => {
    const line = composeSessionDescription(
      session({
        sessionId: 'a',
        status: 'needs-input',
        lastActivityAt: iso(3 * HOUR_MS),
        activity: {
          summary: 'approve 3 file edits in packages/daemon/src/server.ts and elsewhere',
          kind: 'needs-input',
        },
      }),
      NOW,
    );
    expect(line.length).toBeLessThanOrEqual(72);
    expect(line.startsWith('needs you · approve 3 file edits')).toBe(true);
    expect(line.endsWith(' · 3h')).toBe(true);
  });

  it('truncates the activity rather than dropping the time, whatever the widths', () => {
    // The widest status word, a long relative time, and an activity long enough
    // that the three together overflow the line even after every droppable
    // segment is gone. The time segment is not in the drop set, so the overflow
    // has to come out of the activity.
    const line = composeSessionDescription(
      session({
        sessionId: 'a',
        status: 'needs-input',
        lastActivityAt: iso(3650 * DAY_MS),
        activity: { summary: 'approve '.repeat(30), kind: 'needs-input' },
        diffStat: { added: 312, removed: 44, files: 7 },
        gitBranch: 'feature/very-long-branch-name-here',
        contextUsage: { usedTokens: 41_200 },
      }),
      NOW,
    );
    expect(line.length).toBeLessThanOrEqual(72);
    expect(line.startsWith('needs you · approve approve')).toBe(true);
    expect(line).toContain('…');
    expect(line.endsWith(' · 3650d')).toBe(true);
  });

  it('keeps the relative time when a session has been parked for days', () => {
    const line = composeSessionDescription(
      session({
        sessionId: 'a',
        status: 'needs-input',
        lastActivityAt: iso(400 * DAY_MS),
        activity: { summary: 'y'.repeat(200), kind: 'needs-input' },
        gitBranch: 'feature/very-long-branch-name-here',
        contextUsage: { usedTokens: 41_200 },
      }),
      NOW,
    );
    expect(line.length).toBeLessThanOrEqual(72);
    expect(line.endsWith(' · 400d')).toBe(true);
  });

  it('omits a diff stat that proves no edits were made', () => {
    const line = composeSessionDescription(
      session({
        sessionId: 'a',
        status: 'done',
        lastActivityAt: iso(MINUTE_MS),
        diffStat: { added: 0, removed: 0, files: 0 },
      }),
      NOW,
    );
    expect(line).toBe('done · 1m');
  });

  it('marks worktree sessions with a text badge', () => {
    const line = composeSessionDescription(
      session({
        sessionId: 'a',
        status: 'idle',
        lastActivityAt: iso(MINUTE_MS),
        repoRootPath: '/repos/alpha',
        worktreePath: '/repos/alpha/.claude/worktrees/fix',
        gitBranch: 'fix',
      }),
      NOW,
    );
    expect(line).toBe('idle · 1m · worktree fix');
  });

  it('drops the low-priority segments before the activity sentence, keeping status first', () => {
    const line = composeSessionDescription(
      session({
        sessionId: 'a',
        status: 'running',
        lastActivityAt: iso(MINUTE_MS),
        activity: { summary: 'rewriting the sessions tree provider layout', kind: 'running' },
        diffStat: { added: 312, removed: 44, files: 7 },
        contextUsage: { usedTokens: 41_200 },
        gitBranch: 'feature/very-long-branch-name-here',
      }),
      NOW,
    );
    expect(line.length).toBeLessThanOrEqual(72);
    expect(line.startsWith('running · rewriting the sessions tree provider layout')).toBe(true);
    // Context badge goes first, then branch, then the diff stat.
    expect(line).not.toContain('41k');
    expect(line).not.toContain('feature/');
    expect(line).toContain('1m');
  });

  it('truncates a very long activity sentence rather than dropping it', () => {
    const line = composeSessionDescription(
      session({
        sessionId: 'a',
        status: 'running',
        lastActivityAt: iso(MINUTE_MS),
        activity: { summary: 'x'.repeat(200), kind: 'running' },
      }),
      NOW,
    );
    expect(line.length).toBeLessThanOrEqual(72);
    expect(line.startsWith('running · x')).toBe(true);
    expect(line).toContain('…');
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

  it('keeps a pinned session out of Today and out of the archive', () => {
    const nodes = build({
      sessions: [
        session({ sessionId: 'fresh', lastActivityAt: iso(HOUR_MS) }),
        session({
          sessionId: 'stale',
          turnCount: 1,
          diffStat: { added: 0, removed: 0, files: 0 },
          lastActivityAt: iso(4 * DAY_MS),
        }),
      ],
      pinnedSessionIds: ['fresh', 'stale'],
    });
    expect(groupIds(nodes)).toEqual(['pinned']);
    expect(sessionIdsIn(nodes, 'pinned')).toEqual(['fresh', 'stale']);
  });

  it('ignores a pin for a session the daemon no longer reports', () => {
    const nodes = build({
      sessions: [session({ sessionId: 'a', lastActivityAt: iso(3 * DAY_MS) })],
      pinnedSessionIds: ['gone'],
    });
    expect(groupIds(nodes)).toEqual(['project:alpha']);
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

describe('createRefreshTicker', () => {
  it('ticks on the named interval and stops when disposed', () => {
    vi.useFakeTimers();
    try {
      let ticks = 0;
      const ticker = createRefreshTicker(() => {
        ticks += 1;
      });
      vi.advanceTimersByTime(TREE_REFRESH_INTERVAL_MS * 3);
      expect(ticks).toBe(3);
      ticker.dispose();
      vi.advanceTimersByTime(TREE_REFRESH_INTERVAL_MS * 5);
      expect(ticks).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('catches up once when the view becomes visible, and not when it hides', () => {
    let listener: ((e: { visible: boolean }) => void) | undefined;
    let disposed = false;
    const view = {
      onDidChangeVisibility(l: (e: { visible: boolean }) => void) {
        listener = l;
        return {
          dispose: () => {
            disposed = true;
          },
        };
      },
    };
    let refreshes = 0;
    const subscription = createVisibilityCatchUp(view, () => {
      refreshes += 1;
    });
    listener?.({ visible: false });
    expect(refreshes).toBe(0);
    listener?.({ visible: true });
    expect(refreshes).toBe(1);
    subscription.dispose();
    expect(disposed).toBe(true);
  });

  it('re-renders a parked session with an advanced relative time', () => {
    // What the ticker buys: the same session object, rendered later, reads later.
    const parked = session({
      sessionId: 'a',
      status: 'needs-input',
      lastActivityAt: iso(0),
      activity: { summary: 'approve 3 file edits', kind: 'needs-input' },
    });
    expect(composeSessionDescription(parked, NOW)).toBe('needs you · approve 3 file edits · now');
    expect(composeSessionDescription(parked, NOW + 4 * MINUTE_MS)).toBe(
      'needs you · approve 3 file edits · 4m',
    );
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

  it('labels a row with its kind badge', () => {
    expect(composeTaskLabel(task({ taskId: 't1', label: 'find the leak' }))).toBe(
      'SUB find the leak',
    );
    expect(composeTaskLabel(task({ taskId: 't2', kind: 'tool-run', label: 'pnpm -r test' }))).toBe(
      'RUN pnpm -r test',
    );
  });

  it('derives a badge for a kind this build has never heard of', () => {
    // Detached jobs arrive with the M3 substrate; a row from a newer daemon
    // still has to say what it is rather than render blank.
    expect(taskKindBadge('detached-job')).toBe('DET…');
    expect(taskKindBadge('bg')).toBe('BG');
  });

  it('composes a live row from state, detail, elapsed, steps and tokens', () => {
    const row = composeTaskDescription(
      task({
        taskId: 't1',
        detail: 'reading tree-model.ts',
        elapsedMs: 14_000,
        stepCount: 11,
        tokens: 12_400,
      }),
    );
    expect(row).toBe('running · reading tree-model.ts · 14s · 11 steps · 12k tokens');
  });

  it('falls back to the last tool when the substrate reports no detail', () => {
    const row = composeTaskDescription(
      task({ taskId: 't1', lastToolName: 'Grep', elapsedMs: 90_000, stepCount: 1 }),
    );
    expect(row).toBe('running · Grep · 1m · 1 step');
  });

  it('says how a settled task ended', () => {
    expect(composeTaskDescription(task({ taskId: 't1', state: 'ok', elapsedMs: 3_600_000 }))).toBe(
      'done · 1h',
    );
    expect(composeTaskDescription(task({ taskId: 't2', state: 'error' }))).toBe('failed');
    expect(composeTaskDescription(task({ taskId: 't3', state: 'stopped' }))).toBe('stopped');
  });

  it('reports nothing but the state for a task that has just started', () => {
    expect(composeTaskDescription(task({ taskId: 't1' }))).toBe('running');
  });

  it('drops the token count before it cuts the detail, the time or the steps', () => {
    const long = composeTaskDescription(
      task({
        taskId: 't1',
        detail: 'writing the delegated task row description line',
        elapsedMs: 125_000,
        stepCount: 41,
        tokens: 250_000,
      }),
    );
    expect(long.length).toBeLessThanOrEqual(72);
    expect(long).toBe('running · writing the delegated task row descript… · 2m · 41 steps');
  });

  it('truncates the detail rather than losing the elapsed time', () => {
    const row = composeTaskDescription(
      task({ taskId: 't1', state: 'stopped', detail: 'a'.repeat(120), elapsedMs: 3_000 }),
    );
    expect(row.length).toBeLessThanOrEqual(72);
    expect(row.startsWith('stopped · aaa')).toBe(true);
    expect(row.endsWith('· 3s')).toBe(true);
  });

  it('formats elapsed time in the unit the row has space for', () => {
    expect(formatTaskElapsed(0)).toBe('0s');
    expect(formatTaskElapsed(59_999)).toBe('59s');
    expect(formatTaskElapsed(60_000)).toBe('1m');
    expect(formatTaskElapsed(3_599_999)).toBe('59m');
    expect(formatTaskElapsed(7_200_000)).toBe('2h');
    expect(formatTaskElapsed(-1)).toBe('');
  });

  it('leaves the parent session description budget alone', () => {
    // Task rows are children with a line of their own; adding them must not
    // change what the parent row says.
    const base = session({
      sessionId: 'a',
      status: 'running',
      activity: { summary: 'editing tree-model.ts', kind: 'tool' },
      gitBranch: 'worktree-dseries-batch1',
    });
    const withTasks: Session = {
      ...base,
      tasks: [task({ taskId: 't1', detail: 'reading files' })],
    };
    expect(composeSessionDescription(withTasks, NOW)).toBe(composeSessionDescription(base, NOW));
  });
});
