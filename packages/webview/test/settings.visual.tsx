// Browser fixture for the production settings panel. Snapshots intentionally
// contain secret status only; no fixture, state, or rendered DOM has key bytes.
import { createRoot } from 'react-dom/client';
import type { SettingsSnapshot, SettingsViewMessage, SettingsScopedValue } from '@sessionplane/session-view';
import { Settings } from '../src/settings/Settings.js';
import '../src/settings.css';

const light = new URLSearchParams(window.location.search).get('theme') === 'light';
document.documentElement.style.cssText = light
  ? '--vscode-editor-background:#ffffff;--vscode-editor-foreground:#333333;--vscode-panel-border:#e5e5e5;--vscode-settings-headerBorder:#e5e5e5;--vscode-textLink-foreground:#006ab1;--vscode-font-size:13px;--vscode-font-family:Arial;--vscode-descriptionForeground:#6b6b6b;--vscode-input-background:#ffffff;--vscode-input-foreground:#333333;--vscode-input-border:#cecece;--vscode-dropdown-background:#ffffff;--vscode-dropdown-foreground:#333333;--vscode-dropdown-border:#cecece;--vscode-button-background:#0078d4;--vscode-button-foreground:#ffffff;--vscode-button-secondaryBackground:#e5e5e5;--vscode-button-secondaryForeground:#333333;--vscode-sideBar-background:#f8f8f8;--vscode-list-hoverBackground:#e8e8e8;--vscode-list-activeSelectionBackground:#dceeff;--vscode-focusBorder:#007fd4'
  : '--vscode-editor-background:#181818;--vscode-editor-foreground:#cccccc;--vscode-panel-border:#383838;--vscode-settings-headerBorder:#383838;--vscode-textLink-foreground:#8ba8c4;--vscode-font-size:13px;--vscode-font-family:Arial;--vscode-descriptionForeground:#999999;--vscode-input-background:#222222;--vscode-input-foreground:#dddddd;--vscode-input-border:#3f3f3f;--vscode-dropdown-background:#222222;--vscode-dropdown-foreground:#dddddd;--vscode-dropdown-border:#3f3f3f;--vscode-button-background:#0e639c;--vscode-button-foreground:#ffffff;--vscode-button-secondaryBackground:#333333;--vscode-button-secondaryForeground:#dddddd;--vscode-sideBar-background:#181818;--vscode-list-hoverBackground:#252525;--vscode-list-activeSelectionBackground:#094771;--vscode-focusBorder:#007fd4';
document.body.style.cssText = `margin:0;background:${light ? '#ffffff' : '#181818'};color:${light ? '#333333' : '#cccccc'}`;

const scoped = <T,>(value: T): SettingsScopedValue<T> => ({ value, inheritedValue: value, supported: true, sourceScope: { kind: 'user' } });
const snapshot: SettingsSnapshot = {
  scope: { kind: 'workspace' }, availableScopes: [{ kind: 'user' }, { kind: 'workspace' }, { kind: 'folder', uri: 'file:///work/demo' }],
  defaults: {
    claude: { primaryProfile: { ...scoped('openrouter'), localValue: 'openrouter', inheritedValue: '' }, defaultModel: scoped(''), fallbackProfiles: scoped([]) },
    codex: { primaryProfile: scoped(''), defaultModel: scoped(''), fallbackProfiles: scoped(['inherited-provider']) },
    permissionMode: { ...scoped('bypassPermissions' as const), effectiveValue: 'default', clamp: { requested: 'bypassPermissions', applied: 'default' } },
  },
  primaryProfiles: { claude: 'openrouter' }, environment: [
    { name: 'REGION', kind: 'plain', value: 'us-east-1', source: 'local' },
    { name: 'GITHUB_TOKEN', kind: 'secret', secretStatus: 'missing', source: 'inherited', sourceScope: { kind: 'user' } },
  ], profiles: [
    { id: 'openrouter', preset: true, source: 'local', credential: { source: 'secret', description: 'Key saved' }, environment: [{ name: 'OPENROUTER_KEY', kind: 'secret', secretStatus: 'saved', source: 'local' }], fields: { displayName: 'OpenRouter', baseUrl: 'https://openrouter.ai/api', harnessBaseUrl: { codex: 'https://openrouter.ai/api/v1' }, harnesses: ['claude', 'codex'], credentialEnvVar: 'OPENROUTER_API_KEY', primaryModel: 'anthropic/claude-sonnet-4', subagentModel: 'anthropic/claude-sonnet-4', catalog: [{ id: 'anthropic/claude-sonnet-4', canonical: 'claude-sonnet-4', displayName: 'Claude Sonnet 4' }] } },
    { id: 'inherited-provider', preset: false, source: 'inherited', sourceScope: { kind: 'user' }, credential: { source: 'missing', description: 'Key not configured' }, environment: [], fields: { displayName: 'Inherited provider', baseUrl: 'https://example.test', harnesses: ['codex'], credentialEnvVar: 'EXAMPLE_KEY', primaryModel: 'model-1', subagentModel: 'model-1', catalog: [{ id: 'model-1', canonical: 'model-1' }] } },
  ],
};

