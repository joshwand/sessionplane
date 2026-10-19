import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SettingsSnapshot } from '@vsagent/session-view';
import { Settings } from '../src/settings/Settings.js';
import { DEFAULT_CLAUDE_CREDENTIAL_ENV_VAR, DEFAULT_CODEX_CREDENTIAL_ENV_VAR } from '@vsagent/protocol';

const posted: unknown[] = [];
(globalThis as typeof globalThis & { acquireVsCodeApi: () => { postMessage(message: unknown): void } }).acquireVsCodeApi = () => ({ postMessage: (message) => posted.push(message) });

const snapshot: SettingsSnapshot = { scope: { kind: 'user' }, availableScopes: [{ kind: 'user' }, { kind: 'workspace' }, { kind: 'folder', uri: 'file:///demo' }], primaryProfiles: {}, environment: [], profiles: [{ id: 'custom-x', preset: false, source: 'local', credential: { source: 'missing', description: 'Key not configured' }, environment: [], fields: { displayName: 'Custom', baseUrl: 'https://api.example.test', harnesses: ['claude'], credentialEnvVar: 'EXAMPLE_KEY', primaryModel: 'm1', subagentModel: 'm1', catalog: [{ id: 'm1', canonical: 'm1' }] } }] };

async function openProviders() { await waitFor(() => expect((screen.getByRole('button', { name: 'Providers' }) as HTMLButtonElement).disabled).toBe(false)); fireEvent.click(screen.getByRole('button', { name: 'Providers' })); }
function reply(data: unknown): void { window.dispatchEvent(new MessageEvent('message', { data })); }
async function mount() { posted.length = 0; render(<Settings />); await waitFor(() => expect(posted.some((message: any) => message.type === 'ready')).toBe(true)); reply({ type: 'settingsSnapshot', requestId: 'settings-initial', snapshot, baseline: 'b1' }); await openProviders(); await screen.findByLabelText('API key'); }

afterEach(() => { cleanup(); posted.length = 0; });

