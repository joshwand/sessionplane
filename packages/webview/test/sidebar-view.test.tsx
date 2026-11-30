// The sidebar view end to end inside jsdom: the ready handshake it opens with,
// what it renders as the host pushes state, the chrome each row state draws,
// and what a click posts back.

import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Session } from '@sessionplane/protocol';

import { PENDING_FOCUS_TTL_MS, STOP_ERROR_TTL_MS, Sidebar } from '../src/sidebar/Sidebar.js';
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
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.querySelector('#sidebar-stylesheet')?.remove();
});

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/**
 * One clock reading for every fixture built off the default activity time.
 *
 * Reading the clock per session made two sessions built back to back differ by
 * whatever millisecond fell between the two calls, and the list sorts on that
 * time: whenever the tick landed mid-fixture the rows came out in the other
 * order and the tests that read positions off them failed. A single reading
 * ties them, and a stable sort then leaves the rows in the order the fixture
 * wrote them.
 */
const FIXTURE_NOW = Date.now();

function session(sessionId: string, overrides: Partial<Session> = {}): Session {
  return {
    sessionId,
    project: { rootPath: '/repos/alpha', name: 'alpha' },
    title: `session ${sessionId}`,
    status: 'running',
    liveness: 'live',
    // Recent enough to fall in the Today time subgroup, which is open by
    // default under the All scope (B-sidebar-time-subgroups) — most of this
    // file's fixtures predate that grouping and are not about it, so they
    // need their sessions to land somewhere already expanded.
    lastActivityAt: new Date(FIXTURE_NOW - 3 * MINUTE_MS).toISOString(),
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

/**
 * Puts the document in or out of view the way the host does when the activity
 * bar moves away from the sidebar, and tells the view about it.
 */
function setVisibility(visibility: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', {
    value: visibility,
    configurable: true,
  });
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

/** The rendered row for a session, by the id the row carries. */
function row(sessionId: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[data-session-id="${sessionId}"]`);
  expect(found, `no row rendered for session ${sessionId}`).not.toBeNull();
  return found as HTMLElement;
}

/**
 * What the pointer is shown over a session row, or null for a row with nothing
 * to say. It hangs on the row's body rather than the row, so that the text does
 * not also become the accessible description of a row that already carries an
 * aria-label.
 */
function tooltip(sessionId: string): string | null {
  const body = row(sessionId).querySelector('.sidebar-session-body');
  expect(body, `no body in the row for session ${sessionId}`).not.toBeNull();
  return body?.getAttribute('title') ?? null;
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

  it('lists a session active today under its project, inside an open Today subgroup', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [session('a', { lastActivityAt: new Date(Date.now() - MINUTE_MS).toISOString() })],
    });
    // "Today" also names a scope chip, so this counts only the occurrence in
    // the tree: the time subgroup a project's sessions split into under the
    // All scope (B-sidebar-time-subgroups), open by default so the session
    // underneath it is visible without a click.
    const inTree = screen
      .queryAllByText('Today')
      .filter((element) => element.closest('.sidebar-chips') === null);
    expect(inTree).toHaveLength(1);
    expect(screen.getAllByText('session a')).toHaveLength(1);
  });

  it('asks the host to open the session behind a clicked row, and marks it selected', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a'), session('b')] });
    posted.length = 0;

    expect(row('a').className).not.toContain('is-selected');
    fireEvent.click(screen.getByText('session a'));
    expect(posted).toEqual([{ type: 'openSession', sessionId: 'a', soft: true }]);
    expect(row('a').className).toContain('is-selected');
    expect(row('b').className).not.toContain('is-selected');
  });

  it('keeps a double-clicked session open after the initial soft clicks', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    posted.length = 0;
    const title = screen.getByText('session a');
    fireEvent.click(title, { detail: 1 });
    fireEvent.click(title, { detail: 2 });
    fireEvent.doubleClick(title);
    expect(posted).toEqual([
      { type: 'openSession', sessionId: 'a', soft: true },
      { type: 'openSession', sessionId: 'a', soft: true },
      { type: 'openSession', sessionId: 'a' },
    ]);
    posted.length = 0;
    fireEvent.doubleClick(row('a').querySelector('button')!);
    expect(posted).toEqual([]);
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
  it('draws a running session as three lines with a turning mark', () => {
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
    // Running is the one state with no dot: a pulsing 8px dot was not legible
    // as live work, so the column carries a turning circular-arrows mark.
    expect(el.querySelector('.sidebar-dot')).toBeNull();
    expect(el.querySelector('.sidebar-spinner')).not.toBeNull();
    expect(el.querySelector('.sidebar-status-word')?.textContent).toBe('running');
    expect(el.querySelector('.sidebar-branch')?.textContent).toContain('rpc-2');
    // The worktree is branch-named, so the row draws that name once and says
    // which checkout it is with the chip's glyph.
    expect(el.querySelector('.sidebar-meta-trailing')).toBeNull();
    expect(el.querySelector('.sidebar-branch')?.getAttribute('title')).toBe('worktree rpc-2');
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

  it('draws an unknown session with a mark and a word distinct from idle', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a', { status: 'unknown' })] });
    const el = row('a');
    const dot = el.querySelector('.sidebar-dot');
    expect(dot?.getAttribute('data-state')).toBe('unknown');
    expect(dot?.getAttribute('data-state')).not.toBe('idle');
    expect(el.querySelector('.sidebar-status-word')?.textContent).toBe('status unknown');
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

  it('tells a worktree from a main checkout by the chip glyph, not by a word', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('wt', {
          gitBranch: 'rpc-2',
          worktreePath: '/repos/wt/rpc-2',
          repoRootPath: '/repos/alpha',
        }),
        session('main', { gitBranch: 'main' }),
      ],
    });
    const worktreeChip = row('wt').querySelector('.sidebar-branch') as HTMLElement;
    const mainChip = row('main').querySelector('.sidebar-branch') as HTMLElement;
    // The two glyphs differ by the checked-out box on the end of the fork; the
    // word "worktree" is on neither row.
    expect(worktreeChip.querySelector('rect')).not.toBeNull();
    expect(mainChip.querySelector('rect')).toBeNull();
    expect(row('wt').textContent).not.toContain('worktree');
    expect(worktreeChip.getAttribute('title')).toBe('worktree rpc-2');
    expect(mainChip.getAttribute('title')).toBe('branch main');
    // The glyph is decoration, so the word has to survive in the row's name.
    expect(row('wt').getAttribute('aria-label')).toContain('worktree');
    expect(row('main').getAttribute('aria-label')).not.toContain('worktree');
  });

  it('draws the worktree’s own name only when it is not the branch name again', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('same', {
          gitBranch: 'rpc-2',
          worktreePath: '/repos/wt/rpc-2',
          repoRootPath: '/repos/alpha',
        }),
        session('differs', {
          gitBranch: 'rpc-2',
          worktreePath: '/repos/wt/scratch',
          repoRootPath: '/repos/alpha',
        }),
      ],
    });
    expect(row('same').querySelector('.sidebar-meta-trailing')).toBeNull();
    expect(row('differs').querySelector('.sidebar-meta-trailing')?.textContent).toBe('scratch');
    expect(row('differs').getAttribute('aria-label')).toContain('worktree scratch');
    // Said once in the name, not once as a phrase and again as a bare name.
    expect(row('differs').getAttribute('aria-label')?.match(/scratch/g)).toHaveLength(1);
  });

  it('still marks a worktree whose branch the daemon has no name for', () => {
    // A detached HEAD, or a branch not read yet. Removing the word "worktree"
    // from the row must not leave such a session looking like an ordinary
    // checkout: the chip is drawn anyway, carrying the worktree's own name.
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('detached', {
          worktreePath: '/repos/wt/scratch',
          repoRootPath: '/repos/alpha',
        }),
        session('plain', { repoRootPath: '/repos/alpha' }),
      ],
    });
    const chip = row('detached').querySelector('.sidebar-branch') as HTMLElement;
    expect(chip.querySelector('rect')).not.toBeNull();
    expect(chip.textContent).toBe('scratch');
    expect(chip.getAttribute('title')).toBe('worktree scratch');
    // Once on the row, not once on the chip and again in the trailing segments.
    expect(row('detached').querySelector('.sidebar-meta-trailing')).toBeNull();
    expect(row('detached').getAttribute('aria-label')).toContain('worktree scratch');
    // A session that is neither a worktree nor on a branch draws no chip.
    expect(row('plain').querySelector('.sidebar-branch')).toBeNull();
  });

  it('draws the running mark as a shape, so it survives the motion being taken away', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    const spinner = row('a').querySelector('.sidebar-spinner') as SVGElement;
    expect(spinner).not.toBeNull();
    // Decoration: the status word beside it and the row's own name both say
    // "running", so the mark is not announced a third time.
    expect(spinner.getAttribute('aria-hidden')).toBe('true');
    // Two arcs and two arrowheads. The heads are what make the mark read as a
    // cycle standing still, which is all a reduced-motion reader gets: the
    // stylesheet's universal guard stops the rotation and leaves the shape.
    expect(spinner.querySelectorAll('path')).toHaveLength(2);
    expect(spinner.querySelectorAll('polygon')).toHaveLength(2);
  });

  it('gives every settled state a dot rather than the running mark', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a', { status: 'done' }),
        session('b', { status: 'idle' }),
        session('c', { status: 'needs-input' }),
      ],
    });
    for (const [id, state] of [
      ['a', 'done'],
      ['b', 'idle'],
      ['c', 'needs-you'],
    ] as const) {
      expect(row(id).querySelector('.sidebar-spinner')).toBeNull();
      expect(row(id).querySelector('.sidebar-dot')?.getAttribute('data-state')).toBe(state);
    }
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
          lastActivityAt: new Date(FIXTURE_NOW - 4 * DAY_MS).toISOString(),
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

  it('shows current times after a hidden view is re-shown, not the ones it was parked with', () => {
    // A hidden webview has its timers throttled or suspended, so the tick above
    // cannot be assumed to have run: the clock moves here without any timer
    // firing, which is what that suspension looks like from inside the view.
    vi.useFakeTimers();
    const started = Date.now();
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a', { lastActivityAt: new Date(started).toISOString() })] });
    expect(row('a').querySelector('.sidebar-session-time')?.textContent).toBe('now');

    setVisibility('hidden');
    vi.setSystemTime(started + 5 * MINUTE_MS);
    // The host's catch-up push lands while the view is still hidden.
    push({ type: 'sessions', sessions: [session('a', { lastActivityAt: new Date(started).toISOString() })] });
    expect(row('a').querySelector('.sidebar-session-time')?.textContent).toBe('5m');

    vi.setSystemTime(started + 12 * MINUTE_MS);
    setVisibility('visible');
    expect(row('a').querySelector('.sidebar-session-time')?.textContent).toBe('12m');
  });
});

describe('Sidebar empty state', () => {
  it('says the list is empty and how to fill it, rather than rendering blank', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [] });
    expect(screen.getByText('No agent sessions yet.')).toBeDefined();
    expect(screen.getByText('Run "SessionPlane: New Session" to start one.')).toBeDefined();
  });

  it('says instead that the scope is hiding everything, when that is what happened', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a', { status: 'done' })] });
    push({ type: 'scope', scope: 'active' });
    expect(screen.queryByText('No agent sessions yet.')).toBeNull();
    expect(screen.getByText(/hidden by the Active filter/)).toBeDefined();
  });

  it('says why the list is empty outside the tree, where a reader will hear it', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [] });

    // A role="none" list item inside a role="tree" is content an assistive
    // technology may drop entirely, which is exactly the reader who most needs
    // to be told why there is nothing to read.
    const message = screen.getByText('No agent sessions yet.');
    const treeElement = document.querySelector('[role="tree"]');
    expect(treeElement?.contains(message)).toBe(false);
    const status = document.querySelector('[role="status"]');
    expect(status).not.toBeNull();
    expect(status?.contains(message)).toBe(true);
    expect(status?.textContent).toContain('Run "SessionPlane: New Session" to start one.');
  });

  it('says a search matched nothing outside the tree too', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    fireEvent.click(document.querySelector('.sidebar-search-open') as HTMLElement);
    fireEvent.change(document.querySelector('.sidebar-search-input') as HTMLInputElement, {
      target: { value: 'nothing like this' },
    });

    const message = screen.getByText('No sessions match that search.');
    expect(document.querySelector('[role="tree"]')?.contains(message)).toBe(false);
    expect(document.querySelector('[role="status"]')?.contains(message)).toBe(true);
  });

  it('keeps the connecting and reconnecting states out of the tree as well', () => {
    render(<Sidebar />);
    const connecting = screen.getByText('Connecting to daemon…');
    expect(document.querySelector('[role="tree"]')?.contains(connecting)).toBe(false);
    expect(document.querySelector('[role="status"]')?.contains(connecting)).toBe(true);
  });

  it('keeps the live region mounted while it has nothing to say', () => {
    render(<Sidebar />);
    // The first push clears the connecting state. If the region unmounted with
    // it, the next status would arrive with its text already inside a freshly
    // created container — one mutation of the parent rather than a change
    // inside a region under observation, which is the case a screen reader
    // skips. So the container has to outlive its contents.
    push({ type: 'sessions', sessions: [session('a')] });
    const status = document.querySelector('[role="status"]');
    expect(status).not.toBeNull();
    expect(status?.textContent).toBe('');

    push({ type: 'status', text: 'Reconnecting to daemon…' });
    // Same element, now holding the announcement.
    expect(document.querySelector('[role="status"]')).toBe(status);
    expect(status?.textContent).toContain('Reconnecting to daemon…');
  });
});

describe('Sidebar list structure', () => {
  it('collects an expanded project’s sessions into one block, per group', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a'),
        session('b'),
        session('c', { project: { rootPath: '/repos/beta', name: 'beta' } }),
      ],
    });
    const blocks = [...document.querySelectorAll('.sidebar-session-block')];
    expect(blocks).toHaveLength(2);
    expect(blocks[0].querySelectorAll('.sidebar-session')).toHaveLength(2);
    // The block is what the mock insets and rules off, so it has to sit
    // between the group header and whatever follows it.
    expect(blocks[0].previousElementSibling?.querySelector('.sidebar-group')).not.toBeNull();
  });

  it('dims a collapsed group’s name, and only while it is collapsed', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    expect(groupRow('alpha').querySelector('.sidebar-group-name')?.className).not.toContain(
      'is-collapsed',
    );
    fireEvent.click(groupRow('alpha'));
    expect(groupRow('alpha').querySelector('.sidebar-group-name')?.className).toContain(
      'is-collapsed',
    );
  });
});

const SIDEBAR_SRC_DIR = resolve(process.cwd(), 'src/sidebar');
const SIDEBAR_CSS_PATH = resolve(SIDEBAR_SRC_DIR, 'sidebar.css');

/**
 * Installs the real stylesheet so the assertions below read a computed style
 * rather than the source text: jsdom resolves the cascade for these properties,
 * so a later rule that overrode one of them would be caught. It does no layout,
 * so what is asserted is which declarations reach an element, never a pixel.
 * The token import is dropped because jsdom will not fetch it, and nothing here
 * turns on a colour.
 */
function installStylesheet(): void {
  const style = document.createElement('style');
  style.id = 'sidebar-stylesheet';
  style.textContent = readFileSync(SIDEBAR_CSS_PATH, 'utf8').replace(/@import[^;]*;/g, '');
  document.head.append(style);
}

describe('sidebar stylesheet', () => {
  beforeEach(() => {
    installStylesheet();
  });

  // jsdom parses no animation shorthand, so these read the stylesheet source
  // the way the reduced-motion suite does.
  it('turns the running mark on a keyframe the token layer defines', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/sidebar/sidebar.css'), 'utf8');
    const tokens = readFileSync(resolve(process.cwd(), 'src/tokens.css'), 'utf8');
    const rule = /\.sidebar-spinner\s*\{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(rule, 'no .sidebar-spinner rule in the sidebar stylesheet').not.toBe('');
    expect(/animation:\s*va-spin\s+[\d.]+m?s\s+linear\s+infinite/.test(rule)).toBe(true);
    // The rotation turns about the middle of the glyph, not the origin of its
    // box, which is where an SVG element's default would put it.
    expect(/transform-origin:\s*50%\s+50%/.test(rule)).toBe(true);
    expect(/@keyframes\s+va-spin\s*\{/.test(tokens)).toBe(true);
    // The mark holds one column width whatever the row does around it.
    expect(/flex:\s*none/.test(rule)).toBe(true);
  });

  it('truncates the running activity line head-first, so its tail survives', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a', {
          activity: { summary: 'editing packages/protocol/src/decode.ts', kind: 'running' },
        }),
      ],
    });
    const text = row('a').querySelector('.sidebar-activity-text') as HTMLElement;
    const computed = getComputedStyle(text);
    // Right-to-left flow puts the overflow, and so the ellipsis, at the head;
    // text-align keeps the visible text against the same edge as the lines
    // above it rather than against the right one.
    expect(computed.direction).toBe('rtl');
    expect(computed.textAlign).toBe('left');
    expect(computed.textOverflow).toBe('ellipsis');
    expect(computed.overflow).toBe('hidden');
  });

  it('isolates the activity sentence, so its punctuation is not reordered', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [session('a', { activity: { summary: 'running tests (2 failed)', kind: 'running' } })],
    });
    const prose = row('a').querySelector('.sidebar-activity-prose') as HTMLElement;
    // Without an isolate, the right-to-left box above would migrate the
    // trailing parenthesis to the other end of the line.
    expect(prose.tagName).toBe('BDI');
    expect(getComputedStyle(prose).unicodeBidi).toBe('isolate');
    expect(prose.textContent).toBe('running tests (2 failed)');
  });

  it('ellipsizes the meta line where the text is, not on the boxes around it', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a', {
          gitBranch: 'feature/a-branch-name-nobody-would-choose-but-someone-will',
          diffStat: { added: 123456, removed: 654321, files: 999 },
        }),
      ],
    });
    // text-overflow does nothing on a flex container, so it has to sit on the
    // elements holding the text: the branch name and each trailing fact.
    for (const selector of ['.sidebar-branch-name', '.sidebar-meta-trailing']) {
      const el = row('a').querySelector(selector) as HTMLElement;
      const computed = getComputedStyle(el);
      expect(computed.textOverflow, selector).toBe('ellipsis');
      expect(computed.overflow, selector).toBe('hidden');
      expect(computed.whiteSpace, selector).toBe('nowrap');
      expect(computed.display, `${selector} must hold text, not lay out boxes`).not.toBe('flex');
    }
  });

  it('rules an expanded project’s sessions off from the group row below them', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a'),
        session('b', {
          project: { rootPath: '/repos/beta', name: 'beta' },
          lastActivityAt: new Date(FIXTURE_NOW - 4 * DAY_MS).toISOString(),
        }),
        // Auto-archived, so a second group row closes the list.
        session('stale', {
          status: 'done',
          turnCount: 1,
          assistantTurnCount: 1,
          diffStat: { added: 0, removed: 0, files: 0 },
          lastActivityAt: new Date(FIXTURE_NOW - 5 * DAY_MS).toISOString(),
        }),
      ],
    });
    // Closing beta puts its group row directly under alpha's session block and
    // directly above the Archived bucket, which is both cases in one list.
    fireEvent.click(groupRow('beta'));
    const block = document.querySelector('.sidebar-session-block') as HTMLElement;
    expect(getComputedStyle(block).padding).toBe('8px 0px 6px');
    // The major rule opens the block and closes it on the next group row.
    // Which token lands is what says which rule won; jsdom resolves no custom
    // property, so the token name is the value read back.
    expect(getComputedStyle(block).borderTopColor).toBe('var(--va-sidebar-divider)');
    expect(getComputedStyle(block).borderTopWidth).toBe('1px');
    const after = block.nextElementSibling?.querySelector('.sidebar-group') as HTMLElement;
    expect(getComputedStyle(after).borderTopColor).toBe('var(--va-sidebar-divider)');
    // Two closed groups in a row read as one block, so the rule between them
    // is the minor one.
    const archived = groupRow('Archived');
    expect(getComputedStyle(archived).borderTopColor).toBe('var(--va-sidebar-divider-minor)');
  });

  it('draws every colour through the shared token layer, never a literal', () => {
    // rgb()/hsl() and the named colours are as much a hard-coded colour as a
    // hex is, and a colour written into an inline SVG in the TSX escapes a
    // stylesheet check entirely. currentcolor is not a colour of its own.
    // The name alternatives are fenced against hyphens too, so a property like
    // white-space is not read as the colour "white".
    const literal =
      /#[0-9a-fA-F]{3,8}\b|(?<![\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(|(?<![\w-])(?:aqua|black|blue|brown|coral|crimson|cyan|fuchsia|gold|gray|grey|green|indigo|ivory|lime|magenta|maroon|navy|olive|orange|orchid|pink|plum|purple|red|salmon|silver|tan|teal|tomato|violet|wheat|white|yellow)(?![\w-])/;
    const offenders: string[] = [];
    for (const file of readdirSync(SIDEBAR_SRC_DIR)) {
      const path = resolve(SIDEBAR_SRC_DIR, file);
      const source = readFileSync(path, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      for (const line of source.split('\n')) {
        if (literal.test(line)) offenders.push(`${path}: ${line.trim()}`);
      }
    }
    expect(offenders, 'the sidebar hard-codes a colour instead of using a token').toEqual([]);
  });
});

/** The tree container the rows live in. */
function tree(): HTMLElement {
  return document.querySelector('[role="tree"]') as HTMLElement;
}

/** Every row that takes part in the tree, in the order it is rendered. */
function treeItems(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')];
}

function press(key: string, init: Partial<KeyboardEventInit> = {}): void {
  fireEvent.keyDown(document.activeElement ?? tree(), { key, ...init });
}

/**
 * The pin shortcut as a keyboard actually delivers it. It is matched by key
 * code rather than by the character produced, because Alt on macOS produces a
 * different character for every letter.
 */
const PIN_KEY_INIT = { key: 'p', code: 'KeyP', altKey: true };

/** Sends the pin shortcut to an element, handing back the event it built. */
function pinKeyEvent(target: Element): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...PIN_KEY_INIT });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

function pressPin(): void {
  press(PIN_KEY_INIT.key, PIN_KEY_INIT);
}

/**
 * Three sessions in two projects, each a minute apart so the order the rows
 * come out in is the fixture's rather than whatever the clock did between two
 * calls to Date.now(): alpha holds a then b, and beta holds c.
 */
function ordered(): Session[] {
  return [
    session('a', { lastActivityAt: new Date(Date.now() - MINUTE_MS).toISOString() }),
    session('b', { lastActivityAt: new Date(Date.now() - 2 * MINUTE_MS).toISOString() }),
    session('c', {
      project: { rootPath: '/repos/beta', name: 'beta' },
      lastActivityAt: new Date(Date.now() - 3 * MINUTE_MS).toISOString(),
    }),
  ];
}

function chip(label: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>('.sidebar-chip')].find((el) =>
    el.textContent?.startsWith(label),
  );
  expect(found, `no scope chip for ${label}`).toBeDefined();
  return found as HTMLElement;
}

describe('Sidebar tree semantics', () => {
  it('names a session row after the session, not after the controls inside it', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        busySession('a', {
          title: 'Refactor auth',
          gitBranch: 'rpc-2',
          lastActivityAt: new Date(Date.now() - 2 * MINUTE_MS).toISOString(),
        }),
      ],
    });

    // Without a name of its own the row is named from its contents, and the
    // twisty and the pin are contents: Chromium computes "Show tasks Refactor
    // auth 2m Pin session Running" for the row as it stood, opening with a
    // control label that contradicts the aria-expanded state beside it. The
    // name is spelled out instead, from the row's own lines.
    const label = row('a').getAttribute('aria-label');
    expect(label).toBe('Refactor auth, running, 2m, branch rpc-2, Context unavailable');
    expect(label).not.toContain('Show tasks');
    expect(label).not.toContain('Pin session');

    // The controls keep their own names — they are still there to be found.
    expect(twisty('a').getAttribute('aria-label')).toBe('Show tasks');
    expect(row('a').querySelector('.sidebar-pin')?.getAttribute('aria-label')).toBe('Pin session');
  });

  it('carries the whole row into the name, including the activity line', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a', {
          title: 'Refactor auth',
          status: 'needs-input',
          gitBranch: 'rpc-2',
          lastActivityAt: new Date(Date.now() - 2 * MINUTE_MS).toISOString(),
          activity: { kind: 'needs-input', summary: 'approve 3 file edits' },
        }),
      ],
    });
    expect(row('a').getAttribute('aria-label')).toBe(
      'Refactor auth, needs you, 2m, branch rpc-2, Context unavailable, approve 3 file edits',
    );
  });

  it('puts the whole of a row’s status in its tooltip, a fact per line', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a', {
          title: 'Refactor auth',
          gitBranch: 'rpc-2',
          lastActivityAt: new Date(Date.now() - (2 * MINUTE_MS + 5_000)).toISOString(),
          diffStat: { added: 312, removed: 44, files: 7 },
          activity: { summary: 'editing packages/protocol/src/decode.ts', kind: 'running' },
        }),
      ],
    });

    // The three drawn lines all ellipsize, and the project path is not drawn on
    // the row at all — it is on the group header the row sits under, which is
    // off screen once the list is scrolled.
    expect(tooltip('a')?.split('\n')).toEqual([
      'Refactor auth',
      'running · 2m',
      'branch rpc-2',
      '+312 −44',
      'editing packages/protocol/src/decode.ts',
      '/repos/alpha',
      'id a',
      'runner Claude',
      'auth local CLI credentials',
      'context unavailable',
    ]);
  });

  it('shows compact context usage or an explicit unavailable state on every session row', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('measured', { contextUsage: { usedTokens: 42_000, maxTokens: 200_000 } }),
        session('unknown'),
      ],
    });
    expect(row('measured').querySelector('.sidebar-context-usage')?.textContent).toBe('Context 42k');
    expect(row('unknown').querySelector('.sidebar-context-usage')?.textContent).toBe('Context unavailable');
  });

  it('keeps the tooltip and the accessible name as two separate strings', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a', { title: 'Refactor auth' })] });
    // The pointer reads lines; a reader hears clauses, and hears them from the
    // row's own name. Neither is built from the other, and the tooltip stays
    // off the row so it never becomes the row's accessible description.
    expect(tooltip('a')).toContain('\n');
    expect(row('a').getAttribute('aria-label')).not.toContain('\n');
    expect(row('a').hasAttribute('title')).toBe(false);
  });

  it('tells a task row’s tooltip what kind of work it is and how it is going', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a', {
          tasks: [
            {
              taskId: 't1',
              kind: 'subagent',
              state: 'running',
              label: 'Map every v1 call site in the daemon and report back',
              startedAt: new Date(Date.now() - MINUTE_MS).toISOString(),
            },
          ],
        }),
      ],
    });
    fireEvent.click(row('a').querySelector('.sidebar-twisty') as HTMLElement);
    const body = taskRow('t1').querySelector('.sidebar-task-body');
    const lines = body?.getAttribute('title')?.split('\n') ?? [];
    expect(lines[0]).toBe('subagent, Map every v1 call site in the daemon and report back');
    expect(lines).toContain('running');
    // Same rule as the session row: the tooltip hangs on the body, not the row.
    expect(taskRow('t1').hasAttribute('title')).toBe(false);
  });

  it('draws what a subagent has spent in a slot of its own on the title line', () => {
    // B46: delegated work is where a session's tokens go, so the figure is on
    // the row rather than buried in the metrics line, where a sidebar narrow
    // enough to need an ellipsis cut it off long before it was reached.
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a', {
          tasks: [
            {
              taskId: 't1',
              kind: 'subagent',
              state: 'running',
              label: 'Map every v1 call site in the daemon and report back',
              stepCount: 41,
              tokens: 38_400,
            },
          ],
        }),
      ],
    });
    fireEvent.click(row('a').querySelector('.sidebar-twisty') as HTMLElement);
    const task = taskRow('t1');
    expect(task.querySelector('.sidebar-task-tokens')?.textContent).toBe('38k tok');
    // It sits on the title line, beside the title, not on the metrics line.
    const headline = task.querySelector('.sidebar-task-headline');
    expect(headline?.querySelector('.sidebar-task-tokens')).not.toBeNull();
    expect(task.querySelector('.sidebar-task-detail')?.textContent).toBe('41 steps');
    // Not in colour or position alone: the unit is written beside the number,
    // and the whole figure is in the row's name and its tooltip in words.
    expect(task.getAttribute('aria-label')).toContain('38,400 tokens');
    expect(
      task.querySelector('.sidebar-task-body')?.getAttribute('title'),
    ).toContain('38,400 tokens');
  });

  it('draws no token slot at all for a row whose source reported no figure', () => {
    // A row recovered from a sidecar carries no metrics. The row says nothing
    // about tokens rather than showing a dash or a zero, either of which would
    // claim the subagent cost nothing.
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a', {
          tasks: [
            {
              taskId: 'a1',
              kind: 'subagent',
              state: 'closed',
              origin: 'transcript',
              label: 'Map every v1 call site',
            },
          ],
        }),
      ],
    });
    fireEvent.click(row('a').querySelector('.sidebar-twisty') as HTMLElement);
    const task = taskRow('a1');
    expect(task.querySelector('.sidebar-task-tokens')).toBeNull();
    expect(task.textContent).not.toContain('tok');
    expect(task.getAttribute('aria-label')).not.toContain('token');
  });

  it('gives a failed row the runner’s own words, in the tooltip and in the name', () => {
    // The daemon holds the runner's error text on the session while the failure
    // stands, and the chat panel opens on it as a banner. A row in the list has
    // no line to spare for it, so the pointer gets it as a tooltip and a reader
    // gets it at the end of the row's name.
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a', {
          title: 'Refactor auth',
          status: 'error',
          lastActivityAt: new Date(Date.now() - 2 * MINUTE_MS).toISOString(),
          statusDetail: 'spawn claude ENOENT',
        }),
      ],
    });

    expect(tooltip('a')?.split('\n')).toContain('error: spawn claude ENOENT');
    expect(row('a').getAttribute('aria-label')).toBe(
      'Refactor auth, failed, 2m, Context unavailable, error: spawn claude ENOENT',
    );
    // A title on the row itself would be its accessible description, and the
    // name already ends in the same text: the row would be read out with its
    // error twice over.
    expect(row('a').hasAttribute('title')).toBe(false);
  });

  it('leaves the error line out of the tooltip when the daemon has no failure text', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a', {
          title: 'Refactor auth',
          status: 'error',
          lastActivityAt: new Date(Date.now() - 2 * MINUTE_MS).toISOString(),
        }),
      ],
    });

    // The row still has a tooltip — it carries the whole of the row's status —
    // but nothing in it opens with "error:".
    expect(tooltip('a')?.split('\n')).toEqual([
      'Refactor auth',
      'failed · 2m',
      '/repos/alpha',
      'id a',
      'runner Claude',
      'auth local CLI credentials',
      'context unavailable',
    ]);
    expect(tooltip('a')).not.toContain('error:');
    expect(row('a').getAttribute('aria-label')).toBe('Refactor auth, failed, 2m, Context unavailable');
  });

  it('drops the detail again once the session is recovered', () => {
    // The daemon clears statusDetail as soon as the session is driven again, so
    // the row has to let go of it rather than keeping the tooltip from the
    // failure it has moved on from.
    render(<Sidebar />);
    const lastActivityAt = new Date(Date.now() - 2 * MINUTE_MS).toISOString();
    push({
      type: 'sessions',
      sessions: [session('a', { status: 'error', lastActivityAt, statusDetail: 'spawn claude ENOENT' })],
    });
    expect(tooltip('a')).toContain('error: spawn claude ENOENT');

    // The push that follows carries no statusDetail at all, which is how the
    // daemon reports a session it has cleared the failure from.
    push({ type: 'sessionUpsert', session: session('a', { status: 'running', lastActivityAt }) });
    expect(tooltip('a')).not.toContain('ENOENT');
    expect(row('a').getAttribute('aria-label')).not.toContain('ENOENT');
  });

  it('states the tree, its rows, their depth and their place', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a'), session('b')] });

    expect(tree().getAttribute('aria-label')).toBe('Agent sessions');
    const items = treeItems();
    // The project header, the Today subgroup both sessions fall into under the
    // All scope, then the two sessions themselves.
    expect(items).toHaveLength(4);
    const [group, today, first, second] = items;
    expect(group.getAttribute('aria-level')).toBe('1');
    expect(group.getAttribute('aria-expanded')).toBe('true');
    expect(today.getAttribute('aria-level')).toBe('2');
    expect(today.getAttribute('aria-expanded')).toBe('true');
    expect(first.getAttribute('aria-level')).toBe('3');
    expect(first.getAttribute('aria-posinset')).toBe('1');
    expect(first.getAttribute('aria-setsize')).toBe('2');
    expect(second.getAttribute('aria-posinset')).toBe('2');
  });

  it('marks the open session row as the selected one', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a'), session('b')] });
    expect(row('a').getAttribute('aria-selected')).toBe('false');
    fireEvent.click(row('a'));
    expect(row('a').getAttribute('aria-selected')).toBe('true');
    expect(row('b').getAttribute('aria-selected')).toBe('false');
  });

  it('offers a footer row no expansion, because it has nothing behind it', () => {
    render(<Sidebar />);
    push({ type: 'workspaceRoots', roots: ['/repos/alpha'] });
    push({
      type: 'sessions',
      sessions: [session('a'), session('b', { project: { rootPath: '/repos/beta', name: 'beta' } })],
    });
    push({ type: 'scope', scope: 'workspace' });
    expect(groupRow('beta').hasAttribute('aria-expanded')).toBe(false);
  });

  it('keeps one tab stop in the list and moves it with the focus', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: ordered() });
    const tabbable = (): HTMLElement[] => treeItems().filter((el) => el.tabIndex === 0);
    expect(tabbable()).toHaveLength(1);
    expect(tabbable()[0]).toBe(treeItems()[0]);

    treeItems()[0].focus();
    // Alpha's Today subgroup, then the row itself — the two sessions in
    // `ordered()` fall in the same open bucket, one level deeper than before
    // B-sidebar-time-subgroups.
    press('ArrowDown');
    press('ArrowDown');
    expect(tabbable()).toHaveLength(1);
    expect(tabbable()[0]).toBe(row('a'));
  });
});

describe('Sidebar keyboard navigation', () => {
  function renderTwoProjects(): void {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: ordered() });
    treeItems()[0].focus();
  }

  it('walks the rows with the arrow keys and jumps with Home and End', () => {
    renderTwoProjects();
    // Alpha's Today subgroup comes first, one level under the project header.
    press('ArrowDown');
    press('ArrowDown');
    expect(document.activeElement).toBe(row('a'));
    press('ArrowDown');
    expect(document.activeElement).toBe(row('b'));
    press('ArrowUp');
    expect(document.activeElement).toBe(row('a'));
    press('End');
    expect(document.activeElement).toBe(treeItems().at(-1));
    press('Home');
    expect(document.activeElement).toBe(treeItems()[0]);
    // The ends of the list are ends, not wrap-arounds.
    press('ArrowUp');
    expect(document.activeElement).toBe(treeItems()[0]);
  });

  it('collapses with left, expands with right, and steps in and out of a group', () => {
    renderTwoProjects();
    press('ArrowLeft');
    expect(groupRow('alpha').getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('session a')).toBeNull();

    press('ArrowRight');
    expect(groupRow('alpha').getAttribute('aria-expanded')).toBe('true');
    // A second right steps into the group, onto the Today time subgroup it
    // opens with by default rather than straight onto a session.
    press('ArrowRight');
    const today = groupRow('Today');
    expect(document.activeElement).toBe(today);
    // A third steps into that subgroup, which is open by default too.
    press('ArrowRight');
    expect(document.activeElement).toBe(row('a'));
    // Left from a child goes back up to the row it sits under — the time
    // subgroup, not the project header two levels up.
    press('ArrowLeft');
    expect(document.activeElement).toBe(today);
  });

  it('opens a session with Enter and toggles a group with Space', () => {
    renderTwoProjects();
    posted.length = 0;
    // Alpha's Today subgroup comes first, one level under the project header.
    press('ArrowDown');
    press('ArrowDown');
    press('Enter');
    expect(posted).toEqual([{ type: 'openSession', sessionId: 'a', soft: true }]);
    expect(row('a').className).toContain('is-selected');

    press('Home');
    press(' ');
    expect(groupRow('alpha').getAttribute('aria-expanded')).toBe('false');
  });

  it('toggles a pin from the focused row, which no context menu is needed for', () => {
    renderTwoProjects();
    posted.length = 0;
    // Alpha's Today subgroup comes first, one level under the project header.
    press('ArrowDown');
    press('ArrowDown');
    pressPin();
    expect(posted).toEqual([{ type: 'setPinned', sessionId: 'a', pinned: true }]);

    // The host answers with the pins it stored, and the row asks for the
    // opposite from then on.
    push({ type: 'pinned', sessionIds: ['a'] });
    posted.length = 0;
    row('a').focus();
    pressPin();
    expect(posted).toEqual([{ type: 'setPinned', sessionId: 'a', pinned: false }]);
  });

  it('announces the pin shortcut on the rows that have a pin, and nowhere else', () => {
    renderTwoProjects();
    // aria-keyshortcuts states the shortcuts of the element carrying it, so it
    // names the pin and not the arrow keys, which belong to the tree pattern
    // and are not shortcuts at all.
    expect(tree().hasAttribute('aria-keyshortcuts')).toBe(false);
    expect(row('a').getAttribute('aria-keyshortcuts')).toBe('Alt+P');
    expect(groupRow('alpha').hasAttribute('aria-keyshortcuts')).toBe(false);
  });

  it('leaves a capital P to the search, which every other printable key opens', () => {
    renderTwoProjects();
    posted.length = 0;
    press('ArrowDown');
    // A bare printable key belongs to type-to-search, so a session whose title
    // starts with a capital P is reachable by typing it.
    press('P', { shiftKey: true });
    expect(posted).toEqual([]);
    const input = document.querySelector('.sidebar-search-input') as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.value).toBe('P');
  });

  it('claims the pin shortcut only on a session row, leaving a group row to VS Code', () => {
    renderTwoProjects();
    posted.length = 0;
    // Focus is on the alpha group row, which has no pin. The keystroke is not
    // claimed at all rather than swallowed as a silent no-op.
    const event = pinKeyEvent(treeItems()[0]);
    expect(posted).toEqual([]);
    expect(event.defaultPrevented).toBe(false);
  });

  it('leaves modified keystrokes to VS Code', () => {
    renderTwoProjects();
    press('ArrowDown', { ctrlKey: true });
    expect(document.activeElement).toBe(treeItems()[0]);
    // Alt belongs to VS Code too, apart from the one combination the rows claim.
    press('ArrowDown', { altKey: true, code: 'ArrowDown' });
    expect(document.activeElement).toBe(treeItems()[0]);
  });
});

describe('Sidebar search', () => {
  it('opens on a printable keystroke and filters the list by what is typed', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [session('a', { title: 'decode frames' }), session('b', { title: 'encode audio' })],
    });
    treeItems()[0].focus();
    press('d');

    const input = document.querySelector('.sidebar-search-input') as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.value).toBe('d');
    fireEvent.change(input, { target: { value: 'decode' } });
    expect(screen.queryByText('decode frames')).not.toBeNull();
    expect(screen.queryByText('encode audio')).toBeNull();
  });

  it('says the search is what emptied the list', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    fireEvent.click(document.querySelector('.sidebar-search-open') as HTMLElement);
    const input = document.querySelector('.sidebar-search-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'nothing like this' } });
    expect(screen.getByText('No sessions match that search.')).toBeDefined();
  });

  it('opens when the host asks for it, from the title-bar button', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    expect(document.querySelector('.sidebar-search-input')).toBeNull();
    push({ type: 'focusSearch' });
    expect(document.querySelector('.sidebar-search-input')).not.toBeNull();
  });

  it('clears and closes on Escape, handing focus back to the list', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: ordered() });
    treeItems()[0].focus();
    // Alpha's Today subgroup comes first, one level under the project header.
    press('ArrowDown');
    press('ArrowDown');
    press('x');
    const input = document.querySelector('.sidebar-search-input') as HTMLInputElement;
    expect(input.value).toBe('x');

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(document.querySelector('.sidebar-search-input')).toBeNull();
    expect(document.activeElement).toBe(row('a'));
    // The list is whole again, not still filtered by what was typed.
    expect(screen.queryByText('session b')).not.toBeNull();
  });

  it('restores focus to the row current when Escape is pressed, not when search opened', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: ordered() });
    treeItems()[0].focus();
    // Alpha's Today subgroup comes first, one level under the project header.
    press('ArrowDown');
    press('ArrowDown');
    expect(document.activeElement).toBe(row('a'));

    // The search opens from row a and then filters row a away, so the list
    // moved under the field: the tab stop is on beta's group row by the time
    // Escape arrives. Focus belongs on the row the filtered list is actually
    // sitting on, not on the one the field was opened from, which the user has
    // not been able to see since they started typing.
    press('c');
    const input = document.querySelector('.sidebar-search-input') as HTMLInputElement;
    expect(input.value).toBe('c');
    expect(screen.queryByText('session a')).toBeNull();
    // The view hands the field the keyboard on a microtask, which a synchronous
    // act() does not drain, so the test puts focus where a browser would have.
    act(() => {
      input.focus();
    });
    const beta = groupRow('beta');

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(document.querySelector('.sidebar-search-input')).toBeNull();
    expect(document.activeElement).toBe(beta);
    expect(document.activeElement).not.toBe(row('a'));
  });
});

describe('Sidebar focus recovery', () => {
  it('follows the focus to a standing row when the focused one is removed', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: ordered() });
    treeItems()[0].focus();
    // Alpha's Today subgroup comes first, one level under the project header.
    press('ArrowDown');
    press('ArrowDown');
    expect(document.activeElement).toBe(row('a'));

    // The host says that session is gone. Its row unmounts under the focus,
    // which fires no event of any kind: without the repair the keyboard lands
    // on the document body and the arrow keys go dead.
    push({ type: 'sessionRemoved', sessionId: 'a' });
    expect(document.activeElement).not.toBe(document.body);
    expect(treeItems()).toContain(document.activeElement);
  });

  it('recovers focus when a scope change filters the focused row away', () => {
    render(<Sidebar />);
    push({ type: 'workspaceRoots', roots: ['/repos/beta'] });
    push({ type: 'sessions', sessions: ordered() });
    row('a').focus();

    push({ type: 'scope', scope: 'workspace' });
    expect(screen.queryByText('session a')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(treeItems()).toContain(document.activeElement);
  });

  it('keeps focus on a row that an activity update reordered under it', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: ordered() });
    // Session b sits second in its project, behind a. The user is on it.
    const before = row('b');
    act(() => {
      before.focus();
    });
    expect(document.activeElement).toBe(before);

    // b does something, which promotes it to the head of its project group.
    // The rows are all still here — only their order changed — so the keyboard
    // has no business leaving the row the user was on.
    push({
      type: 'sessionUpsert',
      session: session('b', { lastActivityAt: new Date().toISOString() }),
    });
    expect(treeItems().indexOf(row('b'))).toBeLessThan(treeItems().indexOf(row('a')));
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(row('b'));
  });

  it('moves focus to the session when its twisty closes over the focused task', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    fireEvent.click(twisty('a'));
    act(() => {
      taskRow('t2').focus();
    });

    // Closing the session takes the focused row away. The ARIA practices put
    // focus on the parent, which is the row the user just acted on — not on
    // the first row of the whole sidebar, which here is the project header.
    fireEvent.click(twisty('a'));
    expect(taskRows()).toHaveLength(0);
    expect(document.activeElement).toBe(row('a'));
    expect(document.activeElement).not.toBe(treeItems()[0]);
    expect(row('a').tabIndex).toBe(0);
  });

  it('moves focus to the session when its runner detaches under the focused task', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    fireEvent.click(twisty('a'));
    act(() => {
      taskRow('t1').focus();
    });

    // The runner detached: the task list is unknown again, so the expansion is
    // clamped shut and the rows go with it.
    push({ type: 'sessionUpsert', session: session('a', { liveness: 'cold' }) });
    expect(taskRows()).toHaveLength(0);
    expect(document.activeElement).toBe(row('a'));
    expect(document.activeElement).not.toBe(treeItems()[0]);
  });

  it('follows a pinned session into the Pinned group rather than staying behind', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a'), session('b')] });
    act(() => {
      row('a').focus();
    });
    pinKeyEvent(row('a'));
    expect(posted).toContainEqual({ type: 'setPinned', sessionId: 'a', pinned: true });

    // The host answers, and the pin renames the row: a row id embeds the group
    // it is drawn in, so session a's row has a new id under the Pinned group.
    // It is the same row the user was on, and the one they just acted on, so
    // that is where focus goes — not to the project group it left.
    push({ type: 'pinned', sessionIds: ['a'] });
    const moved = row('a');
    expect(treeItems().indexOf(moved)).toBe(treeItems().indexOf(groupRow('Pinned')) + 1);
    expect(document.activeElement).toBe(moved);
    expect(moved.tabIndex).toBe(0);
    expect(groupRow('alpha').tabIndex).toBe(-1);
  });

  it('follows an unpin back out of the Pinned group', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a'), session('b')] });
    push({ type: 'pinned', sessionIds: ['a'] });
    act(() => {
      row('a').focus();
    });
    pinKeyEvent(row('a'));
    push({ type: 'pinned', sessionIds: [] });

    expect(document.activeElement).toBe(row('a'));
  });

  it('follows a focused task row when the session it hangs off moves', () => {
    // A task row's id is built from its session row's, so pinning renames it
    // too. The row the keyboard was on is still there under the same task.
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    fireEvent.click(twisty('a'));
    act(() => {
      taskRow('t1').focus();
    });

    push({ type: 'pinned', sessionIds: ['a'] });
    expect(document.activeElement).toBe(taskRow('t1'));
  });

  it('falls back to the nearest surviving ancestor when the focused session is removed outright', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a'), session('b')] });
    act(() => {
      row('a').focus();
    });

    // Nothing to follow: the row is not somewhere else, it is gone. Session b
    // is still in the alpha project's Today subgroup, so that subgroup is the
    // nearest surviving ancestor — not the project header two levels up.
    push({ type: 'sessionRemoved', sessionId: 'a' });
    const today = groupRow('Today');
    expect(document.activeElement).toBe(today);
    expect(today.tabIndex).toBe(0);
  });

  it('gives up a queued restore once the user has put focus somewhere themselves', () => {
    render(<Sidebar />);
    // With no rows to restore to, the queued restore from closing the search
    // stays armed waiting for a list.
    push({ type: 'status', text: 'Reconnecting to daemon…' });
    fireEvent.click(document.querySelector('.sidebar-search-open') as HTMLElement);
    const input = document.querySelector('.sidebar-search-input') as HTMLInputElement;
    fireEvent.keyDown(input, { key: 'Escape' });

    // The user moves on. The list coming back later must not pull the keyboard
    // out of wherever they put it.
    const button = document.querySelector('.sidebar-search-open') as HTMLElement;
    act(() => {
      button.focus();
    });
    push({ type: 'sessions', sessions: ordered() });
    expect(document.activeElement).toBe(button);
  });

  it('expires a queued restore whose rows never came back', () => {
    vi.useFakeTimers();
    render(<Sidebar />);
    push({ type: 'status', text: 'Reconnecting to daemon…' });
    fireEvent.click(document.querySelector('.sidebar-search-open') as HTMLElement);
    const input = document.querySelector('.sidebar-search-input') as HTMLInputElement;
    fireEvent.keyDown(input, { key: 'Escape' });

    // Long enough that the moment the restore belonged to is over. A list
    // arriving now is the daemon reconnecting, not the search closing, and
    // taking focus for it would be an unprompted grab.
    act(() => {
      vi.advanceTimersByTime(PENDING_FOCUS_TTL_MS + 1);
    });
    push({ type: 'sessions', sessions: ordered() });
    expect(document.activeElement).toBe(document.body);
  });
});

describe('Sidebar scope chips', () => {
  it('draws the three scopes with their counts and marks the current one', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [session('a', { status: 'running' }), session('b', { status: 'done' })],
    });
    expect(chip('Active').textContent).toBe('Active1');
    expect(chip('All').textContent).toBe('All2');
    expect(chip('This workspace').textContent).toBe('This workspace');
    expect(chip('All').getAttribute('aria-pressed')).toBe('true');
  });

  it('asks the host for a scope rather than filtering on its own', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a', { status: 'done' })] });
    posted.length = 0;
    fireEvent.click(chip('Active'));
    expect(posted).toEqual([{ type: 'setScope', scope: 'active' }]);
    // Nothing moved until the host answered.
    expect(chip('Active').getAttribute('aria-pressed')).toBe('false');

    push({ type: 'scope', scope: 'active' });
    expect(chip('Active').getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('session a')).toBeNull();
  });
});

describe('Sidebar native context menus', () => {
  it('carries what the session menu’s when-clauses read', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a', { repoRootPath: '/repos/alpha', worktreePath: '/repos/wt/a' }),
        session('b'),
      ],
    });
    push({ type: 'pinned', sessionIds: ['b'] });

    const context = (sessionId: string): Record<string, unknown> =>
      JSON.parse(row(sessionId).dataset.vscodeContext ?? '{}') as Record<string, unknown>;
    expect(context('a')).toEqual({
      webviewSection: 'sessionplaneSession',
      preventDefaultContextMenuItems: true,
      sessionId: 'a',
      sessionplanePinned: false,
      sessionplaneArchived: false,
      sessionplaneWorktree: true,
      sessionplaneNoTranscript: false,
    });
    expect(context('b').sessionplanePinned).toBe(true);
    expect(context('b').sessionplaneWorktree).toBe(false);
  });

  it('carries sessionplaneReadState only when the daemon reports unread, and lists a group\'s unread ids', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('u', { unread: true }),
        session('r', { unread: false }),
        session('old'),
      ],
    });
    const context = (sessionId: string): Record<string, unknown> =>
      JSON.parse(row(sessionId).dataset.vscodeContext ?? '{}') as Record<string, unknown>;
    expect(context('u').sessionplaneReadState).toBe('unread');
    expect(context('r').sessionplaneReadState).toBe('read');
    expect('sessionplaneReadState' in context('old')).toBe(false);
    const group = JSON.parse(groupRow('alpha').dataset.vscodeContext ?? '{}') as Record<string, unknown>;
    expect(group.unreadSessionIds).toEqual(['u']);
    expect(group.sessionplaneHasUnread).toBe(true);
  });

  it('marks a session in the Archived bucket as sessionplaneArchived', () => {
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
          lastActivityAt: new Date(FIXTURE_NOW - 4 * DAY_MS).toISOString(),
        }),
      ],
    });
    const context = (sessionId: string): Record<string, unknown> =>
      JSON.parse(row(sessionId).dataset.vscodeContext ?? '{}') as Record<string, unknown>;
    fireEvent.click(groupRow('Archived'));
    expect(context('a').sessionplaneArchived).toBe(false);
    expect(context('stale').sessionplaneArchived).toBe(true);
  });

  it('reports a pinned session pulled into Archived as not pinned', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('stale', {
          status: 'done',
          turnCount: 1,
          assistantTurnCount: 1,
          diffStat: { added: 0, removed: 0, files: 0 },
          lastActivityAt: new Date(FIXTURE_NOW - 4 * DAY_MS).toISOString(),
        }),
      ],
    });
    // Pinned in globalState, but the auto-archive heuristic still files it
    // in Archived — archive takes precedence over pin for both the group the
    // row lands in and the pinned flag the row itself carries.
    push({ type: 'pinned', sessionIds: ['stale'] });
    const context = (sessionId: string): Record<string, unknown> =>
      JSON.parse(row(sessionId).dataset.vscodeContext ?? '{}') as Record<string, unknown>;
    fireEvent.click(groupRow('Archived'));
    expect(context('stale').sessionplaneArchived).toBe(true);
    expect(context('stale').sessionplanePinned).toBe(false);
  });

  it('names the repo on a project row, and offers no menu on the buckets', () => {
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
          lastActivityAt: new Date(FIXTURE_NOW - 4 * DAY_MS).toISOString(),
        }),
      ],
    });
    // 'stale' auto-archives (it is 4 days old with nothing to show for
    // itself), so the alpha project group lists only 'a' by the time this
    // reads its sessionIds.
    expect(JSON.parse(groupRow('alpha').dataset.vscodeContext ?? '{}')).toEqual({
      webviewSection: 'sessionplaneProject',
      preventDefaultContextMenuItems: true,
      projectPath: '/repos/alpha',
      projectName: 'alpha',
      sessionIds: ['a'],
      sessionplaneArchivable: true,
      unreadSessionIds: [],
      sessionplaneHasUnread: false,
    });
    expect(groupRow('Archived').dataset.vscodeContext).toBeUndefined();
  });
});

describe('Sidebar session removal', () => {
  it('drops a row the host says is gone', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a'), session('b')] });
    push({ type: 'sessionRemoved', sessionId: 'a' });
    expect(screen.queryByText('session a')).toBeNull();
    expect(screen.queryByText('session b')).not.toBeNull();
  });
});

/** The pin control on a session row. */
function pin(sessionId: string): HTMLButtonElement {
  const found = row(sessionId).querySelector<HTMLButtonElement>('.sidebar-pin');
  expect(found, `no pin control on the row for session ${sessionId}`).not.toBeNull();
  return found as HTMLButtonElement;
}

/** The archive control on a session row. */
function archiveToggle(sessionId: string): HTMLButtonElement {
  const found = row(sessionId).querySelector<HTMLButtonElement>('.sidebar-archive');
  expect(found, `no archive control on the row for session ${sessionId}`).not.toBeNull();
  return found as HTMLButtonElement;
}

/** The bulk archive control on a project group row. */
function archiveGroupControl(label: string): HTMLButtonElement {
  const found = groupRow(label).querySelector<HTMLButtonElement>('.sidebar-archive-group');
  expect(found, `no bulk archive control on the group row for ${label}`).not.toBeNull();
  return found as HTMLButtonElement;
}

/** A session old and quiet enough for the auto-archive heuristic to file it under Archived. */
function staleSession(sessionId: string, overrides: Partial<Session> = {}): Session {
  return session(sessionId, {
    status: 'done',
    turnCount: 1,
    assistantTurnCount: 1,
    diffStat: { added: 0, removed: 0, files: 0 },
    lastActivityAt: new Date(FIXTURE_NOW - 4 * DAY_MS).toISOString(),
    ...overrides,
  });
}

/** The one control over how much of the list is on screen. */
function expandAll(): HTMLButtonElement {
  const found = document.querySelector<HTMLButtonElement>('.sidebar-expand-all');
  expect(found, 'no expand/collapse-all control in the header').not.toBeNull();
  return found as HTMLButtonElement;
}

describe('Sidebar expand and collapse all', () => {
  it('shuts every open group on one press, and says which way it goes', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: ordered() });
    expect(groupRow('alpha').getAttribute('aria-expanded')).toBe('true');
    expect(expandAll().getAttribute('aria-label')).toBe('Collapse all');

    fireEvent.click(expandAll());
    expect(groupRow('alpha').getAttribute('aria-expanded')).toBe('false');
    expect(groupRow('beta').getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelectorAll('.sidebar-session')).toHaveLength(0);
    expect(expandAll().getAttribute('aria-label')).toBe('Expand all');
  });

  it('opens the groups and the sessions under them in the same press', () => {
    // A session inside a collapsed group has no row to read the ask off, so an
    // expand-all that only wrote what it could see would need a second press
    // to do what the first one said.
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    fireEvent.click(expandAll());
    expect(groupRow('alpha').getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(expandAll());
    expect(groupRow('alpha').getAttribute('aria-expanded')).toBe('true');
    expect(row('a').getAttribute('aria-expanded')).toBe('true');
    expect(taskRows()).toHaveLength(2);
  });

  it('collapses a session’s open tasks along with everything else', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    fireEvent.click(twisty('a'));
    expect(taskRows()).toHaveLength(2);

    fireEvent.click(expandAll());
    expect(taskRows()).toHaveLength(0);
    fireEvent.click(expandAll());
    expect(taskRows()).toHaveLength(2);
  });

  it('draws no whole-list control when there is no list', () => {
    render(<Sidebar />);
    push({ type: 'status', text: 'Reconnecting to daemon…' });
    expect(document.querySelector('.sidebar-expand-all')).toBeNull();
  });

  it('acts on the groups a search is hiding, not just the rows left standing', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: ordered() });
    // beta is shut by hand, and then hidden behind a search that only alpha
    // matches.
    fireEvent.click(groupRow('beta'));
    expect(groupRow('beta').getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(document.querySelector('.sidebar-search-open') as HTMLElement);
    const input = document.querySelector('.sidebar-search-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'session a' } });
    expect(document.querySelector('[data-group-id="project:/repos/beta"]')).toBeNull();

    // Collapse-all while it is out of sight, then let it back: it must not
    // come back open, which is what a press that only wrote the visible rows
    // would do — its stored state would have gone with the map.
    fireEvent.click(expandAll());
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(groupRow('beta').getAttribute('aria-expanded')).toBe('false');

    // And expand-all reaches it too, from behind the same search.
    fireEvent.click(document.querySelector('.sidebar-search-open') as HTMLElement);
    const again = document.querySelector('.sidebar-search-input') as HTMLInputElement;
    fireEvent.change(again, { target: { value: 'session a' } });
    fireEvent.click(expandAll());
    fireEvent.keyDown(again, { key: 'Escape' });
    expect(groupRow('beta').getAttribute('aria-expanded')).toBe('true');
  });

  it('keeps the toggle out of the scope group, which it is not a member of', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: ordered() });
    const scopes = document.querySelector('.sidebar-chips') as HTMLElement;
    expect(scopes.getAttribute('aria-label')).toBe('Session scope');
    expect(scopes.contains(expandAll())).toBe(false);
  });
});

describe('Sidebar pin control', () => {
  it('pins an unpinned row, and opens nothing while doing it', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    posted.length = 0;
    fireEvent.click(pin('a'));
    // The press belongs to the pin, not to the row it sits on: a click that
    // also opened the chat would make the pin unusable.
    expect(posted).toEqual([{ type: 'setPinned', sessionId: 'a', pinned: true }]);
    expect(row('a').className).not.toContain('is-selected');
  });

  it('unpins a row the host says is pinned', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    push({ type: 'pinned', sessionIds: ['a'] });
    posted.length = 0;
    fireEvent.click(pin('a'));
    expect(posted).toEqual([{ type: 'setPinned', sessionId: 'a', pinned: false }]);
  });

  it('names the action the press performs and states the pin it is showing', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    expect(pin('a').getAttribute('aria-label')).toBe('Pin session');
    expect(pin('a').getAttribute('aria-pressed')).toBe('false');

    push({ type: 'pinned', sessionIds: ['a'] });
    expect(pin('a').getAttribute('aria-label')).toBe('Unpin session');
    expect(pin('a').getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps the pin out of the tree’s tab order and the keyboard on the row', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    // A tab stop inside a tree item breaks the tree pattern: the tree takes
    // one Tab and gives one back, with the arrows doing the rest.
    expect(pin('a').tabIndex).toBe(-1);
    expect([...document.querySelectorAll('[tabindex="0"]')]).not.toContain(pin('a'));
    // Suppressing the mousedown default is what stops the press moving focus
    // off the row and into the button.
    expect(fireEvent.mouseDown(pin('a'))).toBe(false);
  });

  it('agrees with the Alt+P shortcut about which way the pin goes', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    row('a').focus();
    posted.length = 0;
    pressPin();
    fireEvent.click(pin('a'));
    // Both routes ask the host for the opposite of what the row is showing,
    // and the row is showing the same thing throughout, since only the host
    // changes it.
    expect(posted).toEqual([
      { type: 'setPinned', sessionId: 'a', pinned: true },
      { type: 'setPinned', sessionId: 'a', pinned: true },
    ]);
  });

  it('gives every row the same pin box, pinned or not', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: ordered() });
    push({ type: 'pinned', sessionIds: ['a'] });
    // The box is reserved on every row and never leaves the document, so
    // hovering a row moves neither its title nor its time.
    for (const sessionId of ['a', 'b', 'c']) expect(pin(sessionId)).not.toBeNull();
    expect(pin('a').className).toContain('is-pinned');
    expect(pin('b').className).not.toContain('is-pinned');
  });
});

describe('Sidebar archive control', () => {
  it('archives a row not currently archived, and opens nothing while doing it', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    posted.length = 0;
    fireEvent.click(archiveToggle('a'));
    // Same reasoning as the pin: the press belongs to the control, not to
    // the row it sits on.
    expect(posted).toEqual([{ type: 'setArchived', sessionId: 'a', archived: true }]);
    expect(row('a').className).not.toContain('is-selected');
  });

  it('unarchives a row the host says is archived', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [staleSession('stale')] });
    fireEvent.click(groupRow('Archived'));
    posted.length = 0;
    fireEvent.click(archiveToggle('stale'));
    expect(posted).toEqual([{ type: 'setArchived', sessionId: 'stale', archived: false }]);
  });

  it('names the action the press performs and states the archive state it is showing', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    expect(archiveToggle('a').getAttribute('aria-label')).toBe('Archive session');
    expect(archiveToggle('a').getAttribute('aria-pressed')).toBe('false');

    push({ type: 'sessions', sessions: [staleSession('a')] });
    fireEvent.click(groupRow('Archived'));
    expect(archiveToggle('a').getAttribute('aria-label')).toBe('Unarchive session');
    expect(archiveToggle('a').getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps the archive control out of the tree’s tab order and the keyboard on the row', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    expect(archiveToggle('a').tabIndex).toBe(-1);
    expect([...document.querySelectorAll('[tabindex="0"]')]).not.toContain(archiveToggle('a'));
    expect(fireEvent.mouseDown(archiveToggle('a'))).toBe(false);
  });

  it('has no keyboard shortcut of its own: Alt+A does nothing to the row', () => {
    // Unlike the pin's Alt+P, the archive toggle is reachable only by
    // pointer or by the native context menu — inventing a shortcut risks
    // colliding with one VS Code or the OS already owns.
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    row('a').focus();
    posted.length = 0;
    fireEvent.keyDown(row('a'), { key: 'a', code: 'KeyA', altKey: true });
    expect(posted).toEqual([]);
  });

  it('gives every row the same archive box, archived or not', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a'), staleSession('stale')] });
    fireEvent.click(groupRow('Archived'));
    for (const sessionId of ['a', 'stale']) expect(archiveToggle(sessionId)).not.toBeNull();
    expect(archiveToggle('stale').className).toContain('is-archived');
    expect(archiveToggle('a').className).not.toContain('is-archived');
  });
});

describe('sidebar stylesheet: the archive control', () => {
  beforeEach(() => {
    installStylesheet();
  });

  it('keeps an archived row’s control lit and holds an unarchived row’s back', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a'), staleSession('stale')] });
    fireEvent.click(groupRow('Archived'));
    expect(getComputedStyle(archiveToggle('stale')).opacity).toBe('1');
    expect(getComputedStyle(archiveToggle('a')).opacity).toBe('0');
  });

  it('reveals an unarchived control on hover and on focus', () => {
    const css = readFileSync(SIDEBAR_CSS_PATH, 'utf8');
    const reveal = css
      .split('}')
      .find((block) => block.includes('.sidebar-archive') && block.includes('opacity: 1'));
    expect(reveal, 'nothing reveals the archive control').toBeDefined();
    expect(reveal).toContain('.sidebar-session:hover .sidebar-archive');
    expect(reveal).toContain('.sidebar-session:focus .sidebar-archive');
    expect(reveal).toContain('.sidebar-session:focus-within .sidebar-archive');
  });
});

describe('Sidebar bulk archive on a project group', () => {
  it('archives every session listed under the group, naming the project', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a'), session('b')] });
    posted.length = 0;
    fireEvent.click(archiveGroupControl('alpha'));
    expect(posted).toEqual([
      { type: 'archiveGroup', projectName: 'alpha', sessionIds: ['a', 'b'] },
    ]);
  });

  it('does not also toggle the group open or closed', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    expect(groupRow('alpha').getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(archiveGroupControl('alpha'));
    expect(groupRow('alpha').getAttribute('aria-expanded')).toBe('true');
  });

  it('keeps the control out of the tree’s tab order', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    expect(archiveGroupControl('alpha').tabIndex).toBe(-1);
    expect(fireEvent.mouseDown(archiveGroupControl('alpha'))).toBe(false);
  });

  it('offers no bulk archive control on the Pinned or Archived buckets', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a'), staleSession('stale')] });
    push({ type: 'pinned', sessionIds: ['a'] });
    fireEvent.click(groupRow('Archived'));
    expect(groupRow('Pinned').querySelector('.sidebar-archive-group')).toBeNull();
    expect(groupRow('Archived').querySelector('.sidebar-archive-group')).toBeNull();
  });

  it('marks the group row’s native context menu archivable and carries its session ids', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a'), session('b')] });
    const context = JSON.parse(
      groupRow('alpha').dataset.vscodeContext ?? '{}',
    ) as Record<string, unknown>;
    expect(context.sessionplaneArchivable).toBe(true);
    expect(context.sessionIds).toEqual(['a', 'b']);
    expect(context.projectName).toBe('alpha');
  });

  it('offers no bulk archive control on the hidden-project footer, and marks it unarchivable', () => {
    render(<Sidebar />);
    push({ type: 'workspaceRoots', roots: ['/repos/alpha'] });
    push({
      type: 'sessions',
      sessions: [
        session('a'),
        session('b', { project: { rootPath: '/repos/beta', name: 'beta' } }),
      ],
    });
    push({ type: 'scope', scope: 'workspace' });
    // 'beta' is outside the workspace scope, so it renders as the
    // hidden-project footer rather than an openable project group.
    expect(groupRow('beta').querySelector('.sidebar-archive-group')).toBeNull();
    const context = JSON.parse(
      groupRow('beta').dataset.vscodeContext ?? '{}',
    ) as Record<string, unknown>;
    expect(context.webviewSection).toBe('sessionplaneProject');
    expect(context.sessionplaneArchivable).toBe(false);
    expect(context.sessionIds).toEqual([]);
  });
});

describe('sidebar stylesheet: the pin', () => {
  beforeEach(() => {
    installStylesheet();
  });

  it('keeps a pinned row lit and holds an unpinned row’s pin back', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: ordered() });
    push({ type: 'pinned', sessionIds: ['a'] });
    // Pinned reads without hovering, which is the whole point: otherwise the
    // only way to see what is pinned is to hover every row in the list.
    expect(getComputedStyle(pin('a')).opacity).toBe('1');
    expect(getComputedStyle(pin('b')).opacity).toBe('0');
    // It gives no ground in the flex line, so revealing it cannot push the
    // timestamp beside it around.
    expect(getComputedStyle(pin('b')).flexGrow).toBe('0');
    expect(getComputedStyle(pin('b')).flexShrink).toBe('0');
  });

  it('reveals an unpinned pin on hover and on focus', () => {
    // jsdom matches no pseudo-class of its own, so what the rule says is read
    // from the stylesheet rather than from a computed style.
    const css = readFileSync(SIDEBAR_CSS_PATH, 'utf8');
    const reveal = css
      .split('}')
      .find((block) => block.includes('.sidebar-pin') && block.includes('opacity: 1'));
    expect(reveal, 'nothing reveals the pin').toBeDefined();
    expect(reveal).toContain('.sidebar-session:hover .sidebar-pin');
    expect(reveal).toContain('.sidebar-session:focus .sidebar-pin');
    expect(reveal).toContain('.sidebar-session:focus-within .sidebar-pin');
  });
});

describe('Sidebar activity glyph', () => {
  /** The mark the activity line opens with, on the row for a session. */
  function activityGlyph(sessionId: string): HTMLElement {
    const found = row(sessionId).querySelector<HTMLElement>('.sidebar-activity-icon');
    expect(found, `no activity glyph on the row for session ${sessionId}`).not.toBeNull();
    return found as HTMLElement;
  }

  it('marks the line with the kind the daemon reported, not a fixed pencil', () => {
    // The row state decides whether there is a line at all; the kind decides
    // what is drawn in front of it. A running row can carry a phrase the
    // daemon marked as a result, which is why the two are separate.
    const kinds = [
      { kind: 'running', glyph: '✎' },
      { kind: 'needs-input', glyph: '?' },
      { kind: 'result', glyph: '✓' },
      { kind: 'idle', glyph: '◦' },
    ] as const;
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: kinds.map(({ kind }) =>
        session(kind, { status: 'running', activity: { summary: `phrase ${kind}`, kind } }),
      ),
    });
    for (const { kind, glyph } of kinds) {
      expect(activityGlyph(kind).textContent, kind).toBe(glyph);
      expect(activityGlyph(kind).dataset.kind, kind).toBe(kind);
      // The phrase beside it is untouched by the mark in front of it.
      expect(row(kind).querySelector('.sidebar-activity-prose')?.textContent).toBe(
        `phrase ${kind}`,
      );
    }
  });

  it('keeps the glyph out of what is announced', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [session('a', { activity: { summary: 'editing decode.ts', kind: 'running' } })],
    });
    // The phrase names its own verb, so a reader hearing the row read out
    // gains nothing from the mark and loses the sentence to it.
    expect(activityGlyph('a').getAttribute('aria-hidden')).toBe('true');
  });

  it('marks a waiting row’s line as the input it is waiting for', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [session('a', { status: 'needs-input', needs: 'Approve the plan?' })],
    });
    // The daemon wrote no activity here at all: the line is the thing the
    // session is waiting to be told, so the mark is the one for input.
    expect(row('a').querySelector('.sidebar-activity-prose')?.textContent).toBe('Approve the plan?');
    expect(activityGlyph('a').textContent).toBe('?');
  });
});

/** A session with delegated work under it: one subagent and one tool run. */
function busySession(sessionId = 'a', overrides: Partial<Session> = {}): Session {
  return session(sessionId, {
    liveness: 'attached',
    tasks: [
      {
        taskId: 't1',
        kind: 'subagent',
        label: 'map v1 call sites',
        state: 'running',
        stepCount: 41,
        tokens: 38_400,
        elapsedMs: 80_000,
      },
      { taskId: 't2', kind: 'tool-run', label: 'pnpm -r test', state: 'running' },
    ],
    ...overrides,
  });
}

/** A sidecar's agentId, which is also the task id of the row derived from it. */
const COLD_AGENT_ID = 'a1010101010101010';
const COLD_TOOL_USE_ID = 'toolu_with_meta';

/**
 * A session no runner reports on, whose rows the daemon derived from the
 * sidecars on disk: closed, transcript-origin, and carrying no metrics.
 */
function coldSession(sessionId = 'a'): Session {
  return session(sessionId, {
    liveness: 'cold',
    status: 'done',
    tasks: [
      {
        taskId: COLD_AGENT_ID,
        toolUseId: COLD_TOOL_USE_ID,
        kind: 'subagent',
        label: 'map the store',
        state: 'closed',
        origin: 'transcript',
        agentType: 'Explore',
        model: 'sonnet',
      },
    ],
  });
}

/** The twisty on a session row, which is the pointer route to its tasks. */
function twisty(sessionId: string): HTMLButtonElement {
  const found = row(sessionId).querySelector<HTMLButtonElement>('button.sidebar-twisty');
  expect(found, `no twisty on the row for session ${sessionId}`).not.toBeNull();
  return found as HTMLButtonElement;
}

function taskRows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('.sidebar-task')];
}

function taskRow(taskId: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[data-task-id="${taskId}"]`);
  expect(found, `no row rendered for task ${taskId}`).not.toBeNull();
  return found as HTMLElement;
}

