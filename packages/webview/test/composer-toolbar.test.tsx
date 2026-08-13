import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Session } from '@vsagent/protocol';

import {
  ComposerToolbar,
  contextMeterText,
  readCostUsd,
  spendText,
} from '../src/ComposerToolbar.js';
import type { ModelChoice } from '../src/bridge.js';

afterEach(cleanup);

const baseSession: Session = {
  sessionId: 's1',
  project: { rootPath: '/Users/test/beta', name: 'beta' },
  title: 'Test session',
  status: 'idle',
  liveness: 'attached',
  lastActivityAt: '2026-08-01T00:00:00.000Z',
  transcriptPath: '/tmp/s1.jsonl',
};

const models: ModelChoice[] = [
  { value: 'sonnet', displayName: 'Sonnet', description: 'balanced' },
  { value: 'opus', displayName: 'Opus' },
];

function renderToolbar(overrides: {
  session?: Session | undefined;
  permissionMode?: string;
  models?: ModelChoice[];
  onSetPermissionMode?: (mode: string) => void;
  onSetModel?: (model: string) => void;
  settingsOpen?: boolean;
  onToggleSettings?: () => void;
} = {}) {
  return render(
    <ComposerToolbar
      session={'session' in overrides ? overrides.session : baseSession}
      permissionMode={overrides.permissionMode ?? 'default'}
      models={overrides.models ?? models}
      onSetPermissionMode={overrides.onSetPermissionMode ?? (() => undefined)}
      onSetModel={overrides.onSetModel ?? (() => undefined)}
      settingsOpen={overrides.settingsOpen ?? false}
      onToggleSettings={overrides.onToggleSettings ?? (() => undefined)}
    />,
  );
}

function select(container: HTMLElement, id: string): HTMLSelectElement {
  const element = container.querySelector(`#${id}`);
  expect(element).not.toBeNull();
  return element as HTMLSelectElement;
}

describe('ComposerToolbar: permission mode', () => {
  it('renders a non-default session permission mode', () => {
    const { container } = renderToolbar({
      session: { ...baseSession, permissionMode: 'plan' },
      permissionMode: 'plan',
    });
    expect(select(container, 'permission-mode').value).toBe('plan');
  });

  it('a mode outside the standard options renders selected via its own option', () => {
    const { container } = renderToolbar({
      session: { ...baseSession, permissionMode: 'auto' },
      permissionMode: 'auto',
    });
    const picker = select(container, 'permission-mode');
    expect(picker.value).toBe('auto');
    const autoOption = [...picker.options].find((o) => o.value === 'auto');
    expect(autoOption?.textContent).toBe('auto');
    // The standard modes stay available alongside the synthesized one.
    expect([...picker.options].map((o) => o.value)).toEqual([
      'auto',
      'default',
      'acceptEdits',
      'plan',
      'bypassPermissions',
    ]);
  });

  it('mode change invokes the callback', () => {
    const onSetPermissionMode = vi.fn();
    const { container } = renderToolbar({ onSetPermissionMode });
    fireEvent.change(select(container, 'permission-mode'), {
      target: { value: 'acceptEdits' },
    });
    expect(onSetPermissionMode).toHaveBeenCalledWith('acceptEdits');
  });
});

describe('ComposerToolbar: model picker', () => {
  it('model change posts setModel through the callback and updates the selection', () => {
    const onSetModel = vi.fn();
    const { container } = renderToolbar({
      session: { ...baseSession, model: 'sonnet' },
      onSetModel,
    });
    const picker = select(container, 'model-select');
    expect(picker.value).toBe('sonnet');
    fireEvent.change(picker, { target: { value: 'opus' } });
    expect(onSetModel).toHaveBeenCalledWith('opus');
    expect(picker.value).toBe('opus');
  });

  it('an empty models list still shows the current model', () => {
    const { container } = renderToolbar({
      session: { ...baseSession, model: 'claude-sonnet-5' },
      models: [],
    });
    const picker = select(container, 'model-select');
    expect(picker.value).toBe('claude-sonnet-5');
    expect(picker.options).toHaveLength(1);
    expect(picker.options[0]?.textContent).toBe('claude-sonnet-5');
  });

  it('a session model missing from the list is prepended as its own option', () => {
    const { container } = renderToolbar({
      session: { ...baseSession, model: 'claude-opus-4-7' },
    });
    const picker = select(container, 'model-select');
    expect(picker.value).toBe('claude-opus-4-7');
    expect([...picker.options].map((o) => o.value)).toEqual([
      'claude-opus-4-7',
      'sonnet',
      'opus',
    ]);
  });
});

