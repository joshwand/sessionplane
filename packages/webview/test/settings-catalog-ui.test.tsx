import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SettingsSnapshot, SettingsViewMessage, SettingsScopedValue } from '@sessionplane/session-view';
import { OPENROUTER_PRESET } from '@sessionplane/protocol';
import { optionIds, pick, shown, stubElementSizes } from './model-picker-helpers.js';
import { Settings } from '../src/settings/Settings.js';
import { useSettingsModels } from '../src/settings/useSettingsModels.js';

stubElementSizes();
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
    expect(optionIds('Claude default model')).not.toContain('codex-live');
    expect(optionIds('Codex default model')).not.toContain('claude-live');
    expect(shown('Claude default model')).toBe('saved-claude');
    expect((screen.getByRole('button', { name: 'Providers', exact: true }) as HTMLButtonElement).disabled).toBe(false);
    expect(requests()).toHaveLength(2);
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(within(screen.getByLabelText('Claude primary provider')).queryByRole('option', { name: 'two' })).toBeNull();
  });

  it('saves just a chosen CLI default string after an independent refresh', async () => {
    await mount(); models(requests()[0]!.requestId);
    pick('Claude default model', 'fresh');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh claude default model catalog' }));
    const refresh = requests().at(-1)!;
    expect(refresh).toMatchObject({ provider: 'claude', refresh: true });
    models(refresh.requestId, [], 'fallback', 'timeout');
    expect(shown('Claude default model')).toBe('fresh');
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    const save = posted.find(message => message.type === 'saveDefault');
    expect(save).toMatchObject({ key: 'claude.defaultModel', value: 'fresh', baseline: 'b1' });
    expect(save).not.toHaveProperty('catalog');
  });

  it('shares one profile shortlist between the primary and subagent pickers', async () => {
    await mount(true);
    const request = requests().at(-1)!;
    reply({ type: 'settingsModels', requestId: request.requestId, catalog: live, source: 'live', shortlist: { starred: [], recent: [] } });
    const starCount = (): number => document.querySelectorAll('.model-combobox-star.starred').length;
    fireEvent.click(screen.getByRole('button', { name: 'Primary model' }));
    expect(starCount()).toBe(0);
    const star = [...document.querySelectorAll<HTMLElement>('.model-combobox-star')].find(el => el.closest('[role=option]')?.textContent?.includes('Fresh model'))!;
    fireEvent.click(star);
    const toggle = posted.find((m): m is Extract<SettingsViewMessage, { type: 'toggleModelStar' }> => m.type === 'toggleModelStar')!;
    expect(toggle).toMatchObject({ scope: { kind: 'user' }, profileId: 'one', modelId: 'fresh', starred: true });
    expect(toggle).not.toHaveProperty('provider');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    reply({ type: 'settingsModelShortlist', profileId: 'one', shortlist: { starred: ['unused'], recent: [] } });
    for (const label of ['Primary model', 'Subagent model']) {
      if (screen.queryByRole('combobox', { name: 'Search models' }) === null) fireEvent.click(screen.getByRole('button', { name: label }));
      expect(starCount()).toBe(1);
      fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search models' }), { key: 'Escape' });
      const ids = optionIds(label);
      expect(ids.indexOf('unused')).toBeGreaterThanOrEqual(0);
      expect(ids.indexOf('unused')).toBeLessThan(ids.indexOf('fresh'));
    }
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
    pick('Primary model', 'fresh');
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
    pick('Primary model', 'priced');
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    const save = posted.find(message => message.type === 'saveProfile');
    expect(save).toMatchObject({ fields: { primaryModel: 'priced' } });
    expect((save as Extract<SettingsViewMessage, { type: 'saveProfile' }>).fields?.catalog).toContainEqual({ id: 'priced', canonical: 'provider/priced', displayName: 'Priced model' });
    expect(JSON.stringify(save)).not.toContain('contextLength');
    expect(JSON.stringify(save)).not.toContain('pricing');
  });

  it('shows live metadata for a saved model while keeping its saved mapping', async () => {
    await mount(true);
    models(requests().at(-1)!.requestId, [{ id: 'saved', canonical: 'provider/live-canonical', displayName: 'Live name', contextLength: 128_000, pricing: { inputPerMillionTokens: 0.5, outputPerMillionTokens: 2 } }, { id: 'other', canonical: 'provider/other' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Primary model' }));
    const saved = screen.getAllByRole('option').find(option => option.textContent?.includes('128K tokens'));
    expect(saved?.textContent).toContain('$0.5 / $2 per M tokens');
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search models' }), { key: 'Escape' });
    pick('Subagent model', 'other');
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    const save = posted.find(message => message.type === 'saveProfile') as Extract<SettingsViewMessage, { type: 'saveProfile' }>;
    expect(save.fields?.catalog).toEqual([{ id: 'saved', canonical: 'custom-equivalence' }, { id: 'other', canonical: 'provider/other' }]);
    expect(JSON.stringify(save)).not.toContain('contextLength');
  });

  it('ignores a response for the previous profile and starts the newly shown profile', async () => {
    await mount(true); const first = requests().at(-1)!;
    fireEvent.click(screen.getByRole('button', { name: 'two (Disabled)', exact: true }));
    const second = requests().at(-1)!;
    models(first.requestId);
    expect(optionIds('Primary model')).not.toContain('fresh');
    models(second.requestId, [{ id: 'second-only', canonical: 'second' }]);
    expect(optionIds('Primary model')).toContain('second-only');
    expect(requests().filter(request => request.profileId)).toHaveLength(2);
  });

  it('restarts reads on a blocked external snapshot while preserving a dirty default', async () => {
    await mount(); const first = requests()[0]!;
    fireEvent.change(screen.getByLabelText('Manual claude default model ID'), { target: { value: 'draft-id' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use claude default model ID' }));
    reply({ type: 'settingsSnapshot', requestId: 'external-change', snapshot: fixture(), baseline: 'b2' });
    expect(requests()).toHaveLength(4);
    models(first.requestId);
    expect(shown('Claude default model')).toBe('draft-id');
    models(requests()[2]!.requestId);
    expect(shown('Claude default model')).toBe('draft-id');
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
    expect(optionIds('Claude default model')).not.toContain('fresh');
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
    expect(shown('Claude default model')).toBe('retry-draft');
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
    expect(shown('Primary model')).toBe(OPENROUTER_PRESET.catalog.find(entry => entry.id === OPENROUTER_PRESET.primaryModel)?.displayName);
    expect((screen.getByLabelText('Model ID 1') as HTMLInputElement).value).toBe('custom/model');
    expect(screen.queryByLabelText('Model ID 2')).toBeNull();
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Renamed router' } });
    pick('Primary model', OPENROUTER_PRESET.subagentModel);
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
      pick('Primary model', 'fresh');
    } else pick('Primary model', OPENROUTER_PRESET.subagentModel);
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
    pick('Subagent model', 'manual-new');
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(posted.find(message => message.type === 'saveProfile')).toMatchObject({ create: true, fields: { primaryModel: 'manual-new', subagentModel: 'manual-new', catalog: [{ id: 'manual-new', canonical: 'manual-new' }] } });
  });

  it.each(['auth', 'timeout', 'unsupported', 'unavailable'])('retains manual and saved IDs for %s discovery failures', async error => {
    await mount(true); models(requests().at(-1)!.requestId, [], 'fallback', error);
    expect(shown('Primary model')).toBe('saved');
    fireEvent.change(screen.getByLabelText('Manual subagent model ID'), { target: { value: 'manual-on-error' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use subagent model ID' }));
    expect(shown('Subagent model')).toBe('manual-on-error');
  });
});

function HookHarness({ baseline = 'b1' }: { baseline?: string }) {
  const models = useSettingsModels({ kind: 'user' }, baseline, { provider: 'claude' });
  return <><button onClick={models.onRefresh}>Refresh hook</button><output>{models.catalog.map(entry => entry.id).join(',')}</output></>;
}
describe('useSettingsModels request fencing', () => {
  it('does not merge a reply for a superseded baseline into the catalog', () => {
    const { rerender } = render(<HookHarness baseline="b1" />); const stale = requests()[0]!;
    rerender(<HookHarness baseline="b2" />);
    expect(requests()).toHaveLength(2);
    models(stale.requestId, live);
    expect(screen.getByRole('status').textContent).toBe('');
    models(requests()[1]!.requestId, [{ id: 'current', canonical: 'current' }]);
    expect(screen.getByRole('status').textContent).toBe('current');
  });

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
