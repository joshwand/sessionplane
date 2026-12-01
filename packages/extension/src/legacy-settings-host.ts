// Binds the legacy settings import to the real VS Code configuration API.

import * as vscode from 'vscode';

import {
  importLegacySettings,
  type LegacyConfiguration,
  type LegacyImportResult,
  type LegacyScope,
} from './legacy-settings.js';

function target(scope: LegacyScope): vscode.ConfigurationTarget {
  if (scope === 'user') return vscode.ConfigurationTarget.Global;
  return scope === 'workspace' ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.WorkspaceFolder;
}

export const vsCodeLegacyConfiguration: LegacyConfiguration = {
  inspect(section, suffix, folderUri) {
    const resource = folderUri === undefined ? undefined : vscode.Uri.parse(folderUri);
    const inspected = vscode.workspace.getConfiguration(section, resource).inspect<unknown>(suffix);
    return {
      global: inspected?.globalValue,
      workspace: inspected?.workspaceValue,
      folder: inspected?.workspaceFolderValue,
    };
  },
  update(section, suffix, value, scope, folderUri) {
    const resource = folderUri === undefined ? undefined : vscode.Uri.parse(folderUri);
    return vscode.workspace.getConfiguration(section, resource).update(suffix, value, target(scope));
  },
};

/** Runs the one-time `vsagent.*` to `sessionplane.*` settings import for this activation. */
export function importLegacySettingsInHost(
  context: vscode.ExtensionContext,
  log: (line: string) => void,
): Promise<LegacyImportResult> {
  return importLegacySettings({
    configuration: vsCodeLegacyConfiguration,
    globalState: context.globalState,
    workspaceState: context.workspaceState,
    workspaceFolders: (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.toString()),
    log,
    notify: (message) => { void vscode.window.showInformationMessage(message); },
  });
}
