// Sessions tree: projects (by recency) -> sessions (with status badges).

import { basename } from 'node:path';

import * as vscode from 'vscode';

import type { ProjectRef, Session, SessionStatus } from '@vsagent/protocol';

/** True when the session runs inside a managed worktree of a parent repo. */
export function isWorktreeSession(session: Session): boolean {
  return (
    session.worktreePath !== undefined &&
    session.repoRootPath !== undefined &&
    session.worktreePath !== session.repoRootPath
  );
}

export type TreeNode =
  | { kind: 'project'; project: ProjectRef; sessions: Session[] }
  | { kind: 'session'; session: Session }
  | { kind: 'message'; text: string };

const STATUS_ICONS: Record<SessionStatus, vscode.ThemeIcon> = {
  running: new vscode.ThemeIcon('sync~spin', new vscode.ThemeColor('charts.blue')),
  'needs-input': new vscode.ThemeIcon('report', new vscode.ThemeColor('charts.yellow')),
  idle: new vscode.ThemeIcon('circle-large-outline', new vscode.ThemeColor('charts.green')),
  done: new vscode.ThemeIcon('check', new vscode.ThemeColor('disabledForeground')),
  error: new vscode.ThemeIcon('error', new vscode.ThemeColor('charts.red')),
  unknown: new vscode.ThemeIcon('circle-slash', new vscode.ThemeColor('disabledForeground')),
};

function relativeTime(iso: string): string {
  const ms = Date.now() - Date.parse(iso);
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

export class SessionsTreeProvider implements vscode.TreeDataProvider<TreeNode> {
  private readonly changeEmitter = new vscode.EventEmitter<TreeNode | undefined>();
  readonly onDidChangeTreeData = this.changeEmitter.event;

  private sessions: Session[] = [];
  private message: string | undefined = 'Connecting to daemon…';

  setSessions(sessions: Session[]): void {
    this.sessions = sessions;
    this.message = undefined;
    this.changeEmitter.fire(undefined);
  }

  setMessage(text: string): void {
    this.message = text;
    this.changeEmitter.fire(undefined);
  }

  /** Update one session in place (from session.updated events). */
  upsert(session: Session): void {
    const index = this.sessions.findIndex((s) => s.sessionId === session.sessionId);
    if (index === -1) this.sessions.push(session);
    else this.sessions[index] = session;
    this.changeEmitter.fire(undefined);
  }

  getChildren(element?: TreeNode): TreeNode[] {
    if (element === undefined) {
      if (this.message !== undefined) return [{ kind: 'message', text: this.message }];
      const byProject = new Map<string, { project: ProjectRef; sessions: Session[] }>();
      for (const session of this.sessions) {
        // Worktree sessions group under the parent repo, not the worktree dir.
        const key = session.repoRootPath ?? session.project.rootPath;
        let group = byProject.get(key);
        if (group === undefined) {
          const project: ProjectRef =
            session.project.rootPath === key
              ? session.project
              : { rootPath: key, name: basename(key) };
          group = { project, sessions: [] };
          byProject.set(key, group);
        } else if (session.project.rootPath === key) {
          // Prefer the real ProjectRef over one synthesized from a worktree session.
          group.project = session.project;
        }
        group.sessions.push(session);
      }
      return [...byProject.values()]
        .sort(
          (a, b) =>
            Date.parse(b.sessions[0]?.lastActivityAt ?? '0') -
            Date.parse(a.sessions[0]?.lastActivityAt ?? '0'),
        )
        .map((g) => ({ kind: 'project', project: g.project, sessions: g.sessions }));
    }
    if (element.kind === 'project') {
      return element.sessions.map((session) => ({ kind: 'session', session }));
    }
    return [];
  }

  getTreeItem(element: TreeNode): vscode.TreeItem {
    switch (element.kind) {
      case 'message': {
        return new vscode.TreeItem(element.text);
      }
      case 'project': {
        const item = new vscode.TreeItem(
          element.project.name,
          vscode.TreeItemCollapsibleState.Collapsed,
        );
        item.description = `${element.sessions.length}`;
        item.tooltip = element.project.rootPath;
        item.iconPath = vscode.ThemeIcon.Folder;
        item.contextValue = 'project';
        return item;
      }
      case 'session': {
        const s = element.session;
        const item = new vscode.TreeItem(s.title, vscode.TreeItemCollapsibleState.None);
        const worktree = isWorktreeSession(s);
        const parts =
          s.needs !== undefined ? [s.needs.slice(0, 40)] : [relativeTime(s.lastActivityAt)];
        if (s.contextUsage !== undefined) {
          parts.push(`${Math.round(s.contextUsage.usedTokens / 1000)}k`);
        }
        if (worktree) {
          // TreeItem.description renders plain text (no codicons), so the
          // worktree badge is a text prefix on the branch name.
          parts.push(`worktree ${s.gitBranch ?? basename(s.worktreePath ?? '')}`);
        } else if (s.gitBranch !== undefined) {
          parts.push(s.gitBranch);
        }
        item.description = parts.join(' · ');
        item.iconPath = STATUS_ICONS[s.status];
        const tooltipLines = [
          `**${s.title}**`,
          '',
          `- status: ${s.status}`,
          `- session: \`${s.sessionId}\``,
          `- model: ${s.model ?? 'unknown'}`,
          `- transcript: ${s.transcriptPath}`,
        ];
        if (worktree) {
          tooltipLines.push(`- worktree: ${s.worktreePath}`);
          if (s.gitBranch !== undefined) tooltipLines.push(`- branch: ${s.gitBranch}`);
        }
        item.tooltip = new vscode.MarkdownString(tooltipLines.join('\n'));
        item.contextValue = worktree ? 'worktreeSession' : 'session';
        item.command = {
          command: 'vsagent.openChat',
          title: 'Open Chat',
          arguments: [s.sessionId],
        };
        return item;
      }
    }
  }
}
