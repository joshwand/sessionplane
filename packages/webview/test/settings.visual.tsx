// Browser fixture for the production settings panel. Snapshots intentionally
// contain secret status only; no fixture, state, or rendered DOM has key bytes.
import { createRoot } from 'react-dom/client';
import type { SettingsSnapshot } from '@vsagent/session-view';
import { Settings } from '../src/settings/Settings.js';
import '../src/settings.css';

const light = new URLSearchParams(window.location.search).get('theme') === 'light';
document.documentElement.style.cssText = light
  ? '--vscode-editor-background:#ffffff;--vscode-editor-foreground:#333333;--vscode-panel-border:#e5e5e5;--vscode-settings-headerBorder:#e5e5e5;--vscode-textLink-foreground:#006ab1;--vscode-font-size:13px;--vscode-font-family:Arial;--vscode-descriptionForeground:#6b6b6b;--vscode-input-background:#ffffff;--vscode-input-foreground:#333333;--vscode-input-border:#cecece;--vscode-dropdown-background:#ffffff;--vscode-dropdown-foreground:#333333;--vscode-dropdown-border:#cecece;--vscode-button-background:#0078d4;--vscode-button-foreground:#ffffff;--vscode-button-secondaryBackground:#e5e5e5;--vscode-button-secondaryForeground:#333333;--vscode-sideBar-background:#f8f8f8;--vscode-list-hoverBackground:#e8e8e8;--vscode-list-activeSelectionBackground:#dceeff;--vscode-focusBorder:#007fd4'
  : '--vscode-editor-background:#181818;--vscode-editor-foreground:#cccccc;--vscode-panel-border:#383838;--vscode-settings-headerBorder:#383838;--vscode-textLink-foreground:#8ba8c4;--vscode-font-size:13px;--vscode-font-family:Arial;--vscode-descriptionForeground:#999999;--vscode-input-background:#222222;--vscode-input-foreground:#dddddd;--vscode-input-border:#3f3f3f;--vscode-dropdown-background:#222222;--vscode-dropdown-foreground:#dddddd;--vscode-dropdown-border:#3f3f3f;--vscode-button-background:#0e639c;--vscode-button-foreground:#ffffff;--vscode-button-secondaryBackground:#333333;--vscode-button-secondaryForeground:#dddddd;--vscode-sideBar-background:#181818;--vscode-list-hoverBackground:#252525;--vscode-list-activeSelectionBackground:#094771;--vscode-focusBorder:#007fd4';
document.body.style.cssText = `margin:0;background:${light ? '#ffffff' : '#181818'};color:${light ? '#333333' : '#cccccc'}`;

const snapshot: SettingsSnapshot = {
  scope: { kind: 'workspace' }, availableScopes: [{ kind: 'user' }, { kind: 'workspace' }, { kind: 'folder', uri: 'file:///work/demo' }],
  primaryProfiles: { claude: 'openrouter' }, environment: [
    { name: 'REGION', kind: 'plain', value: 'us-east-1', source: 'local' },
    { name: 'GITHUB_TOKEN', kind: 'secret', secretStatus: 'missing', source: 'inherited', sourceScope: { kind: 'user' } },
  ], profiles: [
    { id: 'openrouter', preset: true, source: 'local', credential: { source: 'secret', description: 'Key saved' }, environment: [{ name: 'OPENROUTER_KEY', kind: 'secret', secretStatus: 'saved', source: 'local' }], fields: { displayName: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', harnesses: ['claude', 'codex'], credentialEnvVar: 'OPENROUTER_API_KEY', primaryModel: 'anthropic/claude-sonnet-4', subagentModel: 'anthropic/claude-sonnet-4', catalog: [{ id: 'anthropic/claude-sonnet-4', canonical: 'claude-sonnet-4', displayName: 'Claude Sonnet 4' }] } },
    { id: 'inherited-provider', preset: false, source: 'inherited', sourceScope: { kind: 'user' }, credential: { source: 'missing', description: 'Key not configured' }, environment: [], fields: { displayName: 'Inherited provider', baseUrl: 'https://example.test', harnesses: ['codex'], credentialEnvVar: 'EXAMPLE_KEY', primaryModel: 'model-1', subagentModel: 'model-1', catalog: [{ id: 'model-1', canonical: 'model-1' }] } },
  ],
};

function reply(requestId: string): void {
  window.setTimeout(() => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'settingsSnapshot', requestId, snapshot, baseline: 'fixture-baseline' },
  })), 0);
}

// Install the host bridge before React renders. Settings posts ready from an
// effect, and this responder mirrors the panel host's asynchronous snapshot.
(window as typeof window & { acquireVsCodeApi: () => { postMessage(message: { type: string; requestId: string }): void } }).acquireVsCodeApi = () => ({
  postMessage(message) {
    if (message.type === 'ready' || message.type === 'loadSettings') reply(message.requestId);
  },
});

createRoot(document.getElementById('root')!).render(<Settings />);
