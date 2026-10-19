import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SettingsSnapshot, SettingsScopedValue, SettingsViewMessage } from '@vsagent/session-view';
import { Settings } from '../src/settings/Settings.js';
import { SessionDefaults } from '../src/settings/SessionDefaults.js';

const posted: SettingsViewMessage[] = [];
(globalThis as typeof globalThis & { acquireVsCodeApi: () => { postMessage(message: SettingsViewMessage): void } }).acquireVsCodeApi = () => ({ postMessage: message => posted.push(message) });
const inherited = <T,>(value: T): SettingsScopedValue<T> => ({ value, inheritedValue: value, supported: true, sourceScope: { kind: 'user' } });
function fixture(): SettingsSnapshot {
  return {
    scope: { kind: 'workspace' }, availableScopes: [{ kind: 'user' }, { kind: 'workspace' }, { kind: 'folder', uri: 'file:///demo' }],
    primaryProfiles: {}, environment: [],
    profiles: ['alpha', 'beta', 'hidden'].map(id => ({ id, preset: false, source: 'local', environment: [], credential: { source: 'none', description: 'No key required' }, fields: { displayName: id, harnesses: ['claude', 'codex'], noAuth: true } })),
    defaults: {
      claude: { primaryProfile: inherited(''), defaultModel: inherited(''), fallbackProfiles: { ...inherited(['alpha', 'missing']), localValue: ['alpha', 'missing'] } },
      codex: { primaryProfile: inherited('missing'), defaultModel: { ...inherited('gpt-model'), localValue: 'gpt-model', inheritedValue: '' }, fallbackProfiles: inherited([]) },
      permissionMode: { ...inherited('bypassPermissions' as const), effectiveValue: 'default', clamp: { requested: 'bypassPermissions', applied: 'default' } },
    },
  };
}
function reply(data: unknown): void { window.dispatchEvent(new MessageEvent('message', { data })); }
async function mount(snapshot = fixture()) {
  render(<Settings />);
  await waitFor(() => expect(posted.some(message => message.type === 'ready')).toBe(true));
  reply({ type: 'settingsSnapshot', requestId: 'initial', snapshot, baseline: 'b1' });
  await screen.findByLabelText('Claude primary provider');
}
afterEach(() => { cleanup(); posted.length = 0; });