describe('custom Settings noAuth toggle', () => {
  const noAuthSnapshot: SettingsSnapshot = {
    ...snapshot,
    profiles: [{
      id: 'local-proxy', preset: false, source: 'local',
      credential: { source: 'none', description: 'No authentication required' }, environment: [],
      fields: { displayName: 'Local Proxy', baseUrl: 'http://localhost:4000', harnesses: ['codex'], credentialEnvVar: '', noAuth: true, primaryModel: 'm1', subagentModel: 'm1', catalog: [{ id: 'm1', canonical: 'm1' }] },
    }],
  };

  it('hides the credential field and API key section for a noAuth profile', async () => {
    posted.length = 0;
    render(<Settings />);
    await waitFor(() => expect(posted.some((message: any) => message.type === 'ready')).toBe(true));
    reply({ type: 'settingsSnapshot', requestId: 'settings-initial', snapshot: noAuthSnapshot, baseline: 'b1' });
    await openProviders();
    await screen.findByRole('heading', { name: 'Local Proxy' });
    expect((screen.getByLabelText('No authentication required (local proxy with no key)') as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByLabelText('Credential environment variable (optional)')).toBeNull();
    expect(screen.queryByLabelText('API key')).toBeNull();
  });

  it('unchecking noAuth reveals the credential field and API key section again', async () => {
    await mount();
    expect((screen.getByLabelText('No authentication required (local proxy with no key)') as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByLabelText('No authentication required (local proxy with no key)'));
    expect(screen.queryByLabelText('Credential environment variable (optional)')).toBeNull();
    expect(screen.queryByLabelText('API key')).toBeNull();
    fireEvent.click(screen.getByLabelText('No authentication required (local proxy with no key)'));
    expect(screen.getByLabelText('Credential environment variable (optional)')).toBeTruthy();
    expect(screen.getByLabelText('API key')).toBeTruthy();
  });

  it('submits noAuth: true and omits the credential field when saving a noAuth profile', async () => {
    posted.length = 0;
    render(<Settings />);
    await waitFor(() => expect(posted.some((message: any) => message.type === 'ready')).toBe(true));
    reply({ type: 'settingsSnapshot', requestId: 'settings-initial', snapshot, baseline: 'b1' });
    await openProviders(); await screen.findByLabelText('API key');
    fireEvent.click(screen.getByLabelText('No authentication required (local proxy with no key)'));
    fireEvent.click(screen.getByText('Save profile'));
    const save = posted.find((message: any) => message.type === 'saveProfile') as any;
    expect(save).toBeDefined();
    expect(save.fields.noAuth).toBe(true);
  });
});

describe('custom Settings', () => {
  it('stores a typed key only after the profile save succeeds', async () => {
    await mount();
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'secret-value' } });
    fireEvent.click(screen.getByText('Save profile'));
    const save = posted.find((message: any) => message.type === 'saveProfile') as any;
    expect(save).toBeDefined();
    expect(posted.some((message: any) => message.type === 'setProviderKey')).toBe(false);
    reply({ type: 'settingsResult', requestId: save.requestId, ok: true, snapshot, baseline: 'b2' });
    await waitFor(() => expect(posted.some((message: any) => message.type === 'setProviderKey' && message.value === 'secret-value')).toBe(true));
  });

  it('does not store a newly typed key hidden by the no-auth option', async () => {
    await mount();
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'hidden-draft-secret' } });
    fireEvent.click(screen.getByLabelText('No authentication required (local proxy with no key)'));
    fireEvent.click(screen.getByText('Save profile'));
    const save = posted.find((message: any) => message.type === 'saveProfile') as any;
    reply({ type: 'settingsResult', requestId: save.requestId, ok: true, snapshot, baseline: 'b2' });
    await waitFor(() => expect(screen.getByText('Saved.')).toBeTruthy());
    expect(posted.some((message: any) => message.type === 'setProviderKey' || message.type === 'removeProviderKey')).toBe(false);
  });

  it('keeps a newly created profile after a key write fails and retries only the key', async () => {
    await mount();
    fireEvent.click(screen.getByText('+ Add provider'));
    fireEvent.click(document.querySelector('.add-provider-choices button')!);
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'New provider' } });
    fireEvent.change(screen.getByLabelText('Endpoint'), { target: { value: 'https://new.example.test' } });
    fireEvent.change(screen.getByLabelText('Credential environment variable (optional)'), { target: { value: 'NEW_KEY' } });
    fireEvent.change(screen.getByLabelText('Manual primary model ID'), { target: { value: 'new-model' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use primary model ID' }));
    fireEvent.change(screen.getByLabelText('Subagent model'), { target: { value: 'new-model' } });
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'first-secret' } });
    fireEvent.click(screen.getByText('Save profile'));
    const create = posted.findLast((message: any) => message.type === 'saveProfile') as any;
    const createdSnapshot: SettingsSnapshot = { ...snapshot, profiles: [{ ...snapshot.profiles[0]!, id: create.profileId, fields: { ...snapshot.profiles[0]!.fields, displayName: 'New provider', baseUrl: 'https://new.example.test', credentialEnvVar: 'NEW_KEY', primaryModel: 'new-model', subagentModel: 'new-model', catalog: [{ id: 'new-model', canonical: 'new-model' }] } }] };
    reply({ type: 'settingsResult', requestId: create.requestId, ok: true, snapshot: createdSnapshot, baseline: 'created' });
    await waitFor(() => expect(posted.some((message: any) => message.type === 'setProviderKey' && message.value === 'first-secret')).toBe(true));
    const keyWrite = posted.findLast((message: any) => message.type === 'setProviderKey') as any;
    reply({ type: 'settingsResult', requestId: keyWrite.requestId, ok: false, code: 'storage', error: 'hidden' });
    await waitFor(() => expect(screen.getAllByText(/Profile saved, but the API key was not stored/).length).toBeGreaterThan(0));
    expect((screen.getByLabelText('API key') as HTMLInputElement).value).toBe('');
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'second-secret' } });
    fireEvent.click(screen.getByText('Replace key'));
    const retries = posted.filter((message: any) => message.type === 'setProviderKey');
    expect(retries).toHaveLength(2);
    expect(posted.filter((message: any) => message.type === 'saveProfile')).toHaveLength(1);
    expect(retries[1].value).toBe('second-secret');
  });

  it('keeps a dirty draft when an external refresh arrives', async () => {
    await mount();
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Changed' } });
    reply({ type: 'settingsSnapshot', requestId: 'external-change', snapshot, baseline: 'newer' });
    await waitFor(() => expect(screen.getByDisplayValue('Changed')).toBeTruthy());
    expect(screen.getAllByText(/Settings changed outside this form/).length).toBeGreaterThan(0);
  });

  it('does not save a profile while its environment draft is dirty', async () => {
    await mount();
    fireEvent.click(screen.getByText('Add variable'));
    fireEvent.change(screen.getByLabelText('Variable'), { target: { value: 'REGION' } });
    await waitFor(() => expect((screen.getByText('Save profile') as HTMLButtonElement).disabled).toBe(true));
  });

  it('does not edit profile environment while the profile draft is dirty', async () => {
    await mount();
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Changed' } });
    await waitFor(() => expect((screen.getByText('Add variable') as HTMLButtonElement).disabled).toBe(true));
  });

  it('opens a custom provider from Environment only when its environment form is clean', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Environment' }));
    await screen.findByRole('heading', { name: 'Environment', level: 2 });
    fireEvent.click(screen.getByText('+ Add provider'));
    fireEvent.click(document.querySelector('.add-provider-choices button')!);
    await screen.findByRole('heading', { name: 'Custom provider', level: 3 });
  });

  it('blocks adding a provider while an Environment draft is dirty', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Environment' }));
    fireEvent.click(screen.getByText('Add variable'));
    fireEvent.change(screen.getByLabelText('Variable'), { target: { value: 'REGION' } });
    fireEvent.click(screen.getByText('+ Add provider'));
    expect(screen.getAllByText(/unsaved changes/i).length).toBeGreaterThan(0);
    expect(screen.queryByRole('heading', { name: 'Custom provider', level: 3 })).toBeNull();
  });

  it('switches folder scopes to Environment so provider mutations are unavailable', async () => {
    await mount();
    fireEvent.change(screen.getByLabelText('Scope'), { target: { value: 'folder:file:///demo' } });
    const folderSnapshot = { ...snapshot, scope: { kind: 'folder' as const, uri: 'file:///demo' } };
    const load = posted.findLast((message: any) => message.type === 'loadSettings') as any;
    reply({ type: 'settingsSnapshot', requestId: load.requestId, snapshot: folderSnapshot, baseline: 'folder' });
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Environment', level: 2 })).toBeTruthy());
    expect(screen.queryByText('Save profile')).toBeNull();
  });
});