describe('ComposerToolbar: settings toggle', () => {
  it('reports the open state and invokes the callback on click', () => {
    const onToggleSettings = vi.fn();
    const { container } = renderToolbar({ onToggleSettings });
    const toggle = container.querySelector('.settings-toggle') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(onToggleSettings).toHaveBeenCalledTimes(1);
  });

  it('is disabled without a session', () => {
    const { container } = renderToolbar({ session: undefined });
    expect((container.querySelector('.settings-toggle') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('ComposerToolbar: context meter', () => {
  it('renders used, max, and percentage when the window size is known', () => {
    const { container } = renderToolbar({
      session: { ...baseSession, contextUsage: { usedTokens: 12_000, maxTokens: 200_000 } },
    });
    expect(container.querySelector('.context-meter')?.textContent).toBe('12k / 200k · 6%');
  });

  it('renders only the used count when the window size is unknown', () => {
    const { container } = renderToolbar({
      session: { ...baseSession, contextUsage: { usedTokens: 34_500 } },
    });
    expect(container.querySelector('.context-meter')?.textContent).toBe('35k tokens');
  });

  it('renders no meter without context usage', () => {
    const { container } = renderToolbar();
    expect(container.querySelector('.context-meter')).toBeNull();
  });

  it('formats sub-thousand counts without the k suffix', () => {
    expect(contextMeterText({ usedTokens: 900 })).toBe('900 tokens');
  });

  it('clamps the percentage at 100 when usage exceeds the window', () => {
    expect(contextMeterText({ usedTokens: 250_000, maxTokens: 200_000 })).toBe(
      '250k / 200k · 100%',
    );
  });
});

// costUsd is only ever spend this daemon watched live: transcripts carry no
// cost data, so absent is the common case and a present value is a floor on the
// session's lifetime cost, never the total. These cases pin both halves.
describe('ComposerToolbar: spend readout', () => {
  it('renders nothing when the session carries no cost', () => {
    const { container } = renderToolbar();
    expect(container.querySelector('.spend-meter')).toBeNull();
    expect(readCostUsd(baseSession)).toBeUndefined();
  });

  it('leaves the rest of the footer intact when there is no spend to show', () => {
    const { container } = renderToolbar({
      session: { ...baseSession, contextUsage: { usedTokens: 12_000, maxTokens: 200_000 } },
    });
    const readouts = container.querySelector('.toolbar-readouts');
    expect(readouts?.textContent).toBe('12k / 200k · 6%⚙');
  });

  it('renders the dollar amount when the daemon reports one', () => {
    const { container } = renderToolbar({
      session: { ...baseSession, costUsd: 1.2345 } as Session,
    });
    expect(container.querySelector('.spend-meter')?.textContent).toBe('$1.23+');
  });

  it('marks the amount as a floor rather than the session total', () => {
    const { container } = renderToolbar({
      session: { ...baseSession, costUsd: 0.05 } as Session,
    });
    const meter = container.querySelector('.spend-meter');
    // Visible qualifier, so a quick read cannot take it for a lifetime total.
    expect(meter?.textContent?.endsWith('+')).toBe(true);
    // And the full explanation on hover, also exposed to assistive tech.
    const title = meter?.getAttribute('title') ?? '';
    expect(title).toContain('At least this much');
    expect(title).toContain('since it attached');
    expect(title).toContain('Not the session total.');
    expect(meter?.getAttribute('aria-label')).toBe(title);
  });

  it('ignores a non-numeric or non-finite cost rather than showing a placeholder', () => {
    expect(readCostUsd({ ...baseSession, costUsd: 'lots' } as unknown as Session)).toBeUndefined();
    expect(readCostUsd({ ...baseSession, costUsd: NaN } as unknown as Session)).toBeUndefined();
    expect(readCostUsd(undefined)).toBeUndefined();
  });

  it('formats to cents, keeping the floor marker at every magnitude', () => {
    // The daemon rounds to six decimals and omits the field entirely when
    // nothing was spent, so a sub-cent value is real spend, not a zero.
    expect(spendText(0.004321)).toBe('$0.00+');
    expect(spendText(12.5)).toBe('$12.50+');
    expect(spendText(1234.567)).toBe('$1234.57+');
  });
});