describe('Sidebar nested task rows', () => {
  it('keeps the tasks out of sight until the session is opened', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    expect(taskRows()).toHaveLength(0);
    expect(row('a').getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(twisty('a'));
    expect(taskRows()).toHaveLength(2);
    expect(row('a').getAttribute('aria-expanded')).toBe('true');
    // The twisty is the only pointer route to the tasks, so pressing it must
    // not also open the session's chat.
    expect(posted.filter((m) => m.type === 'openSession')).toHaveLength(0);
  });

  it('gives a session with no delegated work no twisty to press', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    expect(row('a').querySelector('button.sidebar-twisty')).toBeNull();
    expect(row('a').hasAttribute('aria-expanded')).toBe(false);
  });

  it('draws mock 3a’s badge chip over a two-line body', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    fireEvent.click(twisty('a'));

    const sub = taskRow('t1');
    expect(sub.querySelector('.sidebar-task-badge')?.textContent).toBe('SUB');
    expect(sub.querySelector('.sidebar-task-title')?.textContent).toBe('map v1 call sites');
    expect(sub.querySelector('.sidebar-task-detail')?.textContent).toBe('41 steps · 1m');
    // The row stays two lines: B46's token figure went into the first one
    // beside the title rather than adding a third.
    expect(sub.querySelector('.sidebar-task-tokens')?.textContent).toBe('38k tok');
    expect(sub.querySelectorAll('.sidebar-task-body > span')).toHaveLength(2);
    expect(taskRow('t2').querySelector('.sidebar-task-badge')?.textContent).toBe('RUN');
  });

  it('pulses for a subagent and offers a stop for a run', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    fireEvent.click(twisty('a'));

    expect(taskRow('t1').querySelector('.sidebar-spinner')).not.toBeNull();
    expect(taskRow('t1').querySelector('.sidebar-task-stop')).toBeNull();
    expect(taskRow('t2').querySelector('.sidebar-task-stop')).not.toBeNull();
    expect(taskRow('t2').querySelector('.sidebar-spinner')).toBeNull();
  });

  it('offers a settled task neither affordance', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a', {
          liveness: 'attached',
          // A settled tool run never gets a row at all (see below), so a
          // settled subagent is what proves this rule instead.
          tasks: [{ taskId: 't1', kind: 'subagent', label: 'pnpm -r test', state: 'ok' }],
        }),
      ],
    });
    fireEvent.click(twisty('a'));
    expect(taskRow('t1').querySelector('.sidebar-task-stop')).toBeNull();
    expect(taskRow('t1').querySelector('.sidebar-spinner')).toBeNull();
    expect(taskRow('t1').querySelector('.sidebar-task-detail')?.textContent).toBe('done');
  });

  it('asks the host to stop the task the control belongs to', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    fireEvent.click(twisty('a'));
    const stop = taskRow('t2').querySelector('.sidebar-task-stop') as HTMLButtonElement;
    fireEvent.click(stop);

    expect(posted).toContainEqual({ type: 'stopTask', sessionId: 'a', taskId: 't2' });
    // Stopping a task is not opening the session it belongs to.
    expect(posted.filter((m) => m.type === 'openSession')).toHaveLength(0);
  });

  it('reaches the same stop from the keyboard, on the row that has one', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    fireEvent.click(twisty('a'));

    taskRow('t1').focus();
    press('s', { key: 's', code: 'KeyS', altKey: true });
    expect(posted.filter((m) => m.type === 'stopTask')).toHaveLength(0);

    taskRow('t2').focus();
    press('s', { key: 's', code: 'KeyS', altKey: true });
    expect(posted).toContainEqual({ type: 'stopTask', sessionId: 'a', taskId: 't2' });
    // Announced only where it does something.
    expect(taskRow('t2').getAttribute('aria-keyshortcuts')).toBe('Alt+S');
    expect(taskRow('t1').hasAttribute('aria-keyshortcuts')).toBe(false);
  });

  it('disables the stop and renames it while the stop is in flight', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    fireEvent.click(twisty('a'));
    const stop = () => taskRow('t2').querySelector('.sidebar-task-stop') as HTMLButtonElement;
    expect(stop().disabled).toBe(false);

    fireEvent.click(stop());
    expect(posted.filter((m) => m.type === 'stopTask')).toHaveLength(1);
    // The daemon settles the request and says nothing on the way back, so the
    // control has to show the ask itself rather than waiting to be told.
    expect(stop().disabled).toBe(true);
    expect(stop().getAttribute('aria-label')).toBe('Stopping task…');

    // A second press, by pointer or by shortcut, is not a second request.
    fireEvent.click(stop());
    press('s', { key: 's', code: 'KeyS', altKey: true });
    expect(posted.filter((m) => m.type === 'stopTask')).toHaveLength(1);
  });

  it('hands the stop back the moment the host says it was refused', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    fireEvent.click(twisty('a'));
    const stop = () => taskRow('t2').querySelector('.sidebar-task-stop') as HTMLButtonElement;
    fireEvent.click(stop());
    expect(stop().disabled).toBe(true);

    push({
      type: 'taskStopFailed',
      sessionId: 'a',
      taskId: 't2',
      message: 'that task is no longer running',
    });

    // No waiting out the settle timeout: the answer arrived, so the control is
    // usable again and a second press is a second request.
    expect(stop().disabled).toBe(false);
    expect(stop().getAttribute('aria-label')).toBe('Stop task');
    expect(document.querySelector('.sidebar-message.is-error')?.textContent).toBe(
      'that task is no longer running',
    );
    fireEvent.click(stop());
    expect(posted.filter((m) => m.type === 'stopTask')).toHaveLength(2);
    // Asking again is not the moment to keep explaining the last refusal.
    expect(document.querySelector('.sidebar-message.is-error')).toBeNull();
  });

  it('leaves a refused stop on another task alone', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    fireEvent.click(twisty('a'));
    const stop = () => taskRow('t2').querySelector('.sidebar-task-stop') as HTMLButtonElement;
    fireEvent.click(stop());

    push({ type: 'taskStopFailed', sessionId: 'a', taskId: 'other', message: 'no such task' });
    expect(stop().disabled).toBe(true);
  });

  it('takes the refusal note down once the moment it belonged to has passed', () => {
    vi.useFakeTimers();
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    fireEvent.click(twisty('a'));
    fireEvent.click(taskRow('t2').querySelector('.sidebar-task-stop') as HTMLButtonElement);
    push({ type: 'taskStopFailed', sessionId: 'a', taskId: 't2', message: 'daemon not connected yet' });
    expect(document.querySelector('.sidebar-message.is-error')).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(STOP_ERROR_TTL_MS + 1);
    });
    expect(document.querySelector('.sidebar-message.is-error')).toBeNull();
  });

  it('drops a tool run’s row once it settles, rather than leaving it behind minus its control', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    fireEvent.click(twisty('a'));
    fireEvent.click(taskRow('t2').querySelector('.sidebar-task-stop') as HTMLButtonElement);

    // A subagent row stays put once it settles (see the running/settled naming
    // test); a tool run has no sidecar and nothing else to tell it apart once
    // it is done, so it disappears from the tree entirely instead.
    push({
      type: 'sessionUpsert',
      session: busySession('a', {
        tasks: [
          { taskId: 't2', kind: 'tool-run', label: 'pnpm -r test', state: 'stopped' },
        ],
      }),
    });
    expect(document.querySelector('[data-task-id="t2"]')).toBeNull();
  });

  it('drops the repeats of a held shortcut, which would each post an RPC', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a')] });
    act(() => {
      row('a').focus();
    });

    press('p', { key: 'p', code: 'KeyP', altKey: true });
    expect(posted.filter((m) => m.type === 'setPinned')).toHaveLength(1);
    // Holding the key down repeats it many times a second. Only the press counts.
    press('p', { key: 'p', code: 'KeyP', altKey: true, repeat: true });
    press('p', { key: 'p', code: 'KeyP', altKey: true, repeat: true });
    expect(posted.filter((m) => m.type === 'setPinned')).toHaveLength(1);
  });

  it('keeps a task row two lines tall before it has reported any metric', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        busySession('a', {
          tasks: [
            // The first progress event of a run carries a zero step count.
            { taskId: 't3', kind: 'subagent', label: 'map v1 call sites', state: 'running', stepCount: 0 },
          ],
        }),
      ],
    });
    fireEvent.click(twisty('a'));

    // "0 steps" is not a fact about the task, and the line is drawn empty
    // rather than omitted so the row does not grow when the first metric lands.
    const detail = taskRow('t3').querySelector('.sidebar-task-detail');
    expect(detail).not.toBeNull();
    expect(detail?.textContent).toBe('');
  });

  it('names a task row after the task, not after the stop control inside it', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    fireEvent.click(twisty('a'));

    // jsdom computes a cleaner accessible name than Chromium does, so this
    // asserts the attribute the row states rather than the name a browser would
    // derive from it; the pollution itself is only visible in a real browser.
    const running = taskRow('t2').getAttribute('aria-label');
    expect(running).toBe('tool run, pnpm -r test, running');
    expect(running).not.toContain('Stop task');
    // The badge chip is the only thing that tells a subagent from a tool run,
    // and an aria-label answers for the whole row, so it says so in words.
    expect(taskRow('t1').getAttribute('aria-label')).toBe(
      // The token figure left the detail line for a slot of its own (B46) and
      // is written out here, where it is read rather than scanned.
      'subagent, map v1 call sites, running, 41 steps · 1m, 38,400 tokens',
    );

    // A settled row's detail line already says how it ended, so the name does
    // not repeat the state word in front of it. A settled subagent proves
    // this; a settled tool run has no row left to check it on (it drops out
    // of the tree once it settles — see the row-removal test above).
    push({
      type: 'sessionUpsert',
      session: busySession('a', {
        tasks: [
          { taskId: 't1', kind: 'subagent', label: 'map v1 call sites', state: 'error' },
          { taskId: 't2', kind: 'tool-run', label: 'pnpm -r test', state: 'running' },
        ],
      }),
    });
    expect(taskRow('t1').getAttribute('aria-label')).toBe('subagent, map v1 call sites, failed');
  });

  it('leaves the stop control naming only itself', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    fireEvent.click(twisty('a'));
    const stop = taskRow('t2').querySelector('.sidebar-task-stop') as HTMLButtonElement;
    expect(stop.getAttribute('aria-label')).toBe('Stop task');
    expect(stop.getAttribute('aria-label')).not.toContain('pnpm');
  });

  it('holds the stop out of the tab order, as the pin beside it is', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    fireEvent.click(twisty('a'));
    const stop = taskRow('t2').querySelector('.sidebar-task-stop') as HTMLButtonElement;
    expect(stop.tabIndex).toBe(-1);
    expect(stop.getAttribute('aria-label')).toBe('Stop task');
    expect(twisty('a').tabIndex).toBe(-1);
  });

  it('opens the session chat from a live task row, which is where a task is followed', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    fireEvent.click(twisty('a'));
    fireEvent.click(taskRow('t1'));
    expect(posted).toContainEqual({ type: 'openSession', sessionId: 'a' });
  });

  it('opens the sidecar transcript from a task row recovered from disk', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [coldSession()] });
    fireEvent.click(twisty('a'));

    fireEvent.click(taskRow(COLD_AGENT_ID));
    expect(posted).toContainEqual({
      type: 'openSubagent',
      sessionId: 'a',
      label: 'map the store',
      agentId: COLD_AGENT_ID,
      toolUseId: COLD_TOOL_USE_ID,
    });
    // The row leads one place only: opening the parent session instead would
    // land the reader on a transcript that never mentions this run.
    expect(posted.filter((m) => m.type === 'openSession')).toHaveLength(0);
  });

  it('sends a cold task row to the same place from the keyboard as from a click', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [coldSession()] });
    row('a').focus();
    press('ArrowRight');
    press('ArrowRight');
    expect(document.activeElement).toBe(taskRow(COLD_AGENT_ID));
    press('Enter');
    expect(posted.filter((m) => m.type === 'openSubagent')).toHaveLength(1);
  });

  it('offers a cold task row no stop and no pulse, on the origin rather than the metrics', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [coldSession()] });
    fireEvent.click(twisty('a'));

    const cold = taskRow(COLD_AGENT_ID);
    expect(cold.querySelector('.sidebar-task-stop')).toBeNull();
    expect(cold.querySelector('.sidebar-spinner')).toBeNull();
    expect(cold.querySelector('.sidebar-task-detail')?.textContent).toBe('ended · Explore');
  });

  it('keeps a tool run under an observed session on the session chat', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a', {
          liveness: 'observed',
          tasks: [{ taskId: 'r1', kind: 'tool-run', label: 'pnpm -r test', state: 'running' }],
        }),
      ],
    });
    fireEvent.click(twisty('a'));
    fireEvent.click(taskRow('r1'));
    // Only a subagent has a sidecar to read; a tool run has nowhere else to go.
    expect(posted).toContainEqual({ type: 'openSession', sessionId: 'a' });
  });

  it('places the task rows a level below their session, numbered within it', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession(), session('b')] });
    fireEvent.click(twisty('a'));

    const items = treeItems();
    // Group, the Today subgroup both sessions fall into, session a, its two
    // tasks, then session b.
    expect(items.map((el) => el.getAttribute('aria-level'))).toEqual([
      '1',
      '2',
      '3',
      '4',
      '4',
      '3',
    ]);
    expect(taskRow('t1').getAttribute('role')).toBe('treeitem');
    expect(taskRow('t1').getAttribute('aria-posinset')).toBe('1');
    expect(taskRow('t1').getAttribute('aria-setsize')).toBe('2');
    expect(taskRow('t2').getAttribute('aria-posinset')).toBe('2');
    // The sessions are still counted among themselves, not against the tasks.
    expect(row('b').getAttribute('aria-posinset')).toBe('2');
    expect(row('b').getAttribute('aria-setsize')).toBe('2');
  });

  it('walks into and out of the tasks with the arrow keys', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    row('a').focus();
    press('ArrowRight');
    expect(taskRows()).toHaveLength(2);
    // Open already: the next press steps into the rows rather than reopening.
    press('ArrowRight');
    expect(document.activeElement).toBe(taskRow('t1'));
    // A task row is a leaf, so ArrowLeft goes back up to the session it is under.
    press('ArrowLeft');
    expect(document.activeElement).toBe(row('a'));
    press('ArrowLeft');
    expect(taskRows()).toHaveLength(0);
  });

  it('keeps a session’s tasks open when a pin moves it to another group', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession(), session('b')] });
    fireEvent.click(twisty('a'));
    expect(taskRows()).toHaveLength(2);

    // Pinning relocates the row: its id goes from project:<root>/a to
    // group:pinned/a. The expansion is filed under the session, not the row,
    // so the task list travels with it rather than shutting on the move.
    push({ type: 'pinned', sessionIds: ['a'] });
    expect(row('a').getAttribute('aria-expanded')).toBe('true');
    expect(taskRows()).toHaveLength(2);

    // And on the way back, so does closing it: nothing is left stranded under
    // the old row id to open the session again when it returns.
    fireEvent.click(twisty('a'));
    expect(taskRows()).toHaveLength(0);
    push({ type: 'pinned', sessionIds: [] });
    expect(taskRows()).toHaveLength(0);
    expect(row('a').getAttribute('aria-expanded')).toBe('false');
  });

  it('closes a session whose runner stopped reporting tasks', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [busySession()] });
    fireEvent.click(twisty('a'));
    expect(taskRows()).toHaveLength(2);

    // The runner detached: the task list is unknown again, not empty.
    push({ type: 'sessionUpsert', session: session('a', { liveness: 'cold' }) });
    expect(taskRows()).toHaveLength(0);
    expect(row('a').hasAttribute('aria-expanded')).toBe(false);
  });

  it('draws no rows for an attached runner with nothing running', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [session('a', { status: 'idle', liveness: 'attached', tasks: [] })],
    });
    expect(row('a').querySelector('button.sidebar-twisty')).toBeNull();
    expect(taskRows()).toHaveLength(0);
    // Which is a different fact from a session with no runner at all, and the
    // meta line is where the two are told apart.
    expect(row('a').querySelector('.sidebar-status-word')?.textContent).toBe('idle · no tasks');
  });
});