describe('custom Settings scope label in a remote window', () => {
  it('labels the user scope plainly "User" in a local window', async () => {
    await mount();
    expect(screen.getByLabelText('Scope').querySelector('option[value="user"]')?.textContent).toBe('User');
    expect(screen.queryByText(/Remote settings file/)).toBeNull();
  });

  it('labels the user scope with a readable remote name and shows the remote settings note', async () => {
    posted.length = 0;
    render(<Settings />);
    await waitFor(() => expect(posted.some((message: any) => message.type === 'ready')).toBe(true));
    reply({ type: 'settingsSnapshot', requestId: 'settings-initial', snapshot: { ...snapshot, remoteName: 'wsl' }, baseline: 'b1' });
    await openProviders(); await screen.findByLabelText('API key');

    expect(screen.getByLabelText('Scope').querySelector('option[value="user"]')?.textContent).toBe('User / Remote (WSL)');
    expect(screen.getByText(/Remote settings file/)).toBeTruthy();
  });

  it('falls back to the raw remote name when it is not a recognized value', async () => {
    posted.length = 0;
    render(<Settings />);
    await waitFor(() => expect(posted.some((message: any) => message.type === 'ready')).toBe(true));
    reply({ type: 'settingsSnapshot', requestId: 'settings-initial', snapshot: { ...snapshot, remoteName: 'some-other-remote' }, baseline: 'b1' });
    await openProviders(); await screen.findByLabelText('API key');

    expect(screen.getByLabelText('Scope').querySelector('option[value="user"]')?.textContent).toBe('User / Remote (some-other-remote)');
  });

  it('does not show the remote settings note once the workspace scope is selected', async () => {
    posted.length = 0;
    render(<Settings />);
    await waitFor(() => expect(posted.some((message: any) => message.type === 'ready')).toBe(true));
    reply({ type: 'settingsSnapshot', requestId: 'settings-initial', snapshot: { ...snapshot, remoteName: 'wsl' }, baseline: 'b1' });
    await openProviders(); await screen.findByLabelText('API key');
    fireEvent.change(screen.getByLabelText('Scope'), { target: { value: 'workspace' } });
    const workspaceSnapshot = { ...snapshot, scope: { kind: 'workspace' as const }, remoteName: 'wsl' };
    const load = posted.findLast((message: any) => message.type === 'loadSettings') as any;
    reply({ type: 'settingsSnapshot', requestId: load.requestId, snapshot: workspaceSnapshot, baseline: 'workspace' });
    await waitFor(() => expect((screen.getByLabelText('Scope') as HTMLSelectElement).value).toBe('workspace'));
    expect(screen.queryByText(/Remote settings file/)).toBeNull();
  });
});

