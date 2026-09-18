import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SettingsSnapshot } from '@vsagent/session-view';
import { Settings } from '../src/settings/Settings.js';

const posted: unknown[] = [];
(globalThis as typeof globalThis & { acquireVsCodeApi: () => { postMessage(message: unknown): void } }).acquireVsCodeApi = () => ({ postMessage: (message) => posted.push(message) });

const snapshot: SettingsSnapshot = { scope: { kind: 'user' }, availableScopes: [{ kind: 'user' }, { kind: 'workspace' }, { kind: 'folder', uri: 'file:///demo' }], primaryProfiles: {}, environment: [], profiles: [{ id: 'custom-x', preset: false, source: 'local', credential: { source: 'missing', description: 'Key not configured' }, environment: [], fields: { displayName: 'Custom', baseUrl: 'https://api.example.test', harnesses: ['claude'], credentialEnvVar: 'EXAMPLE_KEY', primaryModel: 'm1', subagentModel: 'm1', catalog: [{ id: 'm1', canonical: 'm1' }] } }] };

function reply(data: unknown): void { window.dispatchEvent(new MessageEvent('message', { data })); }
async function mount() { posted.length = 0; render(<Settings />); await waitFor(() => expect(posted.some((message: any) => message.type === 'ready')).toBe(true)); reply({ type: 'settingsSnapshot', requestId: 'settings-initial', snapshot, baseline: 'b1' }); await screen.findByLabelText('API key'); }

afterEach(() => { cleanup(); posted.length = 0; });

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

  it('keeps a dirty draft when an external refresh arrives', async () => {
    await mount();
    fireEvent.change(screen.getByDisplayValue('Custom'), { target: { value: 'Changed' } });
    reply({ type: 'settingsSnapshot', requestId: 'external-change', snapshot, baseline: 'newer' });
    await waitFor(() => expect(screen.getByDisplayValue('Changed')).toBeTruthy());
    expect(screen.getAllByText(/Settings changed outside this form/).length).toBeGreaterThan(0);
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
