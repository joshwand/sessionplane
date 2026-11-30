import * as vscode from 'vscode';
import type { ModelShortlist, ModelShortlistKey } from '@sessionplane/protocol';
import type { SettingsHostMessage, SettingsScope, SettingsViewMessage } from '@sessionplane/session-view';
import { CONFIG_SECTION } from './preferences.js';
import { SettingsService, type SettingsStorage } from './settings-service.js';
import { webviewHtml } from './webview-html.js';

const SETTINGS_VIEW_TYPE = 'sessionplane.settings';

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
  isTrusted(): boolean { return vscode.workspace.isTrusted; }
  remoteName(): string | undefined {
    return vscode.env.remoteName;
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
  private loadGeneration = 0;
  private mutationDepth = 0;
  private readonly modelGenerations = new Map<string, number>();
  private refreshPending = false;

  constructor(private readonly context: vscode.ExtensionContext, private readonly service: SettingsService) {
    this.disposables.push(vscode.workspace.onDidChangeConfiguration((event) => {
      if (this.panel !== undefined && event.affectsConfiguration(CONFIG_SECTION)) this.requestRefresh();
    }));
    this.disposables.push(context.secrets.onDidChange(() => { if (this.panel !== undefined) this.requestRefresh(); }));
  }

  show(): void {
    if (this.panel !== undefined) { this.panel.reveal(this.panel.viewColumn); return; }
    this.panel = vscode.window.createWebviewPanel(SETTINGS_VIEW_TYPE, 'SessionPlane Settings', vscode.ViewColumn.Active, {
      enableScripts: true,
      enableCommandUris: ['workbench.action.openSettings'],
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.file(this.context.asAbsolutePath('dist'))],
    });
    this.panel.webview.html = webviewHtml(this.panel.webview, this.context, 'settings');
    this.disposables.push(this.panel, this.panel.webview.onDidReceiveMessage((message: unknown) => void this.receive(message)));
    this.panel.onDidDispose(() => { this.panel = undefined; });
  }

  /** Forwards a daemon shortlist change to the settings webview, which filters by key. */
  routeModelShortlistChanged(key: ModelShortlistKey, shortlist: ModelShortlist): void {
    if (this.panel === undefined) return;
    void this.panel.webview.postMessage({
      type: 'settingsModelShortlist',
      ...('provider' in key ? { provider: key.provider } : { profileId: key.profileId }),
      shortlist,
    });
  }

  private async receive(message: unknown): Promise<void> {
    if (!isSettingsMessage(message)) return;
    const activePanel = this.panel;
    if (activePanel === undefined) return;
    if (message.type === 'loadModels') {
      if (!this.sameScope(message.scope, this.currentScope)) return;
      const key = message.profileId !== undefined ? `profile:${message.profileId}` : `provider:${message.provider ?? ''}`;
      const generation = (this.modelGenerations.get(key) ?? 0) + 1;
      this.modelGenerations.set(key, generation);
      const loadGeneration = this.loadGeneration;
      const response = await this.service.loadModels(message);
      if (this.panel === activePanel && this.modelGenerations.get(key) === generation && loadGeneration === this.loadGeneration && this.sameScope(message.scope, this.currentScope)) void activePanel.webview.postMessage(response);
      return;
    }
    if (message.type === 'toggleModelStar') {
      let reply: SettingsHostMessage | undefined;
      try {
        reply = await this.service.toggleModelStar(message);
      } catch (error) {
        console.error(`SessionPlane: model star toggle failed: ${String(error)}`);
      }
      // A rejected or failed toggle is answered with the daemon's current shortlist so the webview's optimistic star reverts.
      if (reply === undefined) {
        try { reply = await this.service.currentShortlist(message); } catch { reply = undefined; }
      }
      if (reply !== undefined && this.panel === activePanel) void activePanel.webview.postMessage(reply);
      return;
    }
    this.currentScope = message.scope;
    try {
      if (message.type === 'ready' || message.type === 'loadSettings') {
        const generation = ++this.loadGeneration;
        const response = await this.service.load(message.scope, message.requestId);
        if (this.panel === activePanel && generation === this.loadGeneration && this.sameScope(message.scope, this.currentScope)) {
          void activePanel.webview.postMessage(response);
        }
        return;
      }
      this.mutationDepth += 1;
      const response = await this.service.handle(message);
      // A settled mutation is newer than every outstanding load/refresh.
      ++this.loadGeneration;
      if (this.panel === activePanel) void activePanel.webview.postMessage(response);
    } catch {
      if (this.panel === activePanel) void activePanel.webview.postMessage({ type: 'settingsResult', requestId: message.requestId, ok: false, code: 'storage', error: 'Settings could not be loaded. Try again.' });
    } finally {
      if (message.type !== 'ready' && message.type !== 'loadSettings') {
        this.mutationDepth -= 1;
        if (this.mutationDepth === 0 && this.refreshPending) { this.refreshPending = false; void this.refresh(); }
      }
    }
  }

  private requestRefresh(): void {
    if (this.mutationDepth > 0) { this.refreshPending = true; return; }
    void this.refresh();
  }

  private async refresh(): Promise<void> {
    const activePanel = this.panel;
    if (activePanel === undefined) return;
    const scope = this.currentScope;
    const generation = ++this.loadGeneration;
    const response = await this.service.load(scope, 'external-change');
    if (this.panel === activePanel && generation === this.loadGeneration && this.sameScope(scope, this.currentScope)) {
      void activePanel.webview.postMessage(response);
    }
  }

  private sameScope(a: SettingsScope, b: SettingsScope): boolean { return a.kind === b.kind && (a.kind !== 'folder' || b.kind !== 'folder' || a.uri === b.uri); }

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
    'ready', 'loadSettings', 'loadModels', 'toggleModelStar', 'setProfileEnabled', 'saveDefault', 'resetDefault', 'saveProfile', 'resetProfile', 'deleteProfile', 'setProviderKey', 'removeProviderKey', 'saveEnvironment', 'removeEnvironment', 'setPrimaryProfile',
  ].includes(value.type);
}