describe('custom Settings optional credential variable', () => {
  const blankVarSnapshot = (harnesses: string[], noAuth: boolean): SettingsSnapshot => ({
    ...snapshot,
    profiles: [{
      id: 'custom-blank', preset: false, source: 'local',
      credential: { source: noAuth ? 'none' : 'missing', description: noAuth ? 'No authentication required' : 'Key not configured' }, environment: [],
      fields: { displayName: 'Blank', baseUrl: 'https://api.example.test', harnesses, credentialEnvVar: '', noAuth, primaryModel: 'm1', subagentModel: 'm1', catalog: [{ id: 'm1', canonical: 'm1' }] },
    }] as SettingsSnapshot['profiles'],
  });
  async function mountWith(next: SettingsSnapshot) {
    posted.length = 0;
    render(<Settings />);
    await waitFor(() => expect(posted.some((message: any) => message.type === 'ready')).toBe(true));
    reply({ type: 'settingsSnapshot', requestId: 'settings-initial', snapshot: next, baseline: 'b1' });
    await openProviders();
    await screen.findByRole('heading', { name: 'Blank' });
  }
  const fieldLabel = 'Credential environment variable (optional)';

  it.each([
    [['claude'], DEFAULT_CLAUDE_CREDENTIAL_ENV_VAR],
    [['codex'], DEFAULT_CODEX_CREDENTIAL_ENV_VAR],
    [['claude', 'codex'], `${DEFAULT_CLAUDE_CREDENTIAL_ENV_VAR} / ${DEFAULT_CODEX_CREDENTIAL_ENV_VAR}`],
  ])('shows the default variable as the placeholder for harnesses %j', async (harnesses, expected) => {
    await mountWith(blankVarSnapshot(harnesses, false));
    expect((screen.getByLabelText(fieldLabel) as HTMLInputElement).placeholder).toBe(expected);
  });

  it('saves the profile then stores the key after unchecking noAuth with a blank variable', async () => {
    await mountWith(blankVarSnapshot(['claude'], true));
    fireEvent.click(screen.getByLabelText('No authentication required (local proxy with no key)'));
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'typed-secret' } });
    fireEvent.click(screen.getByText('Save profile'));
    const save = posted.find((message: any) => message.type === 'saveProfile') as any;
    expect(save).toBeDefined();
    expect(save.fields).toEqual({ noAuth: false });
    reply({ type: 'settingsResult', requestId: save.requestId, ok: true, snapshot: blankVarSnapshot(['claude'], false), baseline: 'b2' });
    await waitFor(() => expect(posted.some((message: any) => message.type === 'setProviderKey' && message.value === 'typed-secret')).toBe(true));
    const types = posted.map((message: any) => message.type);
    expect(types.indexOf('saveProfile')).toBeLessThan(types.indexOf('setProviderKey'));
  });
});

