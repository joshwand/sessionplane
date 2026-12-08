import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  PERMISSION_MODES,
  MODEL_PICKER_SHORTLIST_THRESHOLD,
  PERMISSION_MODE_CHOICES,
  type ModelShortlist,
  type Session,
} from '@sessionplane/protocol';

import {
  ComposerPickers,
  ComposerReadouts,
  contextMeterText,
  modeOptionsFor,
  permissionPickerTitle,
  readCostUsd,
  spendText,
  readCopilotUsage,
  creditsText,
} from '../src/ComposerToolbar.js';
import type { ComposerProfileOption, ModelChoice } from '../src/bridge.js';

afterEach(cleanup);
const heightDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
const widthDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
afterAll(() => {
  if (heightDescriptor !== undefined) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', heightDescriptor);
  else delete (HTMLElement.prototype as unknown as Record<string, unknown>)['offsetHeight'];
  if (widthDescriptor !== undefined) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', widthDescriptor);
  else delete (HTMLElement.prototype as unknown as Record<string, unknown>)['offsetWidth'];
});
beforeAll(() => {
  (globalThis as Record<string, unknown>)['ResizeObserver'] ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  // jsdom reports zero sizes; the combobox virtualizer needs a viewport.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 280 });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 400 });
});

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

const profiles: ComposerProfileOption[] = [
  { id: null, label: 'CLI auth' },
  { id: 'work', label: 'Work', detail: 'sonnet' },
  { id: 'personal', label: 'Personal', detail: 'opus', unavailableReason: 'missing credential' },
];

function renderToolbar(overrides: {
  session?: Session | undefined;
  permissionMode?: string;
  models?: ModelChoice[];
  shortlist?: ModelShortlist;
  onToggleStar?: (modelId: string, starred: boolean) => void;
  profiles?: ComposerProfileOption[] | undefined;
  currentProfileId?: string | null;
  onSetPermissionMode?: (mode: string) => void;
  onSetModel?: (model: string) => void;
  onSetProfile?: (profileId: string | null) => void;
  settingsOpen?: boolean;
  onToggleSettings?: () => void;
} = {}) {
  const session = 'session' in overrides ? overrides.session : baseSession;
  // The two groups sit at opposite ends of the composer's footer row, so they
  // render as siblings there and render as siblings here.
  return render(
    <div className="composer-footer">
      <ComposerPickers
        session={session}
        permissionMode={overrides.permissionMode ?? 'default'}
        models={overrides.models ?? models}
        shortlist={overrides.shortlist}
        onToggleStar={overrides.onToggleStar}
        profiles={'profiles' in overrides ? overrides.profiles : profiles}
        currentProfileId={overrides.currentProfileId ?? null}
        onSetPermissionMode={overrides.onSetPermissionMode ?? (() => undefined)}
        onSetModel={overrides.onSetModel ?? (() => undefined)}
        onSetProfile={overrides.onSetProfile ?? (() => undefined)}
      />
      <ComposerReadouts
        session={session}
        settingsOpen={overrides.settingsOpen ?? false}
        onToggleSettings={overrides.onToggleSettings ?? (() => undefined)}
      />
    </div>,
  );
}

function select(container: HTMLElement, id: string): HTMLSelectElement {
  const element = container.querySelector(`#${id}`);
  expect(element).not.toBeNull();
  return element as HTMLSelectElement;
}

