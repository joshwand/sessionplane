// The sidebar view end to end inside jsdom: the ready handshake it opens with,
// what it renders as the host pushes state, the chrome each row state draws,
// and what a click posts back.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Session } from '@vsagent/protocol';

import { Sidebar } from '../src/sidebar/Sidebar.js';
import type { SidebarHostMessage, SidebarViewMessage } from '../src/sidebar/bridge.js';

const posted: SidebarViewMessage[] = [];

beforeEach(() => {
  posted.length = 0;
  // The bridge caches the handle it acquires, so this must be in place before
  // the first render of the suite.
  (globalThis as { acquireVsCodeApi?: unknown }).acquireVsCodeApi = () => ({
    postMessage: (message: SidebarViewMessage) => posted.push(message),
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

function session(sessionId: string, overrides: Partial<Session> = {}): Session {
  return {
    sessionId,
    project: { rootPath: '/repos/alpha', name: 'alpha' },
    title: `session ${sessionId}`,
    status: 'running',
    liveness: 'live',
    lastActivityAt: new Date(Date.now() - 3 * DAY_MS).toISOString(),
    transcriptPath: `/transcripts/${sessionId}.jsonl`,
    ...overrides,
  };
}

/** Delivers one host push the way the extension host's postMessage does. */
function push(message: SidebarHostMessage): void {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data: message }));
  });
}

