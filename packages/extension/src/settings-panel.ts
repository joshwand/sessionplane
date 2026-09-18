import * as vscode from 'vscode';
import type { SettingsHostMessage, SettingsScope, SettingsViewMessage } from '@vsagent/session-view';
import { CONFIG_SECTION } from './preferences.js';
import { SettingsService, type SettingsStorage } from './settings-service.js';
import { webviewHtml } from './webview-html.js';

const SETTINGS_VIEW_TYPE = 'vsagent.settings';

function scopeUri(scope: SettingsScope): vscode.Uri | undefined {
  return scope.kind === 'folder' ? vscode.Uri.parse(scope.uri) : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** VS Code merges object settings by scope; scalar values replace their lower layer. */
function mergeSetting(lower: unknown, higher: unknown): unknown {
  if (!isRecord(lower) || !isRecord(higher)) return higher === undefined ? lower : higher;
  const merged: Record<string, unknown> = { ...lower };
  for (const [key, value] of Object.entries(higher)) merged[key] = mergeSetting(merged[key], value);
  return merged;
}

/** Scoped VS Code configuration access permitted to the settings service. */
export class VsCodeSettingsStorage implements SettingsStorage {
  effective(key: string, scope: SettingsScope): unknown {
    const inspected = vscode.workspace.getConfiguration(CONFIG_SECTION, scopeUri(scope)).inspect<unknown>(key);
    let value = inspected?.defaultValue;
    value = mergeSetting(value, inspected?.globalValue);
    if (scope.kind !== 'user') value = mergeSetting(value, inspected?.workspaceValue);
    if (scope.kind === 'folder') value = mergeSetting(value, inspected?.workspaceFolderValue);
    return value;
  }
  local(key: string, scope: SettingsScope): unknown {
    const inspected = vscode.workspace.getConfiguration(CONFIG_SECTION, scopeUri(scope)).inspect<unknown>(key);
    if (scope.kind === 'user') return inspected?.globalValue;
    if (scope.kind === 'workspace') return inspected?.workspaceValue;
    return inspected?.workspaceFolderValue;
  }
  inheritedScope(scope: SettingsScope): SettingsScope | undefined {
    if (scope.kind === 'folder') return { kind: 'workspace' };
    return scope.kind === 'workspace' ? { kind: 'user' } : undefined;
  }
  availableScopes(_scope: SettingsScope): SettingsScope[] {
    const scopes: SettingsScope[] = [{ kind: 'user' }];
    if ((vscode.workspace.workspaceFolders?.length ?? 0) > 0) scopes.push({ kind: 'workspace' });
    for (const folder of vscode.workspace.workspaceFolders ?? []) scopes.push({ kind: 'folder', uri: folder.uri.toString() });
    return scopes;
  }
  async update(key: string, value: unknown, scope: SettingsScope): Promise<void> {
    const target = scope.kind === 'user' ? vscode.ConfigurationTarget.Global : scope.kind === 'workspace' ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.WorkspaceFolder;
    await vscode.workspace.getConfiguration(CONFIG_SECTION, scopeUri(scope)).update(key, value, target);
  }
}

/** One reusable settings editor per VS Code window. */
export class SettingsPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private readonly disposables: vscode.Disposable[] = [];
  private currentScope: SettingsScope = { kind: 'user' };

  constructor(private readonly context: vscode.ExtensionContext, private readonly service: SettingsService) {
    this.disposables.push(vscode.workspace.onDidChangeConfiguration((event) => {
      if (this.panel !== undefined && event.affectsConfiguration(CONFIG_SECTION)) void this.refresh();
    }));
    this.disposables.push(context.secrets.onDidChange(() => { if (this.panel !== undefined) void this.refresh(); }));
  }

  show(): void {
    if (this.panel !== undefined) { this.panel.reveal(this.panel.viewColumn); return; }
    this.panel = vscode.window.createWebviewPanel(SETTINGS_VIEW_TYPE, 'vsagent Settings', vscode.ViewColumn.Active, {
      enableScripts: true,
      enableCommandUris: ['workbench.action.openSettings'],
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.file(this.context.asAbsolutePath('dist'))],
    });
    this.panel.webview.html = webviewHtml(this.panel.webview, this.context, 'settings');
    this.disposables.push(this.panel, this.panel.webview.onDidReceiveMessage((message: unknown) => void this.receive(message)));
    this.panel.onDidDispose(() => { this.panel = undefined; });
  }

  private async receive(message: unknown): Promise<void> {
    if (!isSettingsMessage(message)) return;
    const activePanel = this.panel;
    if (activePanel === undefined) return;
    this.currentScope = message.scope;
    try {
      const response: SettingsHostMessage = message.type === 'ready' || message.type === 'loadSettings'
        ? await this.service.load(message.scope, message.requestId)
        : await this.service.handle(message);
      if (this.panel === activePanel) void activePanel.webview.postMessage(response);
    } catch {
      if (this.panel === activePanel) void activePanel.webview.postMessage({ type: 'settingsResult', requestId: message.requestId, ok: false, code: 'storage', error: 'Settings could not be loaded. Try again.' });
    }
  }

  private async refresh(): Promise<void> {
    const response = await this.service.load(this.currentScope, 'external-change');
    this.panel?.webview.postMessage(response);
  }

  dispose(): void { for (const disposable of this.disposables.splice(0)) disposable.dispose(); this.panel = undefined; }
}

function isSettingsScope(value: unknown): value is SettingsScope {
  return isRecord(value) && (value.kind === 'user' || value.kind === 'workspace' || (value.kind === 'folder' && typeof value.uri === 'string'));
}

function isSettingsMessage(value: unknown): value is SettingsViewMessage {
  // The service validates every field that can affect persistence; this guard
  // limits the webview boundary to the concrete message family and rejects
  // malformed scope/request envelopes before any service call.
  return isRecord(value) && typeof value.type === 'string' && typeof value.requestId === 'string' && isSettingsScope(value.scope) && [
    'ready', 'loadSettings', 'saveProfile', 'resetProfile', 'deleteProfile', 'setProviderKey', 'removeProviderKey', 'saveEnvironment', 'removeEnvironment', 'setPrimaryProfile',
  ].includes(value.type);
}
