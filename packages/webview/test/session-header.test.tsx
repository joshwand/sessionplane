import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { ChatItem, Session } from '@vsagent/protocol';

import {
  SessionHeader,
  changesSummary,
  elapsedMs,
  formatElapsed,
} from '../src/SessionHeader.js';

afterEach(cleanup);

const coldSession: Session = {
  sessionId: 's1',
  project: { rootPath: '/Users/test/beta', name: 'beta' },
  title: 'Test session',
  status: 'done',
  liveness: 'cold',
  lastActivityAt: '2026-08-01T00:00:00.000Z',
  transcriptPath: '/tmp/s1.jsonl',
};

const editItem: ChatItem = {
  kind: 'tool',
  id: 'toolu_1',
  name: 'Edit',
  input: { file_path: '/x/y.ts' },
  status: 'ok',
  timestamp: '2026-08-01T00:05:00.000Z',
  file: {
    filePath: '/x/y.ts',
    structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+b'] }],
  },
};

function renderHeader(overrides: {
  session?: Session | undefined;
  items?: ChatItem[];
  hasEarlier?: boolean;
  onShowChanges?: () => void;
} = {}) {
  return render(
    <SessionHeader
      session={'session' in overrides ? overrides.session : coldSession}
      items={overrides.items ?? []}
      hasEarlier={overrides.hasEarlier ?? false}
      onShowChanges={overrides.onShowChanges}
    />,
  );
}

describe('SessionHeader with fields absent', () => {
  it('renders nothing at all for a session with no metrics and no items', () => {
    const { container } = renderHeader();
    expect(container.querySelector('.metric-context')).toBeNull();
    expect(container.querySelector('.metric-elapsed')).toBeNull();
    expect(container.querySelector('.metric-changes')).toBeNull();
    expect(container.querySelector('.metric-spend')).toBeNull();
    expect(container.querySelector('.session-metrics')?.textContent).toBe('');
  });

  it('renders nothing before the session arrives', () => {
    const { container } = renderHeader({ session: undefined });
    expect(container.querySelector('.session-metrics')?.textContent).toBe('');
  });

  it('shows only the fields the session reports', () => {
    const { container } = renderHeader({
      session: { ...coldSession, contextUsage: { usedTokens: 12_000, maxTokens: 200_000 } },
    });
    expect(container.querySelector('.metric-context')?.textContent).toBe('12k / 200k · 6% ctx');
    expect(container.querySelector('.metric-spend')).toBeNull();
    expect(container.querySelector('.metric-elapsed')).toBeNull();
  });

  it('labels spend as a floor, the way the composer footer does', () => {
    const { container } = renderHeader({ session: { ...coldSession, costUsd: 0.05 } });
    const spend = container.querySelector('.metric-spend');
    expect(spend?.textContent).toBe('$0.05+');
    expect(spend?.getAttribute('title')).toContain('At least this much');
  });
});

describe('SessionHeader elapsed', () => {
  const items: ChatItem[] = [
    { kind: 'user', id: 'u1', text: 'go', timestamp: '2026-08-01T00:00:00.000Z' },
    { kind: 'assistant-text', id: 'a1', text: 'done', timestamp: '2026-08-01T00:12:00.000Z' },
  ];

  it('measures from the first to the last timestamped item', () => {
    expect(elapsedMs(items)).toBe(12 * 60 * 1000);
    expect(formatElapsed(45_000)).toBe('45s');
    expect(formatElapsed(12 * 60 * 1000)).toBe('12m');
    expect(formatElapsed((2 * 60 + 5) * 60 * 1000)).toBe('2h 05m');
  });

  it('reports nothing when there is only one timestamp, or none', () => {
    expect(elapsedMs([])).toBeUndefined();
    expect(elapsedMs([items[0]!])).toBeUndefined();
    expect(elapsedMs([{ kind: 'user', id: 'u2', text: 'no time' }])).toBeUndefined();
  });

  it('marks elapsed as a floor while earlier pages are unloaded', () => {
    const { container } = renderHeader({ items, hasEarlier: true });
    expect(container.querySelector('.metric-elapsed')?.textContent).toBe('12m+');
    expect(container.querySelector('.metric-elapsed')?.getAttribute('title')).toContain(
      'At least this long',
    );
  });

  it('leaves the floor marker off when the whole transcript is loaded', () => {
    const { container } = renderHeader({ items });
    expect(container.querySelector('.metric-elapsed')?.textContent).toBe('12m');
  });
});

describe('SessionHeader changes', () => {
  it("prefers the daemon's whole-session count", () => {
    const session: Session = { ...coldSession, diffStat: { added: 9, removed: 2, files: 4 } };
    expect(changesSummary(session, [editItem])).toEqual({ files: 4, source: 'session' });
  });

  it('counts distinct edited files in the loaded items when the daemon reports none', () => {
    const other: ChatItem = { ...editItem, id: 'toolu_2' };
    expect(changesSummary(coldSession, [editItem, other])).toEqual({
      files: 1,
      source: 'loaded',
    });
  });

  it('reports nothing when no loaded item carries a patch', () => {
    const noPatch: ChatItem = {
      kind: 'tool',
      id: 'toolu_3',
      name: 'Read',
      input: {},
      status: 'ok',
      file: { filePath: '/x/y.ts' },
    };
    expect(changesSummary(coldSession, [noPatch])).toBeUndefined();
  });

  it('keeps a proven zero from the daemon rather than recounting', () => {
    const session: Session = { ...coldSession, diffStat: { added: 0, removed: 0, files: 0 } };
    expect(changesSummary(session, [editItem])).toEqual({ files: 0, source: 'session' });
  });

  it('is a button only when there is a change to jump to', () => {
    const clicks: number[] = [];
    const withHandler = renderHeader({
      items: [editItem],
      onShowChanges: () => clicks.push(1),
    });
    const button = withHandler.container.querySelector<HTMLButtonElement>('button.metric-changes');
    expect(button?.textContent).toBe('Changes 1');
    button?.click();
    expect(clicks.length).toBe(1);
    cleanup();

    const withoutHandler = renderHeader({ items: [editItem] });
    expect(withoutHandler.container.querySelector('button.metric-changes')).toBeNull();
    expect(withoutHandler.container.querySelector('span.metric-changes')?.textContent).toBe(
      'Changes 1',
    );
  });
});
