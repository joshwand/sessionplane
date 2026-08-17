// Sessions tree: pinned / today groups, projects (by recency), auto-archived,
// and footer rows for projects the current filter hides. The shaping rules live
// in tree-model.ts; this file only renders them as TreeItems.
//
// Nothing registers this provider any more — the sessions view is a webview,
// and only the scope constants below are still imported from here. The file
// and its tests stand until the stage that deletes them.

import * as vscode from 'vscode';

import type { Session, SessionStatus, TaskState } from '@vsagent/protocol';

import {
  DEFAULT_SCOPE,
  SCOPE_LABELS,
  buildSessionTree,
  composeSessionDescription,
  composeTaskDescription,
  composeTaskLabel,
  hasTaskRows,
  isWorktreeSession,
  otherProjectDescription,
  projectDescription,
  sessionTaskRows,
  type SessionScope,
  type StandaloneGroupId,
  type TreeNode,
} from './tree-model.js';

export {
  createRefreshTicker,
  createVisibilityCatchUp,
  isWorktreeSession,
  SCOPE_LABELS,
  SESSION_SCOPES,
  TREE_REFRESH_INTERVAL_MS,
} from './tree-model.js';
export type { SessionScope, TreeNode } from './tree-model.js';

const STATUS_ICONS: Record<SessionStatus, vscode.ThemeIcon> = {
  running: new vscode.ThemeIcon('sync~spin', new vscode.ThemeColor('charts.blue')),
  'needs-input': new vscode.ThemeIcon('report', new vscode.ThemeColor('charts.yellow')),
  idle: new vscode.ThemeIcon('circle-large-outline', new vscode.ThemeColor('charts.green')),
  done: new vscode.ThemeIcon('check', new vscode.ThemeColor('disabledForeground')),
  error: new vscode.ThemeIcon('error', new vscode.ThemeColor('charts.red')),
  unknown: new vscode.ThemeIcon('circle-slash', new vscode.ThemeColor('disabledForeground')),
};

const TASK_ICONS: Record<TaskState, vscode.ThemeIcon> = {
  running: new vscode.ThemeIcon('sync~spin', new vscode.ThemeColor('charts.blue')),
  ok: new vscode.ThemeIcon('check', new vscode.ThemeColor('disabledForeground')),
  error: new vscode.ThemeIcon('error', new vscode.ThemeColor('charts.red')),
  stopped: new vscode.ThemeIcon('debug-stop', new vscode.ThemeColor('disabledForeground')),
};

/** Icon for a task whose state this build does not know, from a newer daemon. */
const UNKNOWN_TASK_ICON = new vscode.ThemeIcon(
  'circle-slash',
  new vscode.ThemeColor('disabledForeground'),
);

const GROUP_ICONS: Record<StandaloneGroupId, vscode.ThemeIcon> = {
  pinned: new vscode.ThemeIcon('pinned'),
  today: new vscode.ThemeIcon('calendar'),
  archived: new vscode.ThemeIcon('archive', new vscode.ThemeColor('disabledForeground')),
};

/** Icon for a project whose sessions the current filter hides. */
const OTHER_PROJECT_ICON = new vscode.ThemeIcon(
  'folder',
  new vscode.ThemeColor('disabledForeground'),
);

export class SessionsTreeProvider implements vscode.TreeDataProvider<TreeNode> {
  private readonly changeEmitter = new vscode.EventEmitter<TreeNode | undefined>();
  readonly onDidChangeTreeData = this.changeEmitter.event;

  private sessions: Session[] = [];
  private message: string | undefined = 'Connecting to daemon…';
  private pinnedSessionIds: string[] = [];
  private scope: SessionScope = DEFAULT_SCOPE;

  setSessions(sessions: Session[]): void {
    this.sessions = sessions;
    this.message = undefined;
    this.changeEmitter.fire(undefined);
  }

