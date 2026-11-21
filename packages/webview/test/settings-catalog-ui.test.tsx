import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SettingsSnapshot, SettingsViewMessage, SettingsScopedValue } from '@vsagent/session-view';
import { OPENROUTER_PRESET } from '@vsagent/protocol';
import { Settings } from '../src/settings/Settings.js';
import { useSettingsModels } from '../src/settings/useSettingsModels.js';

const posted: SettingsViewMessage[] = [];
(globalThis as typeof globalThis & { acquireVsCodeApi: () => { postMessage(message: SettingsViewMessage): void } }).acquireVsCodeApi = () => ({ postMessage: message => posted.push(message) });
const scoped = <T,>(value: T): SettingsScopedValue<T> => ({ value, inheritedValue: value, supported: true });
function fixture(): SettingsSnapshot {
  return { scope: { kind: 'user' }, availableScopes: [{ kind: 'user' }, { kind: 'workspace' }], primaryProfiles: {}, environment: [], disabledProfileIds: ['two'],
    defaults: {
      claude: { primaryProfile: scoped(''), defaultModel: scoped('saved-claude'), fallbackProfiles: scoped([]) },
      codex: { primaryProfile: scoped(''), defaultModel: scoped('saved-codex'), fallbackProfiles: scoped([]) },
      permissionMode: { ...scoped('default' as const), effectiveValue: 'default' },
    },
    profiles: ['one', 'two'].map(id => ({ id, preset: false, source: 'local', environment: [], credential: { source: 'missing', description: 'No key' }, fields: {
      displayName: id, baseUrl: `https://${id}.example`, harnesses: ['claude', 'codex'], noAuth: true,
      primaryModel: 'saved', subagentModel: 'saved', catalog: [{ id: 'saved', canonical: 'custom-equivalence' }],
    } })),
  };
}
const live = [{ id: 'fresh', canonical: 'provider/fresh-version', displayName: 'Fresh model' }, { id: 'unused', canonical: 'provider/unused' }];
function reply(data: unknown) { act(() => { window.dispatchEvent(new MessageEvent('message', { data })); }); }
function requests() { return posted.filter((message): message is Extract<SettingsViewMessage, { type: 'loadModels' }> => message.type === 'loadModels'); }
function models(requestId: string, catalog = live, source = 'live', error?: string) { reply({ type: 'settingsModels', requestId, catalog, source, ...(error ? { error } : {}) }); }
async function mount(providers = false) {
  render(<Settings />);
  reply({ type: 'settingsSnapshot', requestId: 'initial', snapshot: fixture(), baseline: 'b1' });
  await screen.findByLabelText('Claude default model');
  if (providers) fireEvent.click(screen.getByRole('button', { name: 'Providers', exact: true }));
}
afterEach(() => { cleanup(); posted.length = 0; });

