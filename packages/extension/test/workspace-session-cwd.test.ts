import { afterEach, describe, expect, it } from 'vitest';

import { pickWorkspaceSessionCwd } from '../src/extension.js';
import { window, workspace } from './vscode-stub.js';

const originalFolders = workspace.workspaceFolders;
const originalActiveEditor = window.activeTextEditor;
const originalGetWorkspaceFolder = workspace.getWorkspaceFolder;
const originalShowQuickPick = window.showQuickPick;

function folder(name: string, fsPath: string) {
  return { name, uri: { fsPath } };
}

afterEach(() => {
  workspace.workspaceFolders = originalFolders;
  workspace.getWorkspaceFolder = originalGetWorkspaceFolder;
  window.activeTextEditor = originalActiveEditor;
  window.showQuickPick = originalShowQuickPick;
});

describe('pickWorkspaceSessionCwd', () => {
  it('uses the only open folder without prompting', async () => {
    workspace.workspaceFolders = [folder('alpha', '/repos/alpha')];
    window.showQuickPick = () => Promise.reject(new Error('should not prompt'));

    await expect(pickWorkspaceSessionCwd()).resolves.toEqual({ kind: 'folder', cwd: '/repos/alpha' });
  });

  it('uses the active editor\'s workspace folder in a multi-root workspace', async () => {
    const alpha = folder('alpha', '/repos/alpha');
    const beta = folder('beta', '/repos/beta');
    workspace.workspaceFolders = [alpha, beta];
    window.activeTextEditor = { document: { uri: { fsPath: '/repos/beta/src/main.ts' } } };
    workspace.getWorkspaceFolder = () => beta;
    window.showQuickPick = () => Promise.reject(new Error('should not prompt'));

    await expect(pickWorkspaceSessionCwd()).resolves.toEqual({ kind: 'folder', cwd: '/repos/beta' });
  });

  it('prompts among open folders when multi-root has no matching active editor', async () => {
    const alpha = folder('alpha', '/repos/alpha');
    const beta = folder('beta', '/repos/beta');
    workspace.workspaceFolders = [alpha, beta];
    window.activeTextEditor = undefined;
    let offered: unknown[] | undefined;
    window.showQuickPick = (items: unknown) => {
      offered = items as unknown[];
      return Promise.resolve((items as { folder: typeof beta }[])[1]);
    };

    await expect(pickWorkspaceSessionCwd()).resolves.toEqual({ kind: 'folder', cwd: '/repos/beta' });
    expect(offered).toHaveLength(2);
  });

  it('distinguishes an empty window from cancelling the multi-root picker', async () => {
    workspace.workspaceFolders = undefined;
    await expect(pickWorkspaceSessionCwd()).resolves.toEqual({ kind: 'empty' });

    workspace.workspaceFolders = [folder('alpha', '/repos/alpha'), folder('beta', '/repos/beta')];
    window.showQuickPick = () => Promise.resolve(undefined);
    await expect(pickWorkspaceSessionCwd()).resolves.toEqual({ kind: 'cancelled' });
  });

  it('keeps the multi-root picker open when focus moves elsewhere', async () => {
    workspace.workspaceFolders = [folder('alpha', '/repos/alpha'), folder('beta', '/repos/beta')];
    let options: { ignoreFocusOut?: boolean } | undefined;
    window.showQuickPick = ((_items: unknown, opts: { ignoreFocusOut?: boolean }) => {
      options = opts;
      return Promise.resolve(undefined);
    }) as typeof window.showQuickPick;
    await pickWorkspaceSessionCwd();
    expect(options?.ignoreFocusOut).toBe(true);
  });
});
