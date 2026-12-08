import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SettingsSnapshot, SettingsViewMessage, SettingsScopedValue } from '@sessionplane/session-view';
import { Settings } from '../src/settings/Settings.js';

const posted: SettingsViewMessage[] = [];
(globalThis as typeof globalThis & { acquireVsCodeApi: () => { postMessage(message: SettingsViewMessage): void } }).acquireVsCodeApi = () => ({ postMessage: message => posted.push(message) });
const scoped = <T,>(value: T): SettingsScopedValue<T> => ({ value, inheritedValue: value, supported: true });
function fixture(preset: boolean, disabled = false): SettingsSnapshot {
  return { scope: { kind: 'workspace' }, availableScopes: [{ kind: 'user' }, { kind: 'workspace' }], primaryProfiles: {}, disabledProfileIds: disabled ? ['profile'] : [], environment: [],
    profiles: [{ id: 'profile', preset, source: preset ? 'inherited' : 'local', credential: { source: 'secret', description: 'Key saved' }, environment: [], fields: {
      displayName: 'Example', baseUrl: 'https://example.test', harnesses: ['claude', 'codex'], primaryModel: 'm', subagentModel: 'm', catalog: [{ id: 'm', canonical: 'm' }],
    } }],
    defaults: {
      claude: { primaryProfile: scoped(''), defaultModel: scoped(''), fallbackProfiles: scoped([]) },
      codex: { primaryProfile: scoped(''), defaultModel: scoped(''), fallbackProfiles: scoped([]) },
      permissionMode: { ...scoped('default' as const), effectiveValue: 'default' },
    },
  };
}
function reply(data: unknown) { act(() => { window.dispatchEvent(new MessageEvent('message', { data })); }); }
function mount(snapshot: SettingsSnapshot) {
  render(<Settings />); reply({ type: 'settingsSnapshot', requestId: 'initial', snapshot, baseline: 'b1' });
  fireEvent.click(screen.getByRole('button', { name: 'Providers', exact: true }));
}
const toggle = () => screen.getByLabelText('Enabled on this machine') as HTMLInputElement;
const visibilityRequest = () => posted.find(message => message.type === 'setProfileEnabled')!;
afterEach(() => { cleanup(); posted.length = 0; });

