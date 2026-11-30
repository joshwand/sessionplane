// The delegation surface as the real App wires it: folded rows in the
// virtualized list, the status line at the tail, and the host messages the
// expanded subagent panel exchanges.

import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { ChatItem, Session } from '@sessionplane/protocol';

import { App } from '../src/App.js';
import type { HostMessage, ViewMessage } from '../src/bridge.js';

const posted: ViewMessage[] = [];

beforeAll(() => {
  (globalThis as Record<string, unknown>)['acquireVsCodeApi'] = () => ({
    postMessage: (message: ViewMessage) => posted.push(message),
  });
  (globalThis as Record<string, unknown>)['ResizeObserver'] ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => 600,
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get: () => 800,
  });
});

afterEach(() => {
  cleanup();
  posted.length = 0;
});

const session: Session = {
  sessionId: 's1',
  project: { rootPath: '/Users/test/alpha', name: 'alpha' },
  title: 'Delegation test',
  status: 'idle',
  liveness: 'cold',
  lastActivityAt: '2026-08-01T00:00:00.000Z',
  transcriptPath: '/tmp/s1.jsonl',
};

function dispatch(message: HostMessage): void {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data: message }));
  });
}

function tool(id: string, name: string, command: string): ChatItem {
  return { kind: 'tool', id, name, input: { command }, status: 'ok' };
}