describe('ComposerToolbar: permission mode', () => {
  it('describes Codex Auto as native automatic review and sends the exact mode value', () => {
    const changed = vi.fn();
    const { container } = renderToolbar({
      session: { ...baseSession, provider: 'codex' },
      permissionMode: 'auto',
      onSetPermissionMode: changed,
    });
    const picker = select(container, 'permission-mode');
    const auto = [...picker.options].find((option) => option.value === 'auto');
    expect(auto?.title).toBe('Codex automatically reviews approval requests; workspace-write sandbox');
    expect(picker.title).toBe(`Permission mode — ${auto?.title}`);
    expect([...picker.options].find((option) => option.value === 'default')?.title).toBe('Prompt for untrusted actions; workspace-write sandbox');
    fireEvent.change(picker, { target: { value: 'auto' } });
    expect(changed).toHaveBeenCalledWith('auto');
  });

  it('renders a non-default session permission mode', () => {
    const { container } = renderToolbar({
      session: { ...baseSession, permissionMode: 'plan' },
      permissionMode: 'plan',
    });
    expect(select(container, 'permission-mode').value).toBe('plan');
  });

  it('offers every supported mode, in the protocol order', () => {
    const { container } = renderToolbar();
    expect([...select(container, 'permission-mode').options].map((o) => o.value)).toEqual([
      ...PERMISSION_MODES,
    ]);
  });

  it('selects dontAsk and auto like any other supported mode', () => {
    for (const mode of ['dontAsk', 'auto'] as const) {
      const { container, unmount } = renderToolbar({
        session: { ...baseSession, permissionMode: mode },
        permissionMode: mode,
      });
      expect(select(container, 'permission-mode').value).toBe(mode);
      unmount();
    }
  });

  it('explains each mode on its option and on the control', () => {
    // dontAsk and auto do not explain themselves by name, and picking one
    // blind hands the session more autonomy than the label suggests.
    const { container } = renderToolbar({
      session: { ...baseSession, permissionMode: 'auto' },
      permissionMode: 'auto',
    });
    const picker = select(container, 'permission-mode');
    const titles = Object.fromEntries(
      [...picker.options].map((o) => [o.value, o.getAttribute('title') ?? '']),
    );
    for (const choice of PERMISSION_MODE_CHOICES) {
      expect(titles[choice.value]).toBe(choice.description);
    }
    // A native popup does not show option titles on every platform, so the
    // active mode's description is on the control too, behind the name of what
    // the control selects — its visible <label> is clipped to fit the footer.
    expect(picker.getAttribute('title')).toBe(
      'Permission mode — A model classifier approves or denies each prompt',
    );
  });

  it('names both pickers in a tooltip, since their labels are visually hidden', () => {
    // The footer is one non-wrapping row and the words did not fit, so hover
    // text is the only thing telling a sighted user what "fable-5" selects.
    const { container } = renderToolbar();
    expect(container.querySelector('#model-select')?.getAttribute('title')).toBe(
      'Model for the next turn',
    );
    // A mode with no description of its own still says what it is.
    expect(permissionPickerTitle(undefined)).toBe('Permission mode');
  });

  it('marks the mode that runs with no permission checks', () => {
    const { container } = renderToolbar();
    const bypass = [...select(container, 'permission-mode').options].find(
      (o) => o.value === 'bypassPermissions',
    );
    expect(bypass?.textContent).toBe('⚠ Bypass permissions');
    // Unmarked until it is the one in force.
    expect(select(container, 'permission-mode').className).toBe('');

    const { container: chosen } = renderToolbar({
      session: { ...baseSession, permissionMode: 'bypassPermissions' },
      permissionMode: 'bypassPermissions',
    });
    expect(select(chosen, 'permission-mode').className).toBe('unchecked-mode');
  });

  it('keeps a mode this build does not know, and says where it came from', () => {
    // Only the session record can produce one: the picker cannot set it.
    const { container } = renderToolbar({
      session: { ...baseSession, permissionMode: 'plan-v2' },
      permissionMode: 'plan-v2',
    });
    const picker = select(container, 'permission-mode');
    expect(picker.value).toBe('plan-v2');
    const kept = [...picker.options][0];
    expect(kept?.value).toBe('plan-v2');
    expect(kept?.textContent).toBe('plan-v2 (unrecognized)');
    expect(kept?.getAttribute('title')).toContain('Recorded by another Claude Code version');
    // The supported modes stay available alongside it.
    expect([...picker.options].map((o) => o.value)).toEqual(['plan-v2', ...PERMISSION_MODES]);
  });

  it('adds no synthesized option for a supported or empty mode', () => {
    expect(modeOptionsFor('plan').map((m) => m.value)).toEqual([...PERMISSION_MODES]);
    expect(modeOptionsFor('').map((m) => m.value)).toEqual([...PERMISSION_MODES]);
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
  const trigger = (): HTMLButtonElement => screen.getByRole('button', { name: 'Model' }) as HTMLButtonElement;
  const open = (): HTMLInputElement => {
    fireEvent.click(trigger());
    return screen.getByRole('combobox', { name: 'Search models' }) as HTMLInputElement;
  };
  const optionTexts = (): string[] => within(screen.getByRole('listbox')).queryAllByRole('option').map((o) => o.textContent ?? '');

  it('choosing a model posts setModel through the callback and shows it at once', () => {
    const onSetModel = vi.fn();
    renderToolbar({ session: { ...baseSession, model: 'sonnet' }, onSetModel });
    expect(trigger().textContent).toBe('Sonnet');
    open();
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: /Opus/ }));
    expect(onSetModel).toHaveBeenCalledWith('opus');
    expect(trigger().textContent).toBe('Opus');
  });

  it('re-syncs the optimistic value when the session reports a model', () => {
    const { rerender } = renderToolbar({ session: { ...baseSession, model: 'sonnet' } });
    open();
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: /Opus/ }));
    expect(trigger().textContent).toBe('Opus');
    const props = {
      permissionMode: 'default',
      models,
      profiles,
      currentProfileId: null,
      onSetPermissionMode: () => undefined,
      onSetModel: () => undefined,
      onSetProfile: () => undefined,
    };
    rerender(<ComposerPickers session={{ ...baseSession, model: 'sonnet' }} {...props} />);
    expect(trigger().textContent).toBe('Sonnet');
  });

  it('filters by ID and by display name', () => {
    renderToolbar({
      session: { ...baseSession, model: 'sonnet' },
      models: [
        { value: 'vendor/alpha-1', displayName: 'Alpha' },
        { value: 'vendor/beta-2', displayName: 'Beta' },
        { value: 'sonnet', displayName: 'Sonnet' },
      ],
    });
    const input = open();
    fireEvent.change(input, { target: { value: 'vendor/beta' } });
    expect(optionTexts().some((t) => t.includes('Beta'))).toBe(true);
    expect(optionTexts().some((t) => t.includes('Alpha'))).toBe(false);
    fireEvent.change(input, { target: { value: 'alph' } });
    expect(optionTexts().some((t) => t.includes('Alpha'))).toBe(true);
    expect(optionTexts().some((t) => t.includes('Beta'))).toBe(false);
  });

  it('keyboard selection calls onSetModel', () => {
    const onSetModel = vi.fn();
    renderToolbar({ session: { ...baseSession, model: 'sonnet' }, onSetModel });
    const input = open();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSetModel).toHaveBeenCalledWith('opus');
  });

  it('lists every model with an empty query', () => {
    const many: ModelChoice[] = Array.from({ length: 40 }, (_, i) => ({
      value: `m${i}`,
      displayName: `Model ${i}`,
    }));
    renderToolbar({ session: { ...baseSession, model: 'm0' }, models: many });
    open();
    // The listbox is virtualized, so the set size reports the full row count.
    expect(within(screen.getByRole('listbox')).getAllByRole('option')[0]?.getAttribute('aria-setsize')).toBe('40');
  });

  it('shows row metadata', () => {
    renderToolbar({
      session: { ...baseSession, model: 'sonnet' },
      models: [
        {
          value: 'sonnet',
          displayName: 'Sonnet',
          contextLength: 200_000,
          pricing: { inputPerMillionTokens: 3, outputPerMillionTokens: 15 },
        },
      ],
    });
    open();
    expect(optionTexts()[0]).toContain('200K tokens');
    expect(optionTexts()[0]).toContain('$3 / $15 per M tokens');
  });

  it('an empty models list still shows and offers the current model', () => {
    renderToolbar({ session: { ...baseSession, model: 'claude-sonnet-5' }, models: [] });
    expect(trigger().textContent).toBe('claude-sonnet-5');
    expect(trigger().disabled).toBe(false);
    open();
    expect(optionTexts()).toHaveLength(1);
  });

  it('a session model missing from the catalog stays listed first without a warning suffix', () => {
    renderToolbar({ session: { ...baseSession, model: 'claude-opus-4-7' } });
    expect(trigger().textContent).toBe('claude-opus-4-7');
    open();
    const texts = optionTexts();
    expect(texts).toHaveLength(3);
    expect(texts[0]).toBe('claude-opus-4-7');
    expect(texts.join('|')).not.toContain('not in catalog');
  });

  it('returns focus to the trigger after selecting and after Escape', async () => {
    renderToolbar({ session: { ...baseSession, model: 'sonnet' } });
    open();
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: /Opus/ }));
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
    const input = open();
    fireEvent.keyDown(input, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
  });

  it('is disabled with no session', () => {
    renderToolbar({ session: undefined });
    expect(trigger().disabled).toBe(true);
  });

  it('keeps the visible label association and tooltip', () => {
    const { container } = renderToolbar();
    expect(container.querySelector('label[for="model-select"]')).not.toBeNull();
    expect(container.querySelector('#model-select')).toBe(trigger());
  });

  it('Escape closes the popup without reaching ancestor key handlers', () => {
    const onKeyDown = vi.fn();
    render(
      <div onKeyDown={onKeyDown}>
        <ComposerPickers
          session={{ ...baseSession, model: 'sonnet' }}
          permissionMode="default"
          models={models}
          profiles={profiles}
          currentProfileId={null}
          onSetPermissionMode={() => undefined}
          onSetModel={() => undefined}
          onSetProfile={() => undefined}
        />
      </div>,
    );
    const input = open();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onKeyDown).not.toHaveBeenCalled();
  });
});