describe('Settings catalog integration', () => {
  it('loads independent CLI catalogs without blocking the form or reloading on render', async () => {
    await mount();
    expect(requests().map(request => request.provider)).toEqual(['claude', 'codex']);
    expect(requests().every(request => !('profileId' in request))).toBe(true);
    const claude = requests()[0]!; const codex = requests()[1]!;
    models(codex.requestId, [{ id: 'codex-live', canonical: 'codex:live' }]);
    models(claude.requestId, [{ id: 'claude-live', canonical: 'claude:live' }]);
    expect(within(screen.getByLabelText('Claude default model')).queryByText('codex-live')).toBeNull();
    expect(within(screen.getByLabelText('Codex default model')).queryByText('claude-live')).toBeNull();
    expect((screen.getByLabelText('Claude default model') as HTMLSelectElement).value).toBe('saved-claude');
    expect((screen.getByRole('button', { name: 'Providers', exact: true }) as HTMLButtonElement).disabled).toBe(false);
    expect(requests()).toHaveLength(2);
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(within(screen.getByLabelText('Claude primary provider')).queryByRole('option', { name: 'two' })).toBeNull();
  });

  it('saves just a chosen CLI default string after an independent refresh', async () => {
    await mount(); models(requests()[0]!.requestId);
    fireEvent.change(screen.getByLabelText('Claude default model'), { target: { value: 'fresh' } });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh claude default model catalog' }));
    const refresh = requests().at(-1)!;
    expect(refresh).toMatchObject({ provider: 'claude', refresh: true });
    models(refresh.requestId, [], 'fallback', 'timeout');
    expect((screen.getByLabelText('Claude default model') as HTMLSelectElement).value).toBe('fresh');
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    const save = posted.find(message => message.type === 'saveDefault');
    expect(save).toMatchObject({ key: 'claude.defaultModel', value: 'fresh', baseline: 'b1' });
    expect(save).not.toHaveProperty('catalog');
  });

  it('shares a saved-profile catalog, keeps refresh read-only, and persists only chosen metadata', async () => {
    await mount(true);
    const request = requests().at(-1)!;
    expect(request).toMatchObject({ profileId: 'one' });
    expect(request).not.toHaveProperty('provider');
    models(request.requestId);
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect((screen.getByLabelText('Canonical mapping 1') as HTMLInputElement).value).toBe('custom-equivalence');
    fireEvent.change(screen.getByLabelText('Canonical mapping 1'), { target: { value: 'edited-equivalence' } });
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Draft display name' } });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh subagent model catalog' }));
    models(requests().at(-1)!.requestId, [...live, { id: 'saved', canonical: 'remote-overwrite' }], 'stale', 'timeout');
    expect((screen.getByLabelText('Display name') as HTMLInputElement).value).toBe('Draft display name');
    expect((screen.getByLabelText('Canonical mapping 1') as HTMLInputElement).value).toBe('edited-equivalence');
    fireEvent.change(screen.getByLabelText('Primary model'), { target: { value: 'fresh' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    const save = posted.find(message => message.type === 'saveProfile');
    expect(save).toMatchObject({ baseline: 'b1', fields: { primaryModel: 'fresh', catalog: [
      { id: 'saved', canonical: 'edited-equivalence' }, live[0],
    ] } });
    expect(JSON.stringify(save)).not.toContain('provider/unused');
  });

  it('saves a chosen provider model without its reported context length or pricing', async () => {
    await mount(true);
    models(requests().at(-1)!.requestId, [{ id: 'priced', canonical: 'provider/priced', displayName: 'Priced model', contextLength: 8192, pricing: { inputPerMillionTokens: 1, outputPerMillionTokens: 2 } }]);
    fireEvent.change(screen.getByLabelText('Primary model'), { target: { value: 'priced' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    const save = posted.find(message => message.type === 'saveProfile');
    expect(save).toMatchObject({ fields: { primaryModel: 'priced' } });
    expect((save as Extract<SettingsViewMessage, { type: 'saveProfile' }>).fields?.catalog).toContainEqual({ id: 'priced', canonical: 'provider/priced', displayName: 'Priced model' });
    expect(JSON.stringify(save)).not.toContain('contextLength');
    expect(JSON.stringify(save)).not.toContain('pricing');
  });

  it('ignores a response for the previous profile and starts the newly shown profile', async () => {
    await mount(true); const first = requests().at(-1)!;
    fireEvent.click(screen.getByRole('button', { name: 'two (Disabled)', exact: true }));
    const second = requests().at(-1)!;
    models(first.requestId);
    expect(within(screen.getByLabelText('Primary model')).queryByRole('option', { name: /Fresh model/ })).toBeNull();
    models(second.requestId, [{ id: 'second-only', canonical: 'second' }]);
    expect(within(screen.getByLabelText('Primary model')).getByRole('option', { name: 'second-only' })).toBeTruthy();
    expect(requests().filter(request => request.profileId)).toHaveLength(2);
  });

  it('restarts reads on a blocked external snapshot while preserving a dirty default', async () => {
    await mount(); const first = requests()[0]!;
    fireEvent.change(screen.getByLabelText('Manual claude default model ID'), { target: { value: 'draft-id' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use claude default model ID' }));
    reply({ type: 'settingsSnapshot', requestId: 'external-change', snapshot: fixture(), baseline: 'b2' });
    expect(requests()).toHaveLength(4);
    models(first.requestId);
    expect(within(screen.getByLabelText('Claude default model')).queryByRole('option', { name: /Fresh model/ })).toBeNull();
    models(requests()[2]!.requestId);
    expect((screen.getByLabelText('Claude default model') as HTMLSelectElement).value).toBe('draft-id');
    expect((screen.getByRole('button', { name: 'Save', exact: true }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('restarts on new baselines and scope changes, ignoring older scope replies', async () => {
    await mount(); const old = requests()[0]!;
    reply({ type: 'settingsSnapshot', requestId: 'external-change', snapshot: fixture(), baseline: 'b2' });
    expect(requests()).toHaveLength(4);
    fireEvent.change(screen.getByLabelText('Scope'), { target: { value: 'workspace' } });
    const load = posted.find(message => message.type === 'loadSettings')!;
    reply({ type: 'settingsSnapshot', requestId: load.requestId, snapshot: { ...fixture(), scope: { kind: 'workspace' } }, baseline: 'b3' });
    expect(requests()).toHaveLength(6);
    expect(requests().at(-1)!.scope).toEqual({ kind: 'workspace' });
    models(old.requestId);
    expect(within(screen.getByLabelText('Claude default model')).queryByRole('option', { name: /Fresh model/ })).toBeNull();
  });

  it('restarts dropped catalog reads after a failed mutation without losing drafts', async () => {
    await mount();
    fireEvent.change(screen.getByLabelText('Manual claude default model ID'), { target: { value: 'retry-draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use claude default model ID' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    const save = posted.find(message => message.type === 'saveDefault')!;
    reply({ type: 'settingsResult', requestId: save.requestId, ok: false, code: 'storage', error: 'Storage failed' });
    expect(requests()).toHaveLength(4);
    models(requests()[2]!.requestId);
    expect((screen.getByLabelText('Claude default model') as HTMLSelectElement).value).toBe('retry-draft');
    expect((screen.getByRole('button', { name: 'Save', exact: true }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('keeps sparse preset overrides sparse while offering and validating shipped models', async () => {
    const snapshot = fixture();
    snapshot.profiles = [{ ...snapshot.profiles[0]!, id: 'openrouter', preset: true, fields: {
      ...OPENROUTER_PRESET, catalog: [{ id: 'custom/model', canonical: 'manual-canonical' }],
    } }];
    render(<Settings />);
    reply({ type: 'settingsSnapshot', requestId: 'initial', snapshot, baseline: 'b1' });
    fireEvent.click(screen.getByRole('button', { name: 'Providers', exact: true }));
    expect((screen.getByLabelText('Primary model') as HTMLSelectElement).value).toBe(OPENROUTER_PRESET.primaryModel);
    expect((screen.getByLabelText('Model ID 1') as HTMLInputElement).value).toBe('custom/model');
    expect(screen.queryByLabelText('Model ID 2')).toBeNull();
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Renamed router' } });
    fireEvent.change(screen.getByLabelText('Primary model'), { target: { value: OPENROUTER_PRESET.subagentModel } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    const save = posted.find(message => message.type === 'saveProfile');
    expect(save).toMatchObject({ fields: { displayName: 'Renamed router', primaryModel: OPENROUTER_PRESET.subagentModel } });
    expect(save && 'fields' in save ? save.fields : {}).not.toHaveProperty('catalog');
  });

  it.each([false, true])('preserves catalog reset unless selecting a new entry (new=%s)', selectNew => {
    const snapshot = fixture();
    const catalog = [{ id: 'custom/model', canonical: 'manual-canonical' }];
    snapshot.profiles = [{ ...snapshot.profiles[0]!, id: 'openrouter', preset: true,
      fields: { ...OPENROUTER_PRESET, catalog }, localFields: { catalog } }];
    render(<Settings />);
    reply({ type: 'settingsSnapshot', requestId: 'initial', snapshot, baseline: 'b1' });
    fireEvent.click(screen.getByRole('button', { name: 'Providers', exact: true }));
    fireEvent.click(screen.getByText('Reset catalog override'));
    if (selectNew) {
      models(requests().at(-1)!.requestId);
      fireEvent.change(screen.getByLabelText('Primary model'), { target: { value: 'fresh' } });
    } else fireEvent.change(screen.getByLabelText('Primary model'), { target: { value: OPENROUTER_PRESET.subagentModel } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    const save = posted.find((message): message is Extract<SettingsViewMessage, { type: 'saveProfile' }> => message.type === 'saveProfile')!;
    expect(save).toBeDefined();
    if (selectNew) {
      expect(save.resetFields ?? []).not.toContain('catalog');
      expect(save.fields.catalog).toEqual([...catalog, live[0]]);
    } else {
      expect(save.resetFields).toContain('catalog');
      expect(save.fields).not.toHaveProperty('catalog');
    }
  });

  it('does not discover an unsaved profile and allows explicit manual models', async () => {
    await mount(true); const count = requests().length;
    fireEvent.click(screen.getByRole('button', { name: '+ Add provider' }));
    fireEvent.click(screen.getByRole('button', { name: 'Custom', exact: true }));
    expect(requests()).toHaveLength(count);
    expect(screen.getByText(/Save this provider before discovering/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Manual primary model ID'), { target: { value: 'manual-new' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use primary model ID' }));
    fireEvent.change(screen.getByLabelText('Subagent model'), { target: { value: 'manual-new' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(posted.find(message => message.type === 'saveProfile')).toMatchObject({ create: true, fields: { primaryModel: 'manual-new', subagentModel: 'manual-new', catalog: [{ id: 'manual-new', canonical: 'manual-new' }] } });
  });

  it.each(['auth', 'timeout', 'unsupported', 'unavailable'])('retains manual and saved IDs for %s discovery failures', async error => {
    await mount(true); models(requests().at(-1)!.requestId, [], 'fallback', error);
    expect((screen.getByLabelText('Primary model') as HTMLSelectElement).value).toBe('saved');
    fireEvent.change(screen.getByLabelText('Manual subagent model ID'), { target: { value: 'manual-on-error' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use subagent model ID' }));
    expect((screen.getByLabelText('Subagent model') as HTMLSelectElement).value).toBe('manual-on-error');
  });
});

function HookHarness({ baseline = 'b1' }: { baseline?: string }) {
  const models = useSettingsModels({ kind: 'user' }, baseline, { provider: 'claude' });
  return <><button onClick={models.onRefresh}>Refresh hook</button><output>{models.catalog.map(entry => entry.id).join(',')}</output></>;
}
describe('useSettingsModels request fencing', () => {
  it('accepts only the newest refresh request for a context', async () => {
    render(<HookHarness />); const first = requests()[0]!;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh hook' }));
    const second = requests()[1]!;
    models(second.requestId, [{ id: 'latest', canonical: 'latest' }]);
    models(first.requestId);
    expect(screen.getByRole('status').textContent).toBe('latest');
    await waitFor(() => expect(requests()).toHaveLength(2));
  });
});