describe('delegation in the transcript', () => {
  it('folds a run of tool calls into one row of the list', () => {
    const { container } = render(<App />);
    dispatch({
      type: 'snapshot',
      session,
      items: [
        { kind: 'user', id: 'u1', text: 'go' },
        tool('t1', 'Bash', 'ls'),
        tool('t2', 'Bash', 'pwd'),
        tool('t3', 'Bash', 'whoami'),
      ],
    });
    // Four items, two rows: the prompt and the folded run.
    expect(container.querySelectorAll('.virtual-row').length).toBe(2);
    const chain = container.querySelector('details.tool-chain');
    expect(chain).not.toBeNull();
    expect(chain?.querySelector('.chain-metrics')?.textContent).toBe('3 steps · Bash');
  });

  it('runs the whole subagent round trip through the host bridge', () => {
    const { container } = render(<App />);
    const subagentItem: ChatItem = {
      kind: 'subagent',
      id: 'toolu_task',
      agentId: 'agent-1',
      agentType: 'Explore',
      description: 'Explored the transcript protocol',
      status: 'ok',
      items: [],
      summary: { stepCount: 11, toolNames: ['grep', 'read'], elapsedMs: 14_000, status: 'ok' },
    };
    dispatch({ type: 'snapshot', session, items: [subagentItem] });
    expect(container.querySelector('.chain-metrics')?.textContent).toBe(
      '11 steps · 14s · grep, read',
    );

    const open = container.querySelector<HTMLButtonElement>('.delegation-control.open-transcript');
    if (open === null) throw new Error('open transcript not rendered');
    fireEvent.click(open);
    expect(posted).toContainEqual({
      type: 'loadSubagentTranscript',
      agentId: 'agent-1',
      toolUseId: 'toolu_task',
    });
    expect(container.querySelector('.delegation-note')?.textContent).toBe('Reading transcript…');

    dispatch({
      type: 'subagentTranscript',
      agentId: 'agent-1',
      items: [{ kind: 'assistant-text', id: 'x1', text: 'the sidecar body' }],
      summary: { stepCount: 11, toolNames: ['grep', 'read'], filesTouched: 5, status: 'ok' },
    });
    expect(container.querySelector('.subagent-scroll')?.textContent).toContain('the sidecar body');
    const stats = [...container.querySelectorAll('.stat')].map((el) => el.textContent);
    expect(stats).toContain('5 files read/edited');
  });

  it('opens a sidecar the row can only address by its tool use id', () => {
    // No .meta.json beside the sidecar means reduce.ts never learned an
    // agentId; the daemon resolves the same sidecar from the Agent call's
    // result text, and the answer carries the agentId back.
    const { container } = render(<App />);
    dispatch({
      type: 'snapshot',
      session,
      items: [
        {
          kind: 'subagent',
          id: 'toolu_task',
          agentType: 'Explore',
          description: 'Explored the transcript protocol',
          status: 'ok',
          items: [],
        },
      ],
    });
    const open = container.querySelector<HTMLButtonElement>('.delegation-control.open-transcript');
    if (open === null) throw new Error('open transcript not rendered');
    fireEvent.click(open);
    expect(posted).toContainEqual({ type: 'loadSubagentTranscript', toolUseId: 'toolu_task' });
    expect(container.querySelector('.delegation-note')?.textContent).toBe('Reading transcript…');

    dispatch({
      type: 'subagentTranscript',
      agentId: 'agent-resolved',
      toolUseId: 'toolu_task',
      items: [{ kind: 'assistant-text', id: 'x1', text: 'resolved by tool use id' }],
      summary: { stepCount: 2, toolNames: ['Read'], status: 'ok' },
    });
    expect(container.querySelector('.subagent-scroll')?.textContent).toContain(
      'resolved by tool use id',
    );
  });

  // Opening the transcript of a running subagent used to be the one action
  // that stopped it from updating: the fetched copy won over the item, and
  // nothing ever invalidated it, so the lane stayed at the moment it was
  // read while the daemon's watcher kept delivering fresher chains.
  it('draws the lane the watcher refreshes, not a snapshot read once', () => {
    const lane = (texts: string[]): ChatItem => ({
      kind: 'subagent',
      id: 'toolu_live',
      agentId: 'agent-live',
      agentType: 'Explore',
      description: 'watch it work',
      status: 'pending',
      items: texts.map((text, index) => ({
        kind: 'assistant-text' as const,
        id: `a${index}`,
        text,
      })),
    });
    const { container } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [lane(['first step'])] });
    const body = (): string => container.querySelector('.subagent-scroll')?.textContent ?? '';
    expect(body()).toContain('first step');
    // The lane is already drawing the sidecar, so there is nothing to fetch.
    expect(container.querySelector('.delegation-control.open-transcript')).toBeNull();

    // A transcript read for this agent by any other route must not take the
    // body over — it is the same file, read once, and the lane's is fresher.
    dispatch({
      type: 'subagentTranscript',
      agentId: 'agent-live',
      items: [{ kind: 'assistant-text', id: 'stale', text: 'the snapshot' }],
      summary: { stepCount: 1, toolNames: [], status: 'ok' },
    });
    expect(body()).toContain('first step');
    expect(body()).not.toContain('the snapshot');

    dispatch({ type: 'replace', item: lane(['first step', 'second step']) });
    expect(body()).toContain('second step');
  });

  it('cancels a live subagent by its task id and reports a refusal', () => {
    const { container } = render(<App />);
    const live: Session = {
      ...session,
      status: 'running',
      liveness: 'attached',
      tasks: [
        {
          taskId: 'agent-1',
          kind: 'subagent',
          label: 'Explored the transcript protocol',
          state: 'running',
          stepCount: 4,
        },
      ],
    };
    dispatch({
      type: 'snapshot',
      session: live,
      items: [
        {
          kind: 'subagent',
          id: 'toolu_task',
          agentId: 'agent-1',
          agentType: 'Explore',
          description: 'Explored the transcript protocol',
          status: 'pending',
          items: [],
        },
      ],
    });
    const cancel = container.querySelector<HTMLButtonElement>('.delegation-control.cancel');
    if (cancel === null) throw new Error('cancel not rendered');
    fireEvent.click(cancel);
    expect(posted).toContainEqual({ type: 'stopTask', taskId: 'agent-1' });

    dispatch({
      type: 'taskStopFailed',
      taskId: 'agent-1',
      message: 'That task already finished.',
    });
    expect(container.querySelector('.delegation-error')?.textContent).toBe(
      'That task already finished.',
    );
    expect(
      container.querySelector<HTMLButtonElement>('.delegation-control.cancel')?.disabled,
    ).toBe(false);
  });

  it('shows the status line only while a turn is running, naming the live operation', () => {
    const { container } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [] });
    expect(container.querySelector('.status-line')).toBeNull();

    dispatch({ type: 'session', session: { ...session, status: 'running' } });
    expect(container.querySelector('.status-operation')?.textContent).toBe('Working');

    dispatch({
      type: 'append',
      item: { kind: 'tool', id: 't1', name: 'Bash', input: { command: 'pnpm -r test' }, status: 'pending' },
    });
    expect(container.querySelector('.status-operation')?.textContent).toBe('Bash pnpm -r test');

    dispatch({
      type: 'session',
      session: {
        ...session,
        status: 'running',
        tasks: [
          {
            taskId: 'agent-1',
            kind: 'subagent',
            label: 'Explore',
            state: 'running',
            detail: 'reading reduce.ts',
          },
        ],
      },
    });
    expect(container.querySelector('.status-operation')?.textContent).toBe(
      'Explore: reading reduce.ts',
    );

    dispatch({ type: 'session', session: { ...session, status: 'idle' } });
    expect(container.querySelector('.status-line')).toBeNull();
  });
});

