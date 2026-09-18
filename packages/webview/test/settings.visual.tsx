// Browser fixture for the production settings panel. Snapshots intentionally
// contain secret status only; no fixture, state, or rendered DOM has key bytes.
import { createRoot } from 'react-dom/client';
import type { SettingsSnapshot } from '@vsagent/session-view';
import { Settings } from '../src/settings/Settings.js';
import '../src/settings.css';

document.documentElement.style.cssText = '--vscode-editor-background:#181818;--vscode-editor-foreground:#ccc;--vscode-panel-border:#383838;--vscode-textLink-foreground:#8ba8c4;--vscode-editor-font-family:monospace;--vscode-font-size:14px;--vscode-font-family:Arial;--vscode-descriptionForeground:#999;--vscode-input-background:#222;--vscode-input-foreground:#ddd;--vscode-dropdown-background:#222;--vscode-dropdown-foreground:#ddd;--vscode-button-background:#0e639c;--vscode-button-foreground:#fff;--vscode-button-secondaryBackground:#333;--vscode-button-secondaryForeground:#ddd;--vscode-sideBar-background:#181818;--vscode-list-hoverBackground:#252525';
document.body.style.cssText = 'margin:0;background:#181818;color:#ccc';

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

createRoot(document.getElementById('root')!).render(<Settings />);
setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'settingsSnapshot', requestId: 'fixture', snapshot, baseline: 'fixture-baseline' } })), 0);
