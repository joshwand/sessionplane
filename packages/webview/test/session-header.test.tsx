import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { ChatItem, ProfileSwitchRecord, Session } from '@sessionplane/protocol';

import {
  SessionHeader,
  changesSummary,
  contextHeaderText,
  editedPaths,
  elapsedMs,
  formatElapsed,
  profileChipTitle,
  profileDisplayName,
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

const otherEditItem: ChatItem = {
  kind: 'tool',
  id: 'toolu_9',
  name: 'Edit',
  input: { file_path: '/x/z.ts' },
  status: 'ok',
  file: {
    filePath: '/x/z.ts',
    structuredPatch: [{ oldStart: 4, oldLines: 1, newStart: 4, newLines: 1, lines: ['-c', '+d'] }],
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

  it('does not say "tokens ctx" when the window size is unknown', () => {
    expect(contextHeaderText({ usedTokens: 12_000 })).toBe('12k tokens');
    expect(contextHeaderText({ usedTokens: 12_000, maxTokens: 200_000 })).toBe(
      '12k / 200k · 6% ctx',
    );
    const { container } = renderHeader({
      session: { ...coldSession, contextUsage: { usedTokens: 12_000 } },
    });
    expect(container.querySelector('.metric-context')?.textContent).toBe('12k tokens');
  });

  it('labels spend as a floor, the way the composer footer does', () => {
    const { container } = renderHeader({ session: { ...coldSession, costUsd: 0.05 } });
    const spend = container.querySelector('.metric-spend');
    expect(spend?.textContent).toBe('$0.05+');
    expect(spend?.getAttribute('title')).toContain('At least this much');
  });
});

describe('SessionHeader Copilot credits', () => {
  const usage = { credits: 3.84, requests: 2, inputTokens: 10, outputTokens: 20, cacheReadTokens: 30, cacheCreationTokens: 40 };

  it('shows credits beside the spend chip with a token tooltip only when copilotUsage exists', () => {
    const { container } = renderHeader({ session: { ...coldSession, costUsd: 0.04, copilotUsage: usage } });
    expect(container.querySelector('.metric-spend')?.textContent).toBe('$0.04+');
    const chip = container.querySelector('.metric-credits');
    expect(chip?.textContent).toBe(' · 3.8 credits');
    expect(chip?.getAttribute('title')).toContain('Requests: 2');
    expect(chip?.getAttribute('title')).toContain('Cache-creation tokens: 40');
  });

  it('renders no credits chip for a session without copilotUsage', () => {
    const { container } = renderHeader({ session: { ...coldSession, costUsd: 0.04 } });
    expect(container.querySelector('.metric-credits')).toBeNull();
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

  it('keeps a proven zero from the daemon when nothing loaded contradicts it', () => {
    const session: Session = { ...coldSession, diffStat: { added: 0, removed: 0, files: 0 } };
    expect(changesSummary(session, [])).toEqual({ files: 0, source: 'session' });
  });

  it('overrides a stale daemon zero when the loaded transcript shows an edit', () => {
    // The store reports {0,0,0} for a session scanned before the edit landed,
    // and the index lags appends; "Changes 0" beside a visible diff is wrong.
    const session: Session = { ...coldSession, diffStat: { added: 0, removed: 0, files: 0 } };
    expect(changesSummary(session, [editItem])).toEqual({ files: 1, source: 'loaded' });
  });

  it('counts a file the agent wrote whole, which carries no hunks', () => {
    const write: ChatItem = {
      kind: 'tool',
      id: 'toolu_write',
      name: 'Write',
      input: { file_path: '/x/new.ts' },
      status: 'ok',
      file: { filePath: '/x/new.ts', structuredPatch: [] },
    };
    expect(changesSummary(coldSession, [write])).toEqual({ files: 1, source: 'loaded' });
  });

  it('counts edits a subagent made under the call that delegated them', () => {
    const subagent: ChatItem = {
      kind: 'subagent',
      id: 'toolu_task',
      agentType: 'general-purpose',
      description: 'refactor the parser',
      status: 'ok',
      items: [editItem, otherEditItem],
    };
    expect(changesSummary(coldSession, [subagent])).toEqual({ files: 2, source: 'loaded' });
    expect(editedPaths([subagent])).toEqual(new Set(['/x/y.ts', '/x/z.ts']));
  });

  it('does not count a file the agent only read', () => {
    const read: ChatItem = {
      kind: 'tool',
      id: 'toolu_read2',
      name: 'Read',
      input: { file_path: '/x/y.ts' },
      status: 'ok',
      file: { filePath: '/x/y.ts', structuredPatch: [] },
    };
    expect(editedPaths([read]).size).toBe(0);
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

describe('SessionHeader active profile', () => {
  const switchRecord: ProfileSwitchRecord = {
    profileId: 'zai',
    statusDetail: 'Switched from OpenRouter to Z.ai after a quota failure.',
    at: '2026-08-01T00:10:00.000Z',
  };

  it('hides the chip for a session with no profile', () => {
    const { container } = renderHeader({ session: coldSession });
    expect(container.querySelector('.metric-profile')).toBeNull();
  });

  it('shows a preset profile by its display name', () => {
    const { container } = renderHeader({
      session: { ...coldSession, activeProfileId: 'openrouter' },
    });
    expect(container.querySelector('.metric-profile')?.textContent).toBe('OpenRouter');
    expect(profileDisplayName('openrouter')).toBe('OpenRouter');
  });

  it('falls back to the raw id for a profile that names no shipped preset', () => {
    const { container } = renderHeader({
      session: { ...coldSession, activeProfileId: 'my-gateway' },
    });
    expect(container.querySelector('.metric-profile')?.textContent).toBe('my-gateway');
  });

  it('titles the chip with a plain label when the session never switched profile', () => {
    const { container } = renderHeader({
      session: { ...coldSession, activeProfileId: 'anthropic' },
    });
    expect(container.querySelector('.metric-profile')?.getAttribute('title')).toBe(
      'Running on Anthropic API.',
    );
    expect(profileChipTitle('anthropic', undefined)).toBe('Running on Anthropic API.');
  });

  it('titles the chip with the most recent switch, so a quota fallback is discoverable', () => {
    const earlier: ProfileSwitchRecord = {
      profileId: 'openrouter',
      statusDetail: 'Switched from Anthropic API to OpenRouter after a quota failure.',
      at: '2026-08-01T00:05:00.000Z',
    };
    const { container } = renderHeader({
      session: {
        ...coldSession,
        activeProfileId: 'zai',
        profileHistory: [earlier, switchRecord],
      },
    });
    expect(container.querySelector('.metric-profile')?.getAttribute('title')).toBe(
      switchRecord.statusDetail,
    );
    expect(profileChipTitle('zai', [earlier, switchRecord])).toBe(switchRecord.statusDetail);
  });

  it('shows a profile restored from the fallback store after a daemon restart', () => {
    // A session no runner has attached since a restart carries activeProfileId
    // from profileFallbackStore alone, with no live profileHistory yet loaded.
    const restored: Session = { ...coldSession, activeProfileId: 'zai', profileHistory: undefined };
    const { container } = renderHeader({ session: restored });
    expect(container.querySelector('.metric-profile')?.textContent).toBe('Z.ai');
  });
});