describe('the read-only subagent reader', () => {
  const READER = '.subagent-reader';

  it('opens on a host request, fetches the sidecar, and shows what came back', () => {
    const { container } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [] });
    expect(container.querySelector(READER)).toBeNull();

    dispatch({
      type: 'showSubagent',
      label: 'map the store',
      agentId: 'agent-9',
      toolUseId: 'toolu_9',
    });
    expect(posted).toContainEqual({
      type: 'loadSubagentTranscript',
      agentId: 'agent-9',
      toolUseId: 'toolu_9',
    });
    // The row's own title names the run while the sidecar is still loading.
    expect(container.querySelector('.subagent-reader-title')?.textContent).toBe('map the store');
    expect(container.querySelector('.subagent-reader-status')?.textContent).toBe(
      'Loading subagent transcript…',
    );

    dispatch({
      type: 'subagentTranscript',
      agentId: 'agent-9',
      items: [{ kind: 'assistant-text', id: 'x1', text: 'what the subagent found' }],
      summary: { stepCount: 3, toolNames: ['Grep'], status: 'ok' },
    });
    expect(container.querySelector('.subagent-reader-body')?.textContent).toContain(
      'what the subagent found',
    );
    // Nothing here drives anything: a sidecar has no live handle behind it.
    expect(container.querySelector(`${READER} .delegation-control`)).toBeNull();
  });

  it('makes the transcript scroll region focusable so selecting text gives the webview focus', () => {
    const { container } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [] });
    const scroll = container.querySelector<HTMLElement>('.scroll');
    if (scroll === null) throw new Error('no transcript scroll region');
    expect(scroll.tabIndex).toBe(-1);
    scroll.focus();
    expect(document.activeElement).toBe(scroll);
  });

  it('takes the transcript scroll region out of the accessible tree while it is shown', () => {
    const { container } = render(<App />);
    dispatch({
      type: 'snapshot',
      session,
      items: [{ kind: 'assistant-text', id: 'x1', text: 'the transcript so far' }],
    });
    const scroll = container.querySelector<HTMLElement>('.scroll');
    if (scroll === null) throw new Error('no transcript scroll region');
    expect(scroll.textContent).toContain('the transcript so far');
    expect(scroll.getAttribute('aria-hidden')).toBeNull();

    dispatch({ type: 'showSubagent', label: 'map the store', agentId: 'agent-9' });

    // Still mounted (state survives the round trip), but hidden: the reader
    // takes its place rather than sharing the column with it.
    expect(scroll.getAttribute('aria-hidden')).toBe('true');
    expect(getComputedStyle(scroll).display).toBe('none');
  });

  it('shows the failed read rather than a reader stuck on loading', () => {
    const { container } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [] });
    dispatch({ type: 'showSubagent', label: 'map the store', agentId: 'agent-9' });
    dispatch({
      type: 'subagentTranscriptError',
      agentId: 'agent-9',
      message: 'session s1 has no subagent transcript for agent-9',
    });
    expect(container.querySelector('.subagent-reader-status.error')?.textContent).toBe(
      'session s1 has no subagent transcript for agent-9',
    );
  });

  it('closes back to the transcript', () => {
    const { container } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [] });
    dispatch({ type: 'showSubagent', label: 'map the store', agentId: 'agent-9' });
    const close = container.querySelector<HTMLButtonElement>('.subagent-reader-close');
    if (close === null) throw new Error('no close control on the reader');
    fireEvent.click(close);
    expect(container.querySelector(READER)).toBeNull();
  });

  // The reader holds one answer to one RPC and nothing pushes sidecar
  // records at it, so a run that is still going has to be asked about again.
  const runningReader = (state: 'running' | 'closed'): Session => ({
    ...session,
    tasks: [
      {
        taskId: 'agent-9',
        kind: 'subagent',
        label: 'map the store',
        state,
        origin: 'transcript',
      },
    ],
  });

  it('re-reads the sidecar while the run behind it is still going', () => {
    vi.useFakeTimers();
    try {
      const { container } = render(<App />);
      dispatch({ type: 'snapshot', session: runningReader('running'), items: [] });
      dispatch({ type: 'showSubagent', label: 'map the store', agentId: 'agent-9' });
      expect(container.querySelector('.subagent-reader-note')?.textContent).toContain(
        'still working',
      );
      dispatch({
        type: 'subagentTranscript',
        agentId: 'agent-9',
        items: [{ kind: 'assistant-text', id: 'x1', text: 'what it found so far' }],
        summary: { stepCount: 1, toolNames: [], status: 'ok' },
      });
      posted.length = 0;
      act(() => {
        vi.advanceTimersByTime(9_000);
      });
      const asks = posted.filter((m) => m.type === 'loadSubagentTranscript');
      expect(asks.length).toBeGreaterThanOrEqual(2);
      expect(asks[0]).toEqual({ type: 'loadSubagentTranscript', agentId: 'agent-9' });
      // A re-read must not blank what is on screen back to the loading line.
      expect(container.querySelector('.subagent-reader-body')?.textContent).toContain(
        'what it found so far',
      );
      expect(container.querySelector('.subagent-reader-status')).toBeNull();

      // The run ends: the transcript is final and nothing is asked again.
      dispatch({ type: 'session', session: runningReader('closed') });
      posted.length = 0;
      act(() => {
        vi.advanceTimersByTime(9_000);
      });
      expect(posted.filter((m) => m.type === 'loadSubagentTranscript')).toHaveLength(0);
      expect(container.querySelector('.subagent-reader-note')?.textContent).toContain(
        'finished subagent run',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the transcript on screen when a re-read is refused', () => {
    const { container } = render(<App />);
    dispatch({ type: 'snapshot', session: runningReader('running'), items: [] });
    dispatch({ type: 'showSubagent', label: 'map the store', agentId: 'agent-9' });
    dispatch({
      type: 'subagentTranscript',
      agentId: 'agent-9',
      items: [{ kind: 'assistant-text', id: 'x1', text: 'what the subagent found' }],
      summary: { stepCount: 1, toolNames: [], status: 'ok' },
    });
    dispatch({
      type: 'subagentTranscriptError',
      agentId: 'agent-9',
      message: 'sidecar busy',
    });
    expect(container.querySelector('.subagent-reader-body')?.textContent).toContain(
      'what the subagent found',
    );
    expect(container.querySelector('.subagent-reader-status.error')).toBeNull();
  });

  it('stops re-reading when the reader closes', () => {
    vi.useFakeTimers();
    try {
      const { container } = render(<App />);
      dispatch({ type: 'snapshot', session: runningReader('running'), items: [] });
      dispatch({ type: 'showSubagent', label: 'map the store', agentId: 'agent-9' });
      const close = container.querySelector<HTMLButtonElement>('.subagent-reader-close');
      if (close === null) throw new Error('no close control on the reader');
      act(() => {
        fireEvent.click(close);
      });
      posted.length = 0;
      act(() => {
        vi.advanceTimersByTime(9_000);
      });
      expect(posted.filter((m) => m.type === 'loadSubagentTranscript')).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reuses a transcript an inline panel already read instead of refetching', () => {
    const { container } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [] });
    dispatch({
      type: 'subagentTranscript',
      agentId: 'agent-9',
      items: [{ kind: 'assistant-text', id: 'x1', text: 'already read' }],
      summary: { stepCount: 1, toolNames: [], status: 'ok' },
    });
    posted.length = 0;

    dispatch({ type: 'showSubagent', label: 'map the store', agentId: 'agent-9' });
    expect(posted.filter((m) => m.type === 'loadSubagentTranscript')).toHaveLength(0);
    expect(container.querySelector('.subagent-reader-body')?.textContent).toContain('already read');
  });
});

