import { existsSync } from 'node:fs';
import { join } from 'node:path';

import * as vscode from 'vscode';

import { ChatPanels } from './chat-panel.js';
import { DaemonClient } from './daemon-client.js';
import { FILE_HISTORY_SCHEME, FileHistoryContentProvider } from './file-history-diff.js';
import { SessionsTreeProvider } from './tree.js';

let client: DaemonClient | undefined;
let panels: ChatPanels | undefined;

function findDaemonScript(context: vscode.ExtensionContext): string | undefined {
  const candidates = [
    context.asAbsolutePath(join('dist', 'daemon.mjs')),
    // Monorepo dev layout: sibling daemon package.
    context.asAbsolutePath(join('..', 'daemon', 'dist', 'daemon.js')),
  ];
  return candidates.find((p) => existsSync(p));
}

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('vsagent');
  const tree = new SessionsTreeProvider();
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('vsagent.sessions', tree),
    output,
  );

  const daemonScriptPath = findDaemonScript(context);
  if (daemonScriptPath === undefined) {
    tree.setMessage('daemon bundle missing — run pnpm build');
    output.appendLine('no daemon.js found; built the daemon package?');
    return;
  }

  let authWarned = false;
  const refresh = async (): Promise<void> => {
    if (client === undefined || !client.connected) return;
    try {
      const [sessions, status] = await Promise.all([
        client.call('sessions.list', {}),
        client.call('daemon.status', {}),
      ]);
      tree.setSessions(sessions);
      if (status.authRequired === true) {
        if (!authWarned) {
          authWarned = true;
          void vscode.window.showWarningMessage(
            'Claude Code needs re-authentication — background sessions will stall. Run `claude` in a terminal to log in.',
          );
        }
      } else {
        authWarned = false;
      }
    } catch (error) {
      output.appendLine(`refresh failed: ${String(error)}`);
    }
  };

  client = new DaemonClient({
    daemonScriptPath,
    log: (m) => output.appendLine(m),
    onStateChange: (state) => {
      output.appendLine(`daemon: ${state}`);
      if (state === 'connected') {
        void refresh();
        panels?.resubscribeAll();
      } else if (state === 'disconnected') {
        tree.setMessage('Reconnecting to daemon…');
      }
    },
    onEvent: (method, params) => {
      if (method === 'session.updated') {
        const session = (params as { session: import('@vsagent/protocol').Session }).session;
        tree.upsert(session);
        panels?.routeSessionUpdate(session);
      } else if (method === 'chat.append' || method === 'chat.replace') {
        panels?.routeEvent(
          method,
          params as { sessionId: string; item: import('@vsagent/protocol').ChatItem },
        );
      } else if (method === 'chat.delta') {
        panels?.routeDelta(
          params as { sessionId: string; channel: 'text' | 'thinking'; textDelta: string },
        );
      } else if (method === 'permission.request') {
        panels?.routePermissionRequest(
          (params as {
            request: { sessionId: string; requestId: string; toolName: string; input: unknown };
          }).request,
        );
      } else if (method === 'permission.resolved') {
        panels?.routePermissionResolved(params as { sessionId: string; requestId: string });
      }
    },
  });
  panels = new ChatPanels(context, client, (m) => output.appendLine(m));
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(
      FILE_HISTORY_SCHEME,
      new FileHistoryContentProvider(client),
    ),
  );
  context.subscriptions.push({ dispose: () => client?.dispose() }, { dispose: () => panels?.disposeAll() });

  context.subscriptions.push(
    vscode.commands.registerCommand('vsagent.newSession', async () => {
      if (client === undefined || !client.connected) {
        void vscode.window.showWarningMessage('vsagent: daemon not connected yet');
        return;
      }
      const cwd = await pickSessionCwd(client);
      if (cwd === undefined) return;
      const worktree = await pickWorktreeChoice(cwd);
      if (worktree === null) return;
      try {
        const params: { cwd: string; worktree?: boolean } = { cwd };
        if (worktree) params.worktree = true;
        const { session } = await client.call('sessions.create', params);
        tree.upsert(session);
        await panels?.open(session.sessionId);
      } catch (error) {
        void vscode.window.showErrorMessage(`vsagent: could not create session: ${String(error)}`);
      }
    }),
    vscode.commands.registerCommand('vsagent.refreshSessions', () => void refresh()),
    vscode.commands.registerCommand('vsagent.openChat', (sessionId: string) => {
      void panels?.open(sessionId);
    }),
    vscode.commands.registerCommand('vsagent.revealTranscript', async (node: unknown) => {
      const session = (node as { session?: { transcriptPath?: string } })?.session;
      if (session?.transcriptPath !== undefined) {
        const doc = await vscode.workspace.openTextDocument(session.transcriptPath);
        await vscode.window.showTextDocument(doc, { preview: true });
      }
    }),
    vscode.commands.registerCommand('vsagent.copySessionId', (node: unknown) => {
      const session = (node as { session?: { sessionId?: string } })?.session;
      if (session?.sessionId !== undefined) {
        void vscode.env.clipboard.writeText(session.sessionId);
      }
    }),
  );

  void client.connect().catch((error) => {
    tree.setMessage('Could not start daemon — see vsagent output');
    output.appendLine(`connect failed: ${String(error)}`);
  });
}

const RECENT_PROJECT_LIMIT = 15;

/** Project for a new session: recent projects (activity-sorted), or browse anywhere. */
async function pickSessionCwd(client: DaemonClient): Promise<string | undefined> {
  const browseItem: vscode.QuickPickItem = {
    label: '$(folder-opened) Open other folder…',
    alwaysShow: true,
  };
  let recents: { rootPath: string; name: string }[] = [];
  try {
    recents = (await client.call('projects.list', {})).slice(0, RECENT_PROJECT_LIMIT);
  } catch {
    // Daemon hiccup: browse still works.
  }
  const items: vscode.QuickPickItem[] = [
    ...recents.map((p) => ({ label: p.name, description: p.rootPath })),
    browseItem,
  ];
  const choice = await vscode.window.showQuickPick(items, {
    placeHolder: 'Project for the new session',
    matchOnDescription: true,
  });
  if (choice === undefined) return undefined;
  if (choice !== browseItem) return choice.description;
  const picked = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    openLabel: 'Use as session cwd',
  });
  return picked?.[0]?.fsPath;
}

/**
 * Main checkout or a new worktree; skipped (main checkout) for non-git folders.
 * Returns null on cancel. Later this becomes a per-project always/never/ask
 * preference.
 */
async function pickWorktreeChoice(cwd: string): Promise<boolean | null> {
  if (!existsSync(join(cwd, '.git'))) return false;
  const choice = await vscode.window.showQuickPick(
    [
      { label: '$(repo) Main checkout', description: cwd, worktree: false },
      {
        label: '$(git-branch) New worktree',
        description: 'isolated checkout under .claude/worktrees',
        worktree: true,
      },
    ],
    { placeHolder: 'Where should this session work?' },
  );
  if (choice === undefined) return null;
  return choice.worktree;
}

export function deactivate(): void {
  client?.dispose();
  client = undefined;
}