/** The rendered row for a session, by the id the row carries. */
function row(sessionId: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[data-session-id="${sessionId}"]`);
  expect(found, `no row rendered for session ${sessionId}`).not.toBeNull();
  return found as HTMLElement;
}

function groupRow(label: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>('.sidebar-group')].find((el) =>
    el.querySelector('.sidebar-group-name')?.textContent === label,
  );
  expect(found, `no group row rendered for ${label}`).toBeDefined();
  return found as HTMLElement;
}

describe('Sidebar', () => {
  it('opens with the ready handshake, so the host pushes what it already holds', () => {
    render(<Sidebar />);
    expect(posted).toEqual([{ type: 'ready' }]);
  });

  it('shows the connecting state before the host has answered', () => {
    render(<Sidebar />);
    expect(screen.getByText('Connecting to daemon…')).toBeDefined();
  });

  it('renders the reconnecting state in place of the list', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    expect(screen.queryByText('session a')).not.toBeNull();

    push({ type: 'status', text: 'Reconnecting to daemon…' });
    expect(screen.getByText('Reconnecting to daemon…')).toBeDefined();
    expect(screen.queryByText('session a')).toBeNull();
  });

  it('renders the missing-bundle state', () => {
    render(<Sidebar />);
    push({ type: 'status', text: 'daemon bundle missing — run pnpm build' });
    expect(screen.getByText('daemon bundle missing — run pnpm build')).toBeDefined();
  });

  it('renders the pushed sessions under their project, and takes upserts on top', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    expect(screen.getByText('alpha')).toBeDefined();
    expect(screen.getByText('session a')).toBeDefined();

    push({ type: 'sessionUpsert', session: session('b') });
    expect(screen.getByText('session b')).toBeDefined();

    push({ type: 'sessionUpsert', session: session('a', { title: 'renamed' }) });
    expect(screen.queryByText('session a')).toBeNull();
    expect(screen.getByText('renamed')).toBeDefined();
  });

  it('lists a session active today once, under its project', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [session('a', { lastActivityAt: new Date(Date.now() - MINUTE_MS).toISOString() })],
    });
    expect(screen.queryByText('Today')).toBeNull();
    expect(screen.getAllByText('session a')).toHaveLength(1);
  });

  it('asks the host to open the session behind a clicked row, and marks it selected', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a'), session('b')] });
    posted.length = 0;

    expect(row('a').className).not.toContain('is-selected');
    fireEvent.click(screen.getByText('session a'));
    expect(posted).toEqual([{ type: 'openSession', sessionId: 'a' }]);
    expect(row('a').className).toContain('is-selected');
    expect(row('b').className).not.toContain('is-selected');
  });

  it('re-renders against a scope the host pushes', () => {
    render(<Sidebar />);
    push({ type: 'workspaceRoots', roots: ['/repos/beta'] });
    push({ type: 'sessions', sessions: [session('a')] });
    expect(screen.queryByText('session a')).not.toBeNull();

    push({ type: 'scope', scope: 'workspace' });
    expect(screen.queryByText('session a')).toBeNull();
  });
});

describe('Sidebar row chrome', () => {
  it('draws a running session as three lines with a pulsing dot', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a', {
          gitBranch: 'rpc-2',
          worktreePath: '/repos/wt/rpc-2',
          repoRootPath: '/repos/alpha',
          // A few seconds past the whole minute: the view reads its own clock
          // at mount, a moment before this fixture is built, and a stamp
          // exactly on the boundary would round down to "1m" on that clock.
          lastActivityAt: new Date(Date.now() - (2 * MINUTE_MS + 5_000)).toISOString(),
          activity: { summary: 'editing packages/protocol/src/decode.ts', kind: 'running' },
        }),
      ],
    });
    const el = row('a');
    expect(el.dataset.state).toBe('running');
    expect(el.querySelector('.sidebar-dot')?.getAttribute('data-state')).toBe('running');
    expect(el.querySelector('.sidebar-status-word')?.textContent).toBe('running');
    expect(el.querySelector('.sidebar-branch')?.textContent).toContain('rpc-2');
    expect(el.querySelector('.sidebar-meta-trailing')?.textContent).toBe('worktree');
    expect(el.querySelector('.sidebar-session-time')?.textContent).toBe('2m');
    expect(el.querySelector('.sidebar-activity-text')?.textContent).toBe(
      'editing packages/protocol/src/decode.ts',
    );
  });

  it('draws a settled session as two lines with its diff stat', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a', {
          status: 'done',
          gitBranch: 'hist-map',
          diffStat: { added: 312, removed: 44, files: 7 },
        }),
      ],
    });
    const el = row('a');
    expect(el.dataset.state).toBe('done');
    expect(el.querySelector('.sidebar-status-word')?.textContent).toBe('done');
    expect(el.querySelector('.sidebar-meta-trailing')?.textContent).toBe('+312 −44');
    expect(el.querySelector('.sidebar-activity')).toBeNull();
  });

  it('draws an idle session with a hollow dot and no third line', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a', { status: 'idle' })] });
    const el = row('a');
    expect(el.querySelector('.sidebar-dot')?.getAttribute('data-state')).toBe('idle');
    expect(el.querySelector('.sidebar-status-word')?.textContent).toBe('idle');
    expect(el.querySelector('.sidebar-activity')).toBeNull();
  });

  it('draws the needs-you variant with its own accent and a prose third line', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a', {
          status: 'needs-input',
          activity: { summary: 'approve 3 file edits · waiting 4m', kind: 'needs-input' },
        }),
      ],
    });
    const el = row('a');
    expect(el.className).toContain('is-needs-you');
    expect(el.querySelector('.sidebar-dot')?.getAttribute('data-state')).toBe('needs-you');
    expect(el.querySelector('.sidebar-status-word')?.textContent).toBe('needs you');
    // Prose, not a path: it keeps the UI face and skips the pencil glyph.
    expect(el.querySelector('.sidebar-activity')?.className).toContain('is-needs-you');
    expect(el.querySelector('.sidebar-activity-glyph')).toBeNull();
    expect(el.querySelector('.sidebar-activity-text')?.textContent).toBe(
      'approve 3 file edits · waiting 4m',
    );
  });

  it('reserves the twisty gutter, marking rows with delegated work', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a'),
        session('b', {
          tasks: [
            {
              taskId: 't1',
              kind: 'subagent',
              state: 'running',
              title: 'Map v1 call sites',
              startedAt: new Date(Date.now() - MINUTE_MS).toISOString(),
            },
          ],
        }),
      ],
    });
    expect(row('a').querySelector('.sidebar-twisty')?.className).toContain('is-leaf');
    expect(row('b').querySelector('.sidebar-twisty')?.className).not.toContain('is-leaf');
  });
});

describe('Sidebar group rows', () => {
  it('draws a project group with a folder, its path and a count pill', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a'), session('b')] });
    const group = groupRow('alpha');
    expect(group.querySelector('.sidebar-folder')).not.toBeNull();
    expect(group.querySelector('.sidebar-group-subtext')?.textContent).toBe('/repos/alpha');
    expect(group.querySelector('.sidebar-count-pill')?.textContent).toBe('2');
    expect(group.getAttribute('aria-expanded')).toBe('true');
  });

  it('collapses a project group on click and rolls up what waits behind it', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [session('a'), session('b', { status: 'needs-input' })],
    });
    fireEvent.click(groupRow('alpha'));

    const group = groupRow('alpha');
    expect(group.getAttribute('aria-expanded')).toBe('false');
    expect(group.querySelector('.sidebar-group-subtext')?.textContent).toBe('1 needs you');
    expect(screen.queryByText('session a')).toBeNull();

    fireEvent.click(group);
    expect(screen.queryByText('session a')).not.toBeNull();
  });

  it('closes the list with a desaturated Archived bucket that opens on click', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a'),
        session('stale', {
          status: 'done',
          turnCount: 1,
          assistantTurnCount: 1,
          diffStat: { added: 0, removed: 0, files: 0 },
          lastActivityAt: new Date(Date.now() - 4 * DAY_MS).toISOString(),
        }),
      ],
    });
    const archive = groupRow('Archived');
    expect(archive.className).toContain('is-archived');
    expect(archive.querySelector('.sidebar-folder')?.getAttribute('class')).toContain('is-muted');
    expect(archive.querySelector('.sidebar-count-pill')?.textContent).toBe('1');
    expect(screen.queryByText('session stale')).toBeNull();

    fireEvent.click(archive);
    expect(screen.queryByText('session stale')).not.toBeNull();
  });

  it('draws a hidden project as a footer with nothing to open', () => {
    render(<Sidebar />);
    push({ type: 'workspaceRoots', roots: ['/repos/alpha'] });
    push({
      type: 'sessions',
      sessions: [
        session('a'),
        session('b', {
          project: { rootPath: '/repos/beta', name: 'beta' },
          status: 'needs-input',
        }),
      ],
    });
    push({ type: 'scope', scope: 'workspace' });

    const footer = groupRow('beta');
    expect(footer.tagName).toBe('DIV');
    expect(footer.querySelector('.sidebar-group-subtext')?.textContent).toBe(
      '1 hidden · 1 needs you',
    );
  });
});

describe('Sidebar clock', () => {
  it('advances the relative times on its own, with no host push', () => {
    vi.useFakeTimers();
    const started = Date.now();
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a', { lastActivityAt: new Date(started).toISOString() })] });
    expect(row('a').querySelector('.sidebar-session-time')?.textContent).toBe('now');

    act(() => {
      vi.advanceTimersByTime(5 * MINUTE_MS);
    });
    expect(row('a').querySelector('.sidebar-session-time')?.textContent).toBe('5m');
  });
});

describe('sidebar stylesheet', () => {
  // jsdom applies no stylesheet, so the rules that carry the mock's layout are
  // asserted against the source instead of a computed style.
  const css = readFileSync(resolve(process.cwd(), 'src/sidebar/sidebar.css'), 'utf8');

  it('truncates the activity path head-first, so its tail survives', () => {
    const rule = /\.sidebar-activity\.is-path \.sidebar-activity-text \{[^}]*\}/.exec(css)?.[0];
    expect(rule, 'no rule targets the path activity line').toBeDefined();
    expect(rule).toContain('direction: rtl');
    // Right-to-left flow puts the ellipsis at the head; without this the text
    // would also sit against the right edge, out of line with the rows above.
    expect(rule).toContain('text-align: left');
  });

  it('draws every colour through the shared token layer, never a literal hex', () => {
    const declarations = css
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .filter((line) => /#[0-9a-fA-F]{3,8}\b/.test(line));
    expect(declarations, 'the sidebar hard-codes a colour instead of using a token').toEqual([]);
  });
});