describe('Sidebar read state', () => {
  const readControl = (el: HTMLElement): HTMLButtonElement | null =>
    el.querySelector<HTMLButtonElement>('.sidebar-read-toggle');

  it('draws the dot only on a row whose unread is true', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [session('u', { unread: true }), session('r', { unread: false }), session('n')],
    });
    expect(row('u').querySelector('.sidebar-unread-dot')?.getAttribute('aria-label')).toBe('Unread');
    expect(row('u').classList.contains('is-unread')).toBe(true);
    expect(row('r').querySelector('.sidebar-unread-dot')).toBeNull();
    expect(row('n').querySelector('.sidebar-unread-dot')).toBeNull();
  });

  it('offers Mark read on an unread row and Mark unread on a read one, none without state', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [session('u', { unread: true }), session('r', { unread: false }), session('n')],
    });
    expect(readControl(row('u'))?.getAttribute('aria-label')).toBe('Mark read');
    expect(readControl(row('r'))?.getAttribute('aria-label')).toBe('Mark unread');
    expect(readControl(row('n'))).toBeNull();
    posted.length = 0;
    fireEvent.click(readControl(row('u')) as HTMLButtonElement);
    fireEvent.click(readControl(row('r')) as HTMLButtonElement);
    expect(posted).toEqual([
      { type: 'setRead', sessionIds: ['u'], read: true },
      { type: 'setRead', sessionIds: ['r'], read: false },
    ]);
  });

  it('shows an unread count on the project header and marks that group read', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a', { unread: true }),
        session('b', { unread: true }),
        session('c', { unread: false }),
        session('z', { unread: true, project: { rootPath: '/repos/beta', name: 'beta' } }),
      ],
    });
    const alpha = groupRow('alpha');
    expect(alpha.querySelector('.sidebar-unread-count')?.textContent).toBe('2');
    posted.length = 0;
    fireEvent.click(alpha.querySelector('.sidebar-mark-group-read') as HTMLButtonElement);
    expect(posted).toEqual([{ type: 'setRead', sessionIds: ['a', 'b'], read: true }]);
  });

  it('marks every unread session in the listing read from the toolbar, and hides it when none are', () => {
    render(<Sidebar />);
    push({
      type: 'sessions',
      sessions: [
        session('a', { unread: true }),
        session('z', { unread: true, project: { rootPath: '/repos/beta', name: 'beta' } }),
        session('c', { unread: false }),
      ],
    });
    posted.length = 0;
    const toolbarButton = document.querySelector('.sidebar-mark-all-read') as HTMLButtonElement;
    expect(toolbarButton.getAttribute('aria-label')).toBe('Mark all read');
    fireEvent.click(toolbarButton);
    expect(posted).toHaveLength(1);
    const message = posted[0] as Extract<SidebarViewMessage, { type: 'setRead' }>;
    expect(message.read).toBe(true);
    expect([...message.sessionIds].sort()).toEqual(['a', 'z']);

    push({ type: 'sessions', sessions: [session('a', { unread: false }), session('n')] });
    expect(document.querySelector('.sidebar-mark-all-read')).toBeNull();
    expect(document.querySelector('.sidebar-unread-count')).toBeNull();
  });

  it('archive and pin do not send setRead', () => {
    render(<Sidebar />);
    push({ type: 'sessions', sessions: [session('a', { unread: true })] });
    posted.length = 0;
    fireEvent.click(row('a').querySelector('.sidebar-archive') as HTMLButtonElement);
    fireEvent.click(row('a').querySelector('.sidebar-pin') as HTMLButtonElement);
    expect(posted.map((m) => m.type)).toEqual(['setArchived', 'setPinned']);
  });
});
