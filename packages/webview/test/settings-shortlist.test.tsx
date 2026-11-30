import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SettingsSnapshot, SettingsViewMessage, SettingsScopedValue } from '@sessionplane/session-view';
import { optionIds, stubElementSizes } from './model-picker-helpers.js';
import { Settings } from '../src/settings/Settings.js';
import { ModelPicker, type ModelPickerProps } from '../src/settings/ModelPicker.js';

stubElementSizes();
const posted: SettingsViewMessage[] = [];
(globalThis as typeof globalThis & { acquireVsCodeApi: () => { postMessage(message: SettingsViewMessage): void } }).acquireVsCodeApi = () => ({ postMessage: message => posted.push(message) });
const scoped = <T,>(value: T): SettingsScopedValue<T> => ({ value, inheritedValue: value, supported: true });
function fixture(): SettingsSnapshot {
  return { scope: { kind: 'user' }, availableScopes: [{ kind: 'user' }], primaryProfiles: {}, environment: [], disabledProfileIds: [],
    defaults: {
      claude: { primaryProfile: scoped(''), defaultModel: scoped('saved-claude'), fallbackProfiles: scoped([]) },
      codex: { primaryProfile: scoped(''), defaultModel: scoped('saved-codex'), fallbackProfiles: scoped([]) },
      permissionMode: { ...scoped('default' as const), effectiveValue: 'default' },
    },
    profiles: [],
  };
}
const catalog = [{ id: 'a', canonical: 'a' }, { id: 'b', canonical: 'b' }, { id: 'c', canonical: 'c' }];
function reply(data: unknown) { act(() => { window.dispatchEvent(new MessageEvent('message', { data })); }); }
const loads = () => posted.filter((m): m is Extract<SettingsViewMessage, { type: 'loadModels' }> => m.type === 'loadModels');
const toggles = () => posted.filter((m): m is Extract<SettingsViewMessage, { type: 'toggleModelStar' }> => m.type === 'toggleModelStar');
const stars = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.model-combobox-star')];
const starredCount = (): number => document.querySelectorAll('.model-combobox-star.starred').length;
const closePopup = (): void => { fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search models' }), { key: 'Escape' }); };
async function mount() {
  render(<Settings />);
  reply({ type: 'settingsSnapshot', requestId: 'initial', snapshot: fixture(), baseline: 'b1' });
  await screen.findByLabelText('Claude default model');
}
afterEach(() => { cleanup(); posted.length = 0; });

describe('Settings model shortlist', () => {
  it('lists starred models first, posts a toggle for the right key and never dirties the form', async () => {
    await mount();
    const claude = loads().find(r => r.provider === 'claude')!;
    reply({ type: 'settingsModels', requestId: claude.requestId, catalog, source: 'live', shortlist: { starred: ['c'], recent: [] } });
    expect(optionIds('Claude default model').filter(id => id !== '' && !id.startsWith('saved-') && id !== 'Use the CLI default')).toEqual(['c', 'a', 'b']);
    fireEvent.click(screen.getByRole('button', { name: 'Claude default model' }));
    expect(starredCount()).toBe(1);
    fireEvent.click(stars().find(el => el.closest('[role=option]')?.querySelector('.model-combobox-name')?.textContent === 'a')!);
    expect(toggles()).toHaveLength(1);
    expect(toggles()[0]).toMatchObject({ scope: { kind: 'user' }, provider: 'claude', modelId: 'a', starred: true });
    expect('profileId' in toggles()[0]!).toBe(false);
    expect(starredCount()).toBe(2);
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(posted.some(m => m.type === 'saveDefault')).toBe(false);
  });

  it('updates stars from a matching settingsModelShortlist only', async () => {
    await mount();
    const claude = loads().find(r => r.provider === 'claude')!;
    reply({ type: 'settingsModels', requestId: claude.requestId, catalog, source: 'live', shortlist: { starred: [], recent: [] } });
    reply({ type: 'settingsModelShortlist', provider: 'codex', shortlist: { starred: ['b'], recent: [] } });
    reply({ type: 'settingsModelShortlist', profileId: 'p', shortlist: { starred: ['b'], recent: [] } });
    fireEvent.click(screen.getByRole('button', { name: 'Claude default model' }));
    expect(starredCount()).toBe(0);
    closePopup();
    reply({ type: 'settingsModelShortlist', provider: 'claude', shortlist: { starred: ['b'], recent: [] } });
    fireEvent.click(screen.getByRole('button', { name: 'Claude default model' }));
    expect(starredCount()).toBe(1);
  });

  it('keeps a toggle when an older catalog reply arrives after it, until the host answers', async () => {
    await mount();
    const claude = loads().find(r => r.provider === 'claude')!;
    reply({ type: 'settingsModels', requestId: claude.requestId, catalog, source: 'live', shortlist: { starred: [], recent: [] } });
    fireEvent.click(screen.getByRole('button', { name: 'Claude default model' }));
    fireEvent.click(stars().find(el => el.closest('[role=option]')?.querySelector('.model-combobox-name')?.textContent === 'a')!);
    expect(starredCount()).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh claude default model catalog' }));
    const refresh = loads().at(-1)!;
    reply({ type: 'settingsModels', requestId: refresh.requestId, catalog, source: 'live', shortlist: { starred: [], recent: [] } });
    expect(starredCount()).toBe(1);
    reply({ type: 'settingsModelShortlist', provider: 'claude', shortlist: { starred: ['a'], recent: [] } });
    expect(starredCount()).toBe(1);
    reply({ type: 'settingsModelShortlist', provider: 'claude', shortlist: { starred: [], recent: [] } });
    expect(starredCount()).toBe(0);
  });

  it('renders no stars when the daemon sent no shortlist', async () => {
    await mount();
    const claude = loads().find(r => r.provider === 'claude')!;
    reply({ type: 'settingsModels', requestId: claude.requestId, catalog, source: 'live' });
    fireEvent.click(screen.getByRole('button', { name: 'Claude default model' }));
    expect(stars()).toHaveLength(0);
  });
});

function props(overrides: Partial<ModelPickerProps> = {}): ModelPickerProps {
  return { label: 'Primary model', value: 'a', catalog, onChange: vi.fn(), onRefresh: vi.fn(), ...overrides };
}
const LABEL = 'Primary model';

describe('ModelPicker shortlist', () => {
  it('orders starred models first in starred order', () => {
    render(<ModelPicker {...props({ starred: ['c', 'b'], onToggleStar: vi.fn() })} />);
    expect(optionIds(LABEL)).toEqual(['Choose a model', 'c', 'b', 'a']);
  });

  it('lists a starred ID missing from the catalog and selects it without an entry', () => {
    const p = props({ starred: ['ghost'], onToggleStar: vi.fn() });
    render(<ModelPicker {...p} />);
    expect(optionIds(LABEL)).toEqual(['Choose a model', 'ghost (saved ID)', 'a', 'b', 'c']);
    fireEvent.click(screen.getByRole('button', { name: LABEL }));
    expect(screen.getAllByRole('option').find(o => o.textContent?.includes('ghost'))!.textContent).toContain('ghost (saved ID)');
    fireEvent.click(screen.getAllByRole('option').find(o => o.textContent?.includes('ghost'))!);
    expect(p.onChange).toHaveBeenCalledWith('ghost', undefined);
  });

  it('toggling a star never calls onChange', () => {
    const p = props({ starred: [], onToggleStar: vi.fn() });
    render(<ModelPicker {...p} />);
    fireEvent.click(screen.getByRole('button', { name: LABEL }));
    fireEvent.click(stars()[1]!);
    expect(p.onToggleStar).toHaveBeenCalledWith('b', true);
    expect(p.onChange).not.toHaveBeenCalled();
  });

  it('a disabled picker offers no star toggles', () => {
    const p = props({ starred: ['b'], onToggleStar: vi.fn(), disabled: true });
    render(<ModelPicker {...p} />);
    expect((screen.getByRole('button', { name: LABEL }) as HTMLButtonElement).disabled).toBe(true);
    expect(stars()).toHaveLength(0);
  });
});
