// Real Extension Host check for the one-time `vsagent.*` to `sessionplane.*`
// settings import, run by runLegacySettingsTest.mjs. The launcher seeds the
// user settings.json, a multi-root .code-workspace and a per-folder
// .vscode/settings.json with `vsagent.*` values before VS Code starts.

import * as assert from 'node:assert/strict';

import * as vscode from 'vscode';

import {
  FOLDER_IMPORT_LIST,
  GLOBAL_IMPORT_FLAG,
  WORKSPACE_IMPORT_FLAG,
} from '../legacy-settings.js';

const PRE_EXISTING_MODE = 'plan';

function inspect(section: string, suffix: string, resource?: vscode.Uri) {
  return vscode.workspace.getConfiguration(section, resource).inspect<unknown>(suffix);
}

async function eventually(check: () => boolean, message: string | (() => string), timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(typeof message === 'function' ? message() : message);
}

export async function run(): Promise<void> {
  const extension = vscode.extensions.getExtension('joshwand.sessionplane');
  assert.ok(extension, 'extension joshwand.sessionplane not found');
  await extension.activate();
  const context = extension.exports as vscode.ExtensionContext;
  const folders = vscode.workspace.workspaceFolders ?? [];
  assert.equal(folders.length, 2, 'launcher must open a two-folder workspace');
  const folderB = folders[1]!.uri;

  await eventually(
    () => context.globalState.get(GLOBAL_IMPORT_FLAG) === true
      && context.workspaceState.get(WORKSPACE_IMPORT_FLAG) === true
      && (context.workspaceState.get<string[]>(FOLDER_IMPORT_LIST) ?? []).length === 2,
    () => `legacy settings import did not record all three scopes: ${JSON.stringify([context.globalState.get(GLOBAL_IMPORT_FLAG), context.workspaceState.get(WORKSPACE_IMPORT_FLAG), context.workspaceState.get(FOLDER_IMPORT_LIST)])}`,
  );

  // The old keys are undeclared, yet inspect still reports their stored values.
  assert.deepEqual(inspect('vsagent', 'providerProfiles')?.globalValue, [{ id: 'legacy-user', label: 'Legacy' }]);
  assert.deepEqual(inspect('vsagent', 'env')?.workspaceValue, { FROM: 'workspace' });
  assert.deepEqual(inspect('vsagent', 'env', folderB)?.workspaceFolderValue, { FROM: 'folder' });

  // User scope: copied verbatim; the pre-existing new value is untouched.
  assert.deepEqual(inspect('sessionplane', 'providerProfiles')?.globalValue, [{ id: 'legacy-user', label: 'Legacy' }]);
  assert.deepEqual(inspect('sessionplane', 'envSecrets')?.globalValue, ['LEGACY_TOKEN']);
  assert.equal(inspect('sessionplane', 'defaultPermissionMode')?.globalValue, PRE_EXISTING_MODE);
  assert.equal(inspect('sessionplane', 'claude.defaultModel')?.globalValue, 'opus');

  // Workspace scope.
  assert.deepEqual(inspect('sessionplane', 'env')?.workspaceValue, { FROM: 'workspace' });

  // Folder scope.
  assert.deepEqual(inspect('sessionplane', 'env', folderB)?.workspaceFolderValue, { FROM: 'folder' });
  assert.equal(inspect('sessionplane', 'env', folders[0]!.uri)?.workspaceFolderValue, undefined);
  // remoteImageHosts is machine-scoped, so workspace and folder values are skipped
  // and the old entries stay.
  assert.deepEqual(inspect('vsagent', 'remoteImageHosts')?.workspaceValue, ['workspace.example.com']);
  assert.equal(inspect('sessionplane', 'remoteImageHosts')?.workspaceValue, undefined);
  assert.deepEqual(inspect('vsagent', 'remoteImageHosts', folderB)?.workspaceFolderValue, ['folder.example.com']);
  assert.equal(inspect('sessionplane', 'remoteImageHosts', folderB)?.workspaceFolderValue, undefined);

  // The old entries stay in place.
  assert.equal(inspect('vsagent', 'defaultPermissionMode')?.globalValue, 'acceptEdits');
  assert.deepEqual(inspect('vsagent', 'env')?.workspaceValue, { FROM: 'workspace' });
}