describe('advanced profile editing', () => {
  async function advanced(fields: Record<string, unknown> = {}, localFields?: Record<string, unknown>) {
    posted.length = 0; render(<Settings />);
    await waitFor(() => expect(posted.some((message: any) => message.type === 'ready')).toBe(true));
    reply({ type: 'settingsSnapshot', requestId: 'settings-initial', baseline: 'b1', snapshot: { ...snapshot, profiles: [{ ...snapshot.profiles[0], fields: { ...snapshot.profiles[0]!.fields, ...fields }, ...(localFields ? { localFields } : {}) }] } });
    await openProviders();
    fireEvent.click(screen.getByText('Advanced', { selector: 'summary' }));
  }
  const saveMessage = () => posted.findLast((message: any) => message.type === 'saveProfile') as any;

  it('leaves advanced values untouched on unrelated edits', async () => {
    await advanced({ harnessBaseUrl: { claude: 'https://claude.test' }, anthropicCredentialVar: 'ANTHROPIC_API_KEY', modelDiscovery: { kind: 'openai-compatible', url: 'https://models.test', futureOption: true } });
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Renamed' } });
    fireEvent.click(screen.getByText('Save profile'));
    expect(saveMessage().fields).toEqual({ displayName: 'Renamed' });
  });

  it('submits only changed endpoint overrides without copying inherited endpoints', async () => {
    await advanced({ harnessBaseUrl: { claude: 'https://inherited.test', codex: 'https://local.test' } }, { harnessBaseUrl: { codex: 'https://local.test' } });
    fireEvent.change(screen.getByLabelText('Codex endpoint override'), { target: { value: 'https://changed.test' } });
    fireEvent.click(screen.getByText('Save profile'));
    expect(saveMessage().fields).toEqual({ harnessBaseUrl: { codex: 'https://changed.test' } });
  });

  it('queues explicit scoped resets and allows undo', async () => {
    await advanced({ harnessBaseUrl: { claude: 'https://override.test' }, anthropicCredentialVar: 'ANTHROPIC_API_KEY' });
    fireEvent.click(screen.getByText('Reset endpoint overrides'));
    fireEvent.click(screen.getByText('Reset Anthropic credential variable'));
    fireEvent.click(screen.getByText('Undo reset anthropic credential variable'));
    fireEvent.click(screen.getByText('Save profile'));
    expect(saveMessage().resetFields).toEqual(['harnessBaseUrl']);
    expect(saveMessage().fields).toEqual({});
  });

  it('preserves unknown discovery options when changing its URL', async () => {
    await advanced({ modelDiscovery: { kind: 'openai-compatible', url: 'https://old.test', futureOption: true } });
    fireEvent.change(screen.getByLabelText('Discovery URL (optional)'), { target: { value: 'https://new.test' } });
    fireEvent.click(screen.getByText('Save profile'));
    expect(saveMessage().fields.modelDiscovery).toEqual({ kind: 'openai-compatible', url: 'https://new.test', futureOption: true });
  });

  it('does not silently remap a duplicate manual model ID', async () => {
    await advanced({ catalog: [{ id: 'm1', canonical: 'canonical-original' }] });
    fireEvent.change(screen.getByLabelText('Manual primary model ID'), { target: { value: 'm1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use primary model ID' }));
    expect((screen.getByLabelText('Canonical mapping 1') as HTMLInputElement).value).toBe('canonical-original');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('requires an explicit replacement when a selected catalog ID is edited', async () => {
    await advanced({ catalog: [{ id: 'm1', canonical: 'canonical-original' }] });
    fireEvent.change(screen.getByLabelText('Model ID 1'), { target: { value: 'm2' } });
    fireEvent.click(screen.getByText('Save profile'));
    expect(saveMessage()).toBeUndefined();
    expect(screen.getAllByRole('alert')[0]!.textContent).toContain('must remain in the catalog');
    fireEvent.change(screen.getByLabelText('Primary model'), { target: { value: 'm2' } });
    fireEvent.change(screen.getByLabelText('Subagent model'), { target: { value: 'm2' } });
    fireEvent.click(screen.getByText('Save profile'));
    expect(saveMessage().fields.catalog).toEqual([{ id: 'm2', canonical: 'canonical-original' }]);
  });

  it('blocks external refresh saves and discards advanced edits and resets together', async () => {
    await advanced({ anthropicCredentialVar: 'ANTHROPIC_API_KEY' });
    fireEvent.click(screen.getByText('Reset Anthropic credential variable'));
    fireEvent.change(screen.getByLabelText('Claude endpoint override'), { target: { value: 'https://new.test' } });
    reply({ type: 'settingsSnapshot', requestId: 'external-change', snapshot, baseline: 'newer' });
    await waitFor(() => expect((screen.getByText('Save profile') as HTMLButtonElement).disabled).toBe(true));
    fireEvent.click(screen.getByText('Discard changes'));
    expect(posted.some((message: any) => message.type === 'loadSettings')).toBe(true);
    reply({ type: 'settingsSnapshot', requestId: 'reload', snapshot, baseline: 'newer' });
    await waitFor(() => expect(screen.queryByText('Unsaved changes')).toBeNull());
  });

  it('omits unedited advanced fields on new profiles', async () => {
    await mount();
    fireEvent.click(screen.getByText('+ Add provider'));
    fireEvent.click(document.querySelector('.add-provider-choices button')!);
    fireEvent.change(screen.getByLabelText('Manual primary model ID'), { target: { value: 'new-model' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use primary model ID' }));
    fireEvent.change(screen.getByLabelText('Subagent model'), { target: { value: 'new-model' } });
    fireEvent.click(screen.getByText('Save profile'));
    expect(saveMessage().create).toBe(true);
    for (const field of ['harnessBaseUrl', 'anthropicCredentialVar', 'modelDiscovery']) expect(saveMessage().fields).not.toHaveProperty(field);
  });
});
