import * as vscode from 'vscode';

class SessionsProvider implements vscode.TreeDataProvider<string> {
  private readonly changeEmitter = new vscode.EventEmitter<string | undefined>();
  readonly onDidChangeTreeData = this.changeEmitter.event;

  getTreeItem(element: string): vscode.TreeItem {
    return new vscode.TreeItem(element);
  }

  getChildren(element?: string): string[] {
    if (element) return [];
    return [];
  }

  refresh(): void {
    this.changeEmitter.fire(undefined);
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const provider = new SessionsProvider();
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('vsagent.sessions', provider),
    vscode.commands.registerCommand('vsagent.refreshSessions', () => provider.refresh()),
  );
}

export function deactivate(): void {}