  /**
   * Re-render the rows already held, with no daemon round-trip, so the elapsed
   * and relative times in descriptions advance while nothing else happens. Item
   * ids are stable, so VS Code keeps collapse state across the re-render.
   */
  refreshView(): void {
    if (this.message !== undefined || this.sessions.length === 0) return;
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

  setPinnedSessionIds(ids: readonly string[]): void {
    this.pinnedSessionIds = [...ids];
    this.changeEmitter.fire(undefined);
  }

  isPinned(sessionId: string): boolean {
    return this.pinnedSessionIds.includes(sessionId);
  }

  setScope(scope: SessionScope): void {
    this.scope = scope;
    this.changeEmitter.fire(undefined);
  }

  getScope(): SessionScope {
    return this.scope;
  }

  getChildren(element?: TreeNode): TreeNode[] {
    if (element === undefined) {
      if (this.message !== undefined) return [{ kind: 'message', text: this.message }];
      return buildSessionTree({
        sessions: this.sessions,
        pinnedSessionIds: this.pinnedSessionIds,
        scope: this.scope,
        workspaceRoots: (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath),
      });
    }
    if (element.kind === 'project') {
      return element.sessions.map((session) => ({
        kind: 'session' as const,
        session,
        groupId: element.project.rootPath,
        pinned: this.isPinned(session.sessionId),
      }));
    }
    if (element.kind === 'group') {
      return element.sessions.map((session) => ({
        kind: 'session' as const,
        session,
        groupId: element.id,
        pinned: this.isPinned(session.sessionId),
      }));
    }
    if (element.kind === 'session') {
      return sessionTaskRows(element.session).map((task) => ({
        kind: 'task' as const,
        task,
        session: element.session,
        groupId: element.groupId,
      }));
    }
    return [];
  }

  getTreeItem(element: TreeNode): vscode.TreeItem {
    switch (element.kind) {
      case 'message': {
        return new vscode.TreeItem(element.text);
      }
      case 'group': {
        const item = new vscode.TreeItem(
          element.label,
          element.expanded
            ? vscode.TreeItemCollapsibleState.Expanded
            : vscode.TreeItemCollapsibleState.Collapsed,
        );
        item.id = `group:${element.id}`;
        item.description = element.description;
        item.iconPath = GROUP_ICONS[element.id];
        item.contextValue = `group.${element.id}`;
        return item;
      }
      case 'project': {
        const item = new vscode.TreeItem(
          element.project.name,
          vscode.TreeItemCollapsibleState.Collapsed,
        );
        item.id = `project:${element.project.rootPath}`;
        item.description = projectDescription(element);
        item.tooltip = element.project.rootPath;
        item.iconPath = vscode.ThemeIcon.Folder;
        item.contextValue = 'project';
        return item;
      }
      case 'other-project': {
        const item = new vscode.TreeItem(
          element.project.name,
          vscode.TreeItemCollapsibleState.None,
        );
        item.id = `other:${element.project.rootPath}`;
        item.description = otherProjectDescription(element);
        const hidden = element.partlyShown
          ? `${element.hiddenCount} further session(s) of this project, beyond the rows already listed above, hidden`
          : `${element.hiddenCount} session(s) hidden`;
        item.tooltip = `${element.project.rootPath}\n${hidden} by the ${SCOPE_LABELS[this.scope]} filter — select to show all sessions.`;
        item.iconPath = OTHER_PROJECT_ICON;
        item.contextValue = 'otherProject';
        item.command = {
          command: 'vsagent.filterSessions',
          title: 'Show All Sessions',
          arguments: ['all'],
        };
        return item;
      }
      case 'session': {
        const s = element.session;
        // A chevron only when the session reports tasks. A session with no
        // attached runner reports no tasks field at all, which says nothing
        // about whether it has any, so it gets no chevron rather than an
        // expansion that would open onto an empty list.
        const item = new vscode.TreeItem(
          s.title,
          hasTaskRows(s)
            ? vscode.TreeItemCollapsibleState.Collapsed
            : vscode.TreeItemCollapsibleState.None,
        );
        // Today lists a session that its project group also lists, so the id
        // has to carry the group it is rendered under.
        item.id = `${element.groupId}/${s.sessionId}`;
        const worktree = isWorktreeSession(s);
        item.description = composeSessionDescription(s);
        item.iconPath = STATUS_ICONS[s.status];
        const tooltipLines = [
          `**${s.title}**`,
          '',
          `- status: ${s.status}`,
          `- session: \`${s.sessionId}\``,
          `- model: ${s.model ?? 'unknown'}`,
          `- transcript: ${s.transcriptPath}`,
        ];
        if (s.activity !== undefined) tooltipLines.push(`- activity: ${s.activity.summary}`);
        if (s.diffStat !== undefined) {
          const d = s.diffStat;
          tooltipLines.push(`- edits: +${d.added} -${d.removed} in ${d.files} file(s)`);
        }
        if (s.turnCount !== undefined) {
          const replies =
            s.assistantTurnCount === undefined ? '' : `, ${s.assistantTurnCount} replies`;
          tooltipLines.push(`- turns: ${s.turnCount}${replies}`);
        }
        if (worktree) {
          tooltipLines.push(`- worktree: ${s.worktreePath}`);
          if (s.gitBranch !== undefined) tooltipLines.push(`- branch: ${s.gitBranch}`);
        }
        if (element.pinned) tooltipLines.push('- pinned');
        item.tooltip = new vscode.MarkdownString(tooltipLines.join('\n'));
        // contextValue is "<base>.<pin state>": menus match the base with a
        // prefix regex and the pin state with a suffix one.
        item.contextValue = `${worktree ? 'worktreeSession' : 'session'}.${
          element.pinned ? 'pinned' : 'unpinned'
        }`;
        item.command = {
          command: 'vsagent.openChat',
          title: 'Open Chat',
          arguments: [s.sessionId],
        };
        return item;
      }
      case 'task': {
        const t = element.task;
        const item = new vscode.TreeItem(
          composeTaskLabel(t),
          vscode.TreeItemCollapsibleState.None,
        );
        // The parent session id is part of the id for the same reason the
        // session row carries its group: Today renders a second copy of the
        // session, and each copy's tasks expand on their own.
        item.id = `${element.groupId}/${element.session.sessionId}/task:${t.taskId}`;
        item.description = composeTaskDescription(t);
        item.iconPath = TASK_ICONS[t.state] ?? UNKNOWN_TASK_ICON;
        const tooltipLines = [
          `**${t.label}**`,
          '',
          `- kind: ${t.kind}`,
          `- state: ${t.state}`,
          `- task: \`${t.taskId}\``,
        ];
        if (t.agentType !== undefined) tooltipLines.push(`- agent: ${t.agentType}`);
        if (t.detail !== undefined) tooltipLines.push(`- doing: ${t.detail}`);
        if (t.lastToolName !== undefined) tooltipLines.push(`- last tool: ${t.lastToolName}`);
        if (t.startedAt !== undefined) tooltipLines.push(`- started: ${t.startedAt}`);
        item.tooltip = new vscode.MarkdownString(tooltipLines.join('\n'));
        item.contextValue = `task.${t.kind}`;
        // Task rows have no actions of their own here; opening the chat is
        // where a task can be followed, cancelled, or read.
        item.command = {
          command: 'vsagent.openChat',
          title: 'Open Chat',
          arguments: [element.session.sessionId],
        };
        return item;
      }
    }
  }
}
