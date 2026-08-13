// Shaping rules behind the sessions tree: scope filtering, grouping, the
// description line, the auto-archive heuristic, and pinning. Exercises
// tree-model.ts, which SessionsTreeProvider delegates to; the provider itself
// needs the vscode module and is covered by the extension-host suite.

import { describe, expect, it } from 'vitest';

import type { Session } from '@vsagent/protocol';

import {
  buildSessionTree,
  composeSessionDescription,
  isWorktreeSession,
  shouldAutoArchive,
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
    expect(line).toBe('idle · 1m · +312 -44 · 41k');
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