/**
 * B16: the collapsed chip's duration. A chain summary's elapsed is the span
 * between the first and last record loaded, which stops moving the moment the
 * sidecar stops growing — so a subagent halfway through a long tool call reads
 * as having finished minutes ago. While the lane is live the chip measures the
 * summary's start against the clock instead, and hands back to the record span
 * once the lane settles.
 */
describe('the subagent chip’s elapsed time', () => {
  const STARTED_AT = '2026-08-18T00:00:00.000Z';
  /** Ten minutes past the start, so the clock and the record span disagree. */
  const NOW = Date.parse(STARTED_AT) + 10 * 60_000;

  function lane(status: 'pending' | 'ok'): ChatItem {
    return {
      kind: 'subagent',
      id: 'toolu_task',
      agentId: 'agent-1',
      agentType: 'Explore',
      description: 'map the store',
      status,
      items: [],
      // What the records prove: two minutes of them, and when they began.
      summary: {
        stepCount: 4,
        toolNames: ['grep'],
        elapsedMs: 120_000,
        startedAt: STARTED_AT,
        status: 'ok',
      },
    };
  }

  function runningSession(state: 'running' | 'closed'): Session {
    return {
      ...session,
      tasks: [
        {
          taskId: 'agent-1',
          kind: 'subagent',
          label: 'map the store',
          state,
          origin: 'transcript',
        },
      ],
    };
  }

  function metrics(container: HTMLElement): string {
    return container.querySelector('.chain-metrics')?.textContent ?? '';
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('ticks a running lane against the clock, second by second', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const { container } = render(<App />);
    dispatch({ type: 'snapshot', session: runningSession('running'), items: [lane('pending')] });
    // Ten minutes of wall clock, not the two minutes of records in hand.
    expect(metrics(container)).toBe('4 steps · 10m · grep');

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(metrics(container)).toBe('4 steps · 10m 1s · grep');

    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(metrics(container)).toBe('4 steps · 10m 5s · grep');
  });

  it('shows the record span once the lane has settled', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const { container } = render(<App />);
    dispatch({ type: 'snapshot', session: runningSession('closed'), items: [lane('ok')] });
    expect(metrics(container)).toBe('4 steps · 2m · grep');

    // And it stays put: nothing is following the clock here.
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(metrics(container)).toBe('4 steps · 2m · grep');
  });

  it('treats a recently written Agent call with no task row as live', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const { container } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [lane('pending')] });
    expect(metrics(container)).toBe('4 steps · 10m · grep');
  });

  it('does not count the days since an abandoned Agent call', () => {
    // A subagent's status is the spawning call's status, so a call whose
    // parent died mid-flight stays pending forever. With no task row to settle
    // it, an ungated ticker would present a week-old corpse as hard at work.
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(STARTED_AT) + 7 * 24 * 60 * 60_000);
    const { container } = render(<App />);
    dispatch({ type: 'snapshot', session, items: [lane('pending')] });
    expect(metrics(container)).toBe('4 steps · 2m · grep');

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(metrics(container)).toBe('4 steps · 2m · grep');
  });

  it('still ticks an abandoned-looking lane a running task row vouches for', () => {
    // The staleness gate applies only where nothing else speaks for the lane.
    // A task row saying 'running' is authoritative and outranks the records.
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(STARTED_AT) + 7 * 24 * 60 * 60_000);
    const { container } = render(<App />);
    dispatch({ type: 'snapshot', session: runningSession('running'), items: [lane('pending')] });
    expect(metrics(container)).toBe('4 steps · 168h · grep');
  });

  it('leaves the record span alone when the chain never said when it began', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const { container } = render(<App />);
    const undated = lane('pending');
    if (undated.kind !== 'subagent') throw new Error('expected a subagent lane');
    undated.summary = { stepCount: 4, toolNames: ['grep'], elapsedMs: 120_000, status: 'ok' };
    dispatch({ type: 'snapshot', session: runningSession('running'), items: [undated] });
    expect(metrics(container)).toBe('4 steps · 2m · grep');
  });
});