describe('ComposerToolbar: provider profile picker', () => {
  it('renders every profile plus the unprofiled row, with the current one selected', () => {
    const { container } = renderToolbar({ currentProfileId: 'work' });
    const picker = select(container, 'profile-select');
    expect([...picker.options].map((o) => o.value)).toEqual(['', 'work', 'personal']);
    expect([...picker.options].map((o) => o.textContent)).toEqual(['CLI auth', 'Work', 'Personal']);
    expect(picker.value).toBe('work');
  });

  it('shows the target model as option detail', () => {
    const { container } = renderToolbar();
    const picker = select(container, 'profile-select');
    const work = [...picker.options].find((o) => o.value === 'work');
    expect(work?.title).toContain('sonnet');
  });

  it('disables an option with an unavailable reason, naming it on the title', () => {
    const { container } = renderToolbar();
    const picker = select(container, 'profile-select');
    const personal = [...picker.options].find((o) => o.value === 'personal');
    expect(personal?.disabled).toBe(true);
    expect(personal?.title).toContain('missing credential');
  });

  it('posts setProfile on change and updates the selection optimistically', () => {
    const onSetProfile = vi.fn();
    const { container } = renderToolbar({ currentProfileId: null, onSetProfile });
    const picker = select(container, 'profile-select');
    fireEvent.change(picker, { target: { value: 'work' } });
    expect(onSetProfile).toHaveBeenCalledWith('work');
    expect(picker.value).toBe('work');
  });

  it('posts null when switching back to the unprofiled row', () => {
    const onSetProfile = vi.fn();
    const { container } = renderToolbar({ currentProfileId: 'work', onSetProfile });
    fireEvent.change(select(container, 'profile-select'), { target: { value: '' } });
    expect(onSetProfile).toHaveBeenCalledWith(null);
  });

  it('is disabled while a turn is in flight, with a tooltip explaining why', () => {
    const { container } = renderToolbar({ session: { ...baseSession, status: 'running' } });
    const picker = select(container, 'profile-select');
    expect(picker.disabled).toBe(true);
    expect(picker.title).toContain('restarts');
    expect(picker.title).toContain('no turn is in flight');
  });

  it('is disabled while a permission request or question is pending', () => {
    const { container } = renderToolbar({ session: { ...baseSession, status: 'needs-input' } });
    expect(select(container, 'profile-select').disabled).toBe(true);
  });

  it('is disabled for an unknown-status session, which may be owned externally', () => {
    const { container } = renderToolbar({ session: { ...baseSession, status: 'unknown' } });
    expect(select(container, 'profile-select').disabled).toBe(true);
  });

  it('is enabled for a done session, since the extension resumes before switching', () => {
    const { container } = renderToolbar({ session: { ...baseSession, status: 'done' } });
    expect(select(container, 'profile-select').disabled).toBe(false);
  });

  it('is enabled for an idle session', () => {
    const { container } = renderToolbar({ session: { ...baseSession, status: 'idle' } });
    expect(select(container, 'profile-select').disabled).toBe(false);
  });

  it('is enabled for a session in error, since switching profiles is a main way to recover', () => {
    const { container } = renderToolbar({ session: { ...baseSession, status: 'error' } });
    expect(select(container, 'profile-select').disabled).toBe(false);
  });

  it('is disabled without a session', () => {
    const { container } = renderToolbar({ session: undefined });
    expect(select(container, 'profile-select').disabled).toBe(true);
  });

  it('is disabled before any profiles message has arrived', () => {
    const { container } = renderToolbar({ profiles: undefined });
    // No message yet means no real profile is known, so the picker itself is
    // absent — same as the only-unprofiled case, since there is nothing to pick.
    expect(container.querySelector('#profile-select')).toBeNull();
  });

  it('is hidden entirely when only the unprofiled row exists', () => {
    const { container } = renderToolbar({ profiles: [{ id: null, label: 'CLI auth' }] });
    expect(container.querySelector('#profile-select')).toBeNull();
  });

  it('re-syncs to a new current profile when a fresh profiles message arrives', () => {
    const { container, rerender } = render(
      <ComposerPickers
        session={baseSession}
        permissionMode="default"
        models={models}
        profiles={profiles}
        currentProfileId="work"
        onSetPermissionMode={() => undefined}
        onSetModel={() => undefined}
        onSetProfile={() => undefined}
      />,
    );
    expect(select(container, 'profile-select').value).toBe('work');
    rerender(
      <ComposerPickers
        session={baseSession}
        permissionMode="default"
        models={models}
        profiles={[...profiles]}
        currentProfileId="personal"
        onSetPermissionMode={() => undefined}
        onSetModel={() => undefined}
        onSetProfile={() => undefined}
      />,
    );
    expect(select(container, 'profile-select').value).toBe('personal');
  });

  it('reverts an optimistic pick when the host re-sends the prior current id', () => {
    const onSetProfile = vi.fn();
    const { container, rerender } = render(
      <ComposerPickers
        session={{ ...baseSession, status: 'idle' }}
        permissionMode="default"
        models={models}
        profiles={profiles}
        currentProfileId="work"
        onSetPermissionMode={() => undefined}
        onSetModel={() => undefined}
        onSetProfile={onSetProfile}
      />,
    );
    const picker = select(container, 'profile-select');
    fireEvent.change(picker, { target: { value: 'personal' } });
    expect(picker.value).toBe('personal');
    // The switch was refused; the host re-sends the same profiles list and the
    // current id it always had, and the control snaps back to it.
    rerender(
      <ComposerPickers
        session={{ ...baseSession, status: 'idle' }}
        permissionMode="default"
        models={models}
        profiles={[...profiles]}
        currentProfileId="work"
        onSetPermissionMode={() => undefined}
        onSetModel={() => undefined}
        onSetProfile={onSetProfile}
      />,
    );
    expect(picker.value).toBe('work');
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

describe('ComposerToolbar: Copilot credits readout', () => {
  const usage = { credits: 3.84, requests: 7, inputTokens: 12_000, outputTokens: 3_400, cacheReadTokens: 50_000, cacheCreationTokens: 800 };

  it('renders no credits chip without copilotUsage', () => {
    const { container } = renderToolbar({ session: { ...baseSession, costUsd: 0.04 } as Session });
    expect(container.querySelector('.credits-meter')).toBeNull();
    expect(container.querySelector('.toolbar-readouts')?.textContent).not.toContain('credits');
  });

  it('shows credits after the spend chip with a tooltip listing requests and tokens', () => {
    const { container } = renderToolbar({ session: { ...baseSession, costUsd: 0.04, copilotUsage: usage } as Session });
    expect(container.querySelector('.spend-meter')?.textContent).toBe('$0.04+');
    const chip = container.querySelector('.credits-meter');
    expect(chip?.textContent).toBe(' · 3.8 credits');
    const title = chip?.getAttribute('title') ?? '';
    expect(title).toContain('Requests: 7');
    expect(title).toContain('Input tokens: 12,000');
    expect(title).toContain('Output tokens: 3,400');
    expect(title).toContain('Cache-read tokens: 50,000');
    expect(title).toContain('Cache-creation tokens: 800');
  });

  it('shows credits alone when there is no dollar spend', () => {
    const { container } = renderToolbar({ session: { ...baseSession, copilotUsage: usage } as Session });
    expect(container.querySelector('.credits-meter')?.textContent).toBe('3.8 credits');
  });

  it('rounds to one decimal under 100 credits and to integers above', () => {
    expect(creditsText(3.84)).toBe('3.8 credits');
    expect(creditsText(99.94)).toBe('99.9 credits');
    expect(creditsText(100.4)).toBe('100 credits');
    expect(creditsText(1234.56)).toBe('1235 credits');
  });

  it('reads malformed usage as absent', () => {
    expect(readCopilotUsage({ ...baseSession, copilotUsage: { credits: 'x' } } as unknown as Session)).toBeUndefined();
    expect(readCopilotUsage(baseSession)).toBeUndefined();
  });
});

describe('ComposerToolbar: model shortlist', () => {
  const trigger = (): HTMLButtonElement => screen.getByRole('button', { name: 'Model' }) as HTMLButtonElement;
  const open = (): HTMLInputElement => {
    fireEvent.click(trigger());
    return screen.getByRole('combobox', { name: 'Search models' }) as HTMLInputElement;
  };
  const optionTexts = (): string[] => within(screen.getByRole('listbox')).queryAllByRole('option').map((o) => o.textContent ?? '');
  const catalog = (count: number): ModelChoice[] =>
    Array.from({ length: count }, (_, i) => ({ value: `m${i}`, displayName: `Model ${i}` }));
  const shortlist: ModelShortlist = { starred: ['m5', 'm2'], recents: ['m7', 'm5', 'm9'] };
  const stars = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('.model-combobox-star'));

  it('opens to current, starred and recents in order with a footer above the threshold', () => {
    renderToolbar({ session: { ...baseSession, model: 'm1' }, models: catalog(MODEL_PICKER_SHORTLIST_THRESHOLD + 1), shortlist, onToggleStar: vi.fn() });
    open();
    expect(optionTexts().map((t) => t.replace(/m\d+$/, ''))).toEqual([
      'Model 1', 'Model 5', 'Model 2', 'Model 7', 'Model 9', `Type to search all ${MODEL_PICKER_SHORTLIST_THRESHOLD + 1} models`,
    ]);
  });

  it('a query searches the full catalog', () => {
    renderToolbar({ session: { ...baseSession, model: 'm1' }, models: catalog(MODEL_PICKER_SHORTLIST_THRESHOLD + 1), shortlist, onToggleStar: vi.fn() });
    const input = open();
    fireEvent.change(input, { target: { value: 'Model 2' } });
    expect(optionTexts().some((t) => t.startsWith('Model 20'))).toBe(true);
  });

  it('lists every model at exactly the threshold, but still offers stars', () => {
    const onToggleStar = vi.fn();
    renderToolbar({ session: { ...baseSession, model: 'm1' }, models: catalog(MODEL_PICKER_SHORTLIST_THRESHOLD), shortlist, onToggleStar });
    open();
    expect(within(screen.getByRole('listbox')).getAllByRole('option')[0]!.getAttribute('aria-setsize')).toBe(String(MODEL_PICKER_SHORTLIST_THRESHOLD));
    expect(stars().length).toBeGreaterThan(0);
    fireEvent.click(stars()[0]!);
    expect(onToggleStar).toHaveBeenCalledWith('m0', true);
  });

  it('marks starred rows', () => {
    renderToolbar({ session: { ...baseSession, model: 'm1' }, models: catalog(MODEL_PICKER_SHORTLIST_THRESHOLD), shortlist, onToggleStar: vi.fn() });
    open();
    expect(document.querySelectorAll('.model-combobox-star.starred')).toHaveLength(2);
  });

  it('shows a starred or recent ID missing from the catalog as a selectable saved ID', () => {
    const onSetModel = vi.fn();
    renderToolbar({
      session: { ...baseSession, model: 'm1' }, models: catalog(MODEL_PICKER_SHORTLIST_THRESHOLD + 1), onSetModel,
      shortlist: { starred: ['old/star'], recents: ['old/recent'] }, onToggleStar: vi.fn(),
    });
    open();
    const row = within(screen.getByRole('listbox')).getByRole('option', { name: /old\/recent/ });
    expect(row.textContent).toContain('(saved ID)');
    expect(optionTexts().some((t) => t.includes('old/star') && t.includes('(saved ID)'))).toBe(true);
    fireEvent.click(row);
    expect(onSetModel).toHaveBeenCalledWith('old/recent');
  });

  it('behaves as before without a shortlist', () => {
    renderToolbar({ session: { ...baseSession, model: 'm1' }, models: catalog(MODEL_PICKER_SHORTLIST_THRESHOLD + 1), onToggleStar: vi.fn() });
    open();
    expect(within(screen.getByRole('listbox')).getAllByRole('option')[0]!.getAttribute('aria-setsize')).toBe(String(MODEL_PICKER_SHORTLIST_THRESHOLD + 1));
    expect(stars()).toHaveLength(0);
    expect(screen.queryByText(/Type to search all/)).toBeNull();
  });
});