describe('Session defaults', () => {
  it('lands on defaults, offers CLI first, and retains missing references and saved clamp', async () => {
    await mount();
    expect(screen.getByRole('heading', { level: 2, name: 'Session defaults' })).toBeTruthy();
    expect(screen.getByLabelText('Claude primary provider').querySelector('option')?.textContent).toBe('CLI authentication');
    expect((screen.getByLabelText('Codex primary provider') as HTMLSelectElement).value).toBe('missing');
    expect(screen.getAllByText('missing (missing)').length).toBe(2);
    expect(screen.getByText(/Requested bypassPermissions; applied default/)).toBeTruthy();
  });

  it('saves only the edited setting and prevents simultaneous unrelated drafts', async () => {
    const next = fixture();
    await mount(next);
    fireEvent.change(screen.getByLabelText('Manual claude default model ID'), { target: { value: 'manual-model' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use claude default model ID' }));
    expect((screen.getByLabelText('Codex default model') as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    const save = posted.find(message => message.type === 'saveDefault');
    expect(save).toMatchObject({ type: 'saveDefault', key: 'claude.defaultModel', value: 'manual-model', baseline: 'b1', scope: { kind: 'workspace' } });
    next.defaults!.claude.defaultModel = { ...inherited('manual-model'), localValue: 'manual-model' };
    reply({ type: 'settingsResult', requestId: save!.requestId, ok: true, snapshot: next, baseline: 'b2' });
    await waitFor(() => expect((screen.getByLabelText('Codex default model') as HTMLInputElement).disabled).toBe(false));
    expect((screen.getByLabelText('Claude default model') as HTMLInputElement).value).toBe('manual-model');
    expect((screen.getByLabelText('Codex default model') as HTMLInputElement).value).toBe('gpt-model');
  });

  it('preserves a dirty draft on navigation, scope changes, and external refresh until explicit discard', async () => {
    await mount();
    fireEvent.change(screen.getByLabelText('Manual claude default model ID'), { target: { value: 'my-draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use claude default model ID' }));
    fireEvent.click(screen.getByRole('button', { name: 'Environment', exact: true }));
    expect(screen.getByRole('heading', { level: 2, name: 'Session defaults' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Scope'), { target: { value: 'user' } });
    expect(posted.some(message => message.type === 'loadSettings')).toBe(false);
    reply({ type: 'settingsSnapshot', requestId: 'external-change', snapshot: fixture(), baseline: 'b2' });
    await screen.findByText(/Settings changed outside this form/);
    expect((screen.getByLabelText('Claude default model') as HTMLInputElement).value).toBe('my-draft');
    expect((screen.getByRole('button', { name: 'Save', exact: true }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Discard and reload' }));
    expect(posted.some(message => message.type === 'loadSettings')).toBe(true);
  });

  it('retains failed saves for retry and resets a local value to inheritance', async () => {
    await mount();
    fireEvent.change(screen.getByLabelText('Manual codex default model ID'), { target: { value: 'retry-model' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use codex default model ID' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    const save = posted.find(message => message.type === 'saveDefault')!;
    reply({ type: 'settingsResult', requestId: save.requestId, ok: false, code: 'storage', error: 'Storage failed' });
    await screen.findByRole('alert');
    expect((screen.getByLabelText('Codex default model') as HTMLInputElement).value).toBe('retry-model');
    fireEvent.click(screen.getByRole('button', { name: 'Discard', exact: true }));
    const row = screen.getByRole('region', { name: 'Codex default model setting' });
    fireEvent.click(within(row).getByRole('button', { name: 'Reset to inherited' }));
    expect(posted.find(message => message.type === 'resetDefault')).toMatchObject({ key: 'codex.defaultModel', baseline: 'b1' });
  });

  it('adds, reorders, and removes fallback references without erasing a missing saved ID', async () => {
    await mount();
    fireEvent.change(screen.getByLabelText('Add Claude fallback'), { target: { value: 'beta' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move beta up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove alpha fallback' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    expect(posted.find(message => message.type === 'saveDefault')).toMatchObject({ key: 'claude.fallbackProfiles', value: ['beta', 'missing'] });
  });

  it('supports folder model/permission settings while disabling unsupported provider settings', async () => {
    const next = fixture(); next.scope = { kind: 'folder', uri: 'file:///demo' };
    for (const agent of ['claude', 'codex'] as const) {
      next.defaults![agent].primaryProfile.supported = false;
      next.defaults![agent].fallbackProfiles.supported = false;
    }
    await mount(next);
    expect((screen.getByLabelText('Claude primary provider') as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByLabelText('Add Claude fallback') as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByLabelText('Claude default model') as HTMLInputElement).disabled).toBe(false);
    expect((screen.getByLabelText('Default permission mode') as HTMLSelectElement).disabled).toBe(false);
  });

  it('submits the requested permission mode without changing the saved effective display', async () => {
    await mount();
    fireEvent.change(screen.getByLabelText('Default permission mode'), { target: { value: 'plan' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    expect(posted.find(message => message.type === 'saveDefault')).toMatchObject({ key: 'defaultPermissionMode', value: 'plan' });
    expect(screen.getByText(/Saved requested mode: bypassPermissions. Effective mode: default/)).toBeTruthy();
  });

  it('hides disabled additions while visibly preserving disabled saved references', () => {
    const snapshot = fixture(); snapshot.defaults!.codex.primaryProfile.value = 'hidden';
    render(<SessionDefaults snapshot={snapshot} baseline="b1" busy={false} stale={false} disabledProfileIds={['hidden']} requestId={() => 'request'} onSend={() => {}} onDirtyChange={() => {}} />);
    expect(screen.getByLabelText('Claude primary provider').querySelector('option[value="hidden"]')).toBeNull();
    expect(screen.getByLabelText('Add Claude fallback').querySelector('option[value="hidden"]')).toBeNull();
    const saved = screen.getByLabelText('Codex primary provider').querySelector('option[value="hidden"]') as HTMLOptionElement;
    expect(saved.disabled).toBe(true);
    expect(saved.textContent).toContain('disabled on this machine');
  });
});