describe('Settings profile visibility', () => {
  it.each([false, true])('disables custom/preset=%s only after host confirmation and retains definition/key', preset => {
    const snapshot = fixture(preset); mount(snapshot);
    expect(toggle().checked).toBe(true);
    expect(toggle().disabled).toBe(false);
    fireEvent.click(toggle());
    expect(visibilityRequest()).toMatchObject({ type: 'setProfileEnabled', profileId: 'profile', enabled: false, scope: { kind: 'workspace' }, baseline: 'b1' });
    expect(toggle().checked).toBe(true);
    reply({ type: 'settingsResult', requestId: visibilityRequest().requestId, ok: true, snapshot: { ...snapshot, disabledProfileIds: ['profile'] }, baseline: 'b2' });
    expect(toggle().checked).toBe(false);
    expect(screen.getByRole('button', { name: 'Example (Disabled)' })).toBeTruthy();
    expect((screen.getByLabelText('Display name') as HTMLInputElement).value).toBe('Example');
    expect(screen.getByText('Key saved')).toBeTruthy();
    expect(posted.some(message => ['deleteProfile', 'resetProfile', 'removeProviderKey', 'saveProfile'].includes(message.type))).toBe(false);
    expect((screen.getByRole('button', { name: 'Use as default for Claude' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('re-enables without deleting credentials or editing the definition and restores default choices', () => {
    const snapshot = fixture(false, true); mount(snapshot);
    expect(toggle().checked).toBe(false);
    expect((screen.getByLabelText('Display name') as HTMLInputElement).disabled).toBe(false);
    fireEvent.click(toggle());
    expect(visibilityRequest()).toMatchObject({ enabled: true });
    reply({ type: 'settingsResult', requestId: visibilityRequest().requestId, ok: true, snapshot: { ...snapshot, disabledProfileIds: [] }, baseline: 'b2' });
    expect(toggle().checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Review primary and fallback settings' }));
    expect(within(screen.getByLabelText('Claude primary provider')).getByRole('option', { name: 'Example' })).toBeTruthy();
    expect(posted.some(message => message.type === 'removeProviderKey' || message.type === 'saveProfile')).toBe(false);
  });

  it.each(['validation', 'storage', 'conflict'] as const)('keeps confirmed visibility after %s failure and offers defaults repair', code => {
    mount(fixture(false));
    fireEvent.click(toggle());
    reply({ type: 'settingsResult', requestId: visibilityRequest().requestId, ok: false, code, error: "Remove profile from claude primary/fallback settings in user scope before disabling it." });
    expect(toggle().checked).toBe(true);
    expect(screen.getAllByRole('alert')[0]!.textContent).toContain('user scope');
    expect(screen.queryByText('Saved.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Review primary and fallback settings' }));
    expect(screen.getByRole('heading', { name: 'Session defaults', exact: true })).toBeTruthy();
  });

  it('prevents visibility changes with unsaved drafts and omits the control for new profiles', () => {
    mount(fixture(false));
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Draft' } });
    expect(toggle().disabled).toBe(true);
    fireEvent.click(toggle());
    expect(visibilityRequest()).toBeUndefined();
    cleanup(); posted.length = 0; mount(fixture(false));
    fireEvent.click(screen.getByRole('button', { name: '+ Add provider' }));
    fireEvent.click(screen.getByRole('button', { name: 'Custom', exact: true }));
    expect(screen.queryByLabelText('Enabled on this machine')).toBeNull();
  });
});

describe('Settings Copilot slot models', () => {
  const COPILOT = 'github-copilot';
  const copilotSnapshot = (): SettingsSnapshot => {
    const snapshot = fixture(true);
    snapshot.profiles[0] = { ...snapshot.profiles[0]!, id: COPILOT, transport: 'copilot-proxy', fields: { ...snapshot.profiles[0]!.fields, slotModels: { opus: 'claude-opus-4' } } };
    return snapshot;
  };
  const withCatalog = (): SettingsSnapshot => {
    const snapshot = copilotSnapshot();
    const fields = snapshot.profiles[0]!.fields;
    snapshot.profiles[0] = { ...snapshot.profiles[0]!, fields: { ...fields, catalog: [
      { id: 'm', canonical: 'm' },
      { id: 'claude-opus-4', canonical: 'claude-opus-4', displayName: 'Opus 4' },
      { id: 'gpt-mini', canonical: 'gpt-mini' },
      { id: 'claude-haiku-4', canonical: 'claude-haiku-4' },
      { id: 'blocked-model', canonical: 'blocked-model', unavailable: { code: 'policy', message: 'Blocked' } },
    ] } };
    return snapshot;
  };
  const optionLabels = (select: HTMLElement): string[] => within(select).getAllByRole('option').map(option => option.textContent ?? '');
  it('shows slot selects and hides endpoint and credential controls for the Copilot profile', () => {
    mount(withCatalog());
    const opus = screen.getByLabelText('Opus default model') as HTMLSelectElement;
    expect(opus.value).toBe('claude-opus-4');
    for (const label of ['Sonnet default model', 'Haiku default model', 'Background (small fast) model']) expect(screen.getByLabelText(label)).toBeTruthy();
    expect(screen.getByText(/Choose Default to use the first enabled Copilot model of that family/)).toBeTruthy();
    expect(screen.getByText(/saved model becomes unavailable, the first enabled model of that family is used/)).toBeTruthy();
    expect(screen.queryByLabelText('Endpoint')).toBeNull();
    expect(screen.queryByLabelText('API key')).toBeNull();
    expect(screen.queryByLabelText(/Credential environment variable/)).toBeNull();
  });
  it('lists only enabled models with the family first, plus default and other', () => {
    mount(withCatalog());
    const labels = optionLabels(screen.getByLabelText('Haiku default model'));
    expect(labels[0]).toBe('Default (first enabled model of this family)');
    expect(labels[1]!.toLowerCase()).toContain('haiku');
    expect(labels).toContain('Opus 4 (claude-opus-4)');
    expect(labels).toContain('gpt-mini');
    expect(labels).not.toContain('blocked-model');
    expect(labels[labels.length - 1]).toBe('Other...');
  });
  it('saves a model chosen from a slot select through saveProfile', () => {
    mount(withCatalog());
    fireEvent.click(screen.getByRole('button', { name: 'Override here' }));
    fireEvent.change(screen.getByLabelText('Haiku default model'), { target: { value: 'gpt-mini' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    const save = posted.find(message => message.type === 'saveProfile');
    expect(save).toMatchObject({ profileId: COPILOT, fields: { slotModels: { opus: 'claude-opus-4', haiku: 'gpt-mini' } } });
  });
  it('choosing Default clears the slot override', () => {
    mount(withCatalog());
    fireEvent.click(screen.getByRole('button', { name: 'Override here' }));
    const opus = screen.getByLabelText('Opus default model') as HTMLSelectElement;
    const defaultValue = within(opus).getByRole('option', { name: 'Default (first enabled model of this family)' }).getAttribute('value')!;
    fireEvent.change(opus, { target: { value: defaultValue } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    const save = posted.find(message => message.type === 'saveProfile');
    expect((save as { fields: { slotModels?: Record<string, string> } }).fields.slotModels ?? {}).not.toHaveProperty('opus');
  });
  it('shows a saved value outside the catalog as Other with its text, and saves a custom ID', () => {
    const snapshot = withCatalog();
    snapshot.profiles[0]!.fields.slotModels = { opus: 'custom-opus' };
    mount(snapshot);
    const opus = screen.getByLabelText('Opus default model') as HTMLSelectElement;
    expect(opus.options[opus.selectedIndex]!.textContent).toBe('Other...');
    const custom = screen.getByLabelText('Opus default model custom model ID') as HTMLInputElement;
    expect(custom.value).toBe('custom-opus');
    fireEvent.click(screen.getByRole('button', { name: 'Override here' }));
    fireEvent.change(custom, { target: { value: 'custom-opus-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    const save = posted.find(message => message.type === 'saveProfile');
    expect(save).toMatchObject({ fields: { slotModels: { opus: 'custom-opus-2' } } });
  });
  it('reveals the custom ID input when Other is chosen', () => {
    mount(withCatalog());
    expect(screen.queryByLabelText('Sonnet default model custom model ID')).toBeNull();
    const sonnet = screen.getByLabelText('Sonnet default model') as HTMLSelectElement;
    const otherValue = within(sonnet).getByRole('option', { name: 'Other...' }).getAttribute('value')!;
    fireEvent.change(sonnet, { target: { value: otherValue } });
    expect(screen.getByLabelText('Sonnet default model custom model ID')).toBeTruthy();
  });
  it('hides slot inputs and keeps connection controls for other profiles', () => {
    mount(fixture(true));
    expect(screen.queryByLabelText('Opus default model')).toBeNull();
    expect(screen.getByLabelText('Endpoint')).toBeTruthy();
    expect(screen.getByLabelText('API key')).toBeTruthy();
  });
});