let revision = 0;
function reply(requestId: string, result = false): void {
  const baseline = `fixture-${++revision}`;
  window.setTimeout(() => window.dispatchEvent(new MessageEvent('message', {
    data: result ? { type: 'settingsResult', requestId, ok: true, snapshot, baseline } : { type: 'settingsSnapshot', requestId, snapshot, baseline },
  })), 0);
}

// The fixture uses the production controls with in-memory save/reset responses.
(window as typeof window & { acquireVsCodeApi: () => { postMessage(message: SettingsViewMessage): void } }).acquireVsCodeApi = () => ({
  postMessage(message) {
    if (message.type === 'loadModels') {
      const prefix = message.profileId ?? message.provider!;
      const error = new URLSearchParams(window.location.search).get('catalogError');
      const source = error ? (error === 'timeout' ? 'stale' : 'fallback') : (message.refresh ? 'live' : 'cached');
      const catalog = Array.from({ length: 180 }, (_, index) => ({ id: `${prefix}/model-${index + 1}`, canonical: `${prefix}:canonical-${index + 1}`, displayName: `${prefix} Model ${index + 1}` }));
      window.setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data: {
        type: 'settingsModels', requestId: message.requestId, catalog, source,
        ...(['auth', 'timeout', 'unsupported', 'unavailable'].includes(error ?? '') ? { error } : {}),
      } })), 250);
    } else if (message.type === 'setProfileEnabled') {
      const referenced = (['claude', 'codex'] as const).some(agent => snapshot.defaults![agent].primaryProfile.value === message.profileId || snapshot.defaults![agent].fallbackProfiles.value.includes(message.profileId));
      if (!message.enabled && referenced) {
        window.setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'settingsResult', requestId: message.requestId, ok: false, code: 'validation', error: `Remove '${message.profileId}' from primary/fallback settings before disabling it.` } })), 0);
      } else {
        snapshot.disabledProfileIds = (snapshot.disabledProfileIds ?? []).filter(id => id !== message.profileId);
        if (!message.enabled) snapshot.disabledProfileIds.push(message.profileId);
        reply(message.requestId, true);
      }
    } else if (message.type === 'saveProfile') {
      const existing = snapshot.profiles.find(profile => profile.id === message.profileId);
      if (existing) { existing.fields = { ...existing.fields, ...message.fields }; existing.localFields = { ...existing.localFields, ...message.fields }; existing.source = 'local'; }
      else snapshot.profiles.push({ id: message.profileId, preset: false, source: 'local', credential: { source: 'missing', description: 'Key not configured' }, environment: [], fields: message.fields });
      reply(message.requestId, true);
    } else if (message.type === 'ready'  || message.type === 'loadSettings') {
      snapshot.scope = message.scope;
      for (const agent of ['claude', 'codex'] as const) {
        snapshot.defaults![agent].primaryProfile.supported = message.scope.kind !== 'folder';
        snapshot.defaults![agent].fallbackProfiles.supported = message.scope.kind !== 'folder';
      }
      reply(message.requestId);
    } else if (message.type === 'saveDefault' || message.type === 'resetDefault') {
      const [agent, key] = message.key.split('.');
      const target = message.key === 'defaultPermissionMode' ? snapshot.defaults!.permissionMode : snapshot.defaults![agent as 'claude' | 'codex'][key as 'primaryProfile' | 'defaultModel' | 'fallbackProfiles'];
      const field = target as SettingsScopedValue<string | string[]>;
      if (message.type === 'resetDefault') { delete field.localValue; field.value = field.inheritedValue; }
      else { field.value = message.value; field.localValue = message.value; }
      if (message.key === 'defaultPermissionMode') {
        snapshot.defaults!.permissionMode.effectiveValue = snapshot.defaults!.permissionMode.value;
        delete snapshot.defaults!.permissionMode.clamp;
      }
      reply(message.requestId, true);
    }
  },
});

createRoot(document.getElementById('root')!).render(<Settings />);
