import { codexStatusNotifier, type CodexStatus } from './codex-status.js';
import {
  CopilotInferenceService,
  CopilotDaemonNotConnectedError,
  CopilotRepairError,
  GITHUB_AUTH_PROVIDER_ID,
  GITHUB_AUTH_SCOPES,
  COPILOT_ENABLED_KEY,
  COPILOT_TOKEN_SOURCE_KEY,
  copilotDaemonEnv,
  missingCopilotProfileRepair,
  setWorkspaceTrustReader,
} from './copilot-inference.js';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';

import * as vscode from 'vscode';

import { RpcErrorCodes } from '@sessionplane/protocol';
import type { AgentProvider, ProviderProfile, Session } from '@sessionplane/protocol';
import { SCOPE_LABELS, SESSION_SCOPES, type SessionScope } from '@sessionplane/session-view';

import { pickAgentAndProfile, resolvePickedProfile, resolveConfiguredSessionPick } from './agent-profile-picker.js';
import { ChatPanels, type SetProfileResolution } from './chat-panel.js';
import { buildComposerProfileOptions } from './composer-profiles.js';
import { importLegacySettingsInHost } from './legacy-settings-host.js';
import { DaemonClient, DaemonRpcError, type VersionSkew } from './daemon-client.js';
import {
  clearEnvironmentSecret,
  resolveProfileEnvironment,
  resolveSessionEnvironment,
  setEnvironmentSecret,
} from './environment-settings.js';
import { FILE_HISTORY_SCHEME, FileHistoryContentProvider } from './file-history-diff.js';
import { CONFIG_SECTION, resolveSessionDefaults } from './preferences.js';
import {
  profileEnvironmentSecretReferences,
  disabledProfileSelectionError,
  workspaceDefinesNoProfiles,
  resolveProfileDefinitions,
  resolveProfilePreferences,
} from './profile-preferences.js';
import {
  clearProfileSecret,
  profileCredentialStatus,
  resolveProfileCredential,
  setProfileSecret,
  profileCredentialVar,
} from './profile-secrets.js';
import { SessionProfiles } from './session-profiles.js';
import { SettingsPanel, VsCodeSettingsStorage } from './settings-panel.js';
import { SettingsService } from './settings-service.js';
import {
  SIDEBAR_VIEW_ID,
  SidebarViewProvider,
  groupCommandTarget,
  resolveRowSession,
  rowCommandTarget,
  rowFolderPath,
  unreadIdsTarget,
} from './sidebar-view.js';
import { stopTaskFailureMessage } from './task-errors.js';
import { SHORT_HEAD_LENGTH, WORKTREE_PREF_KEY, pickSessionLocation, type WorktreePrefs } from './worktree-picker.js';

/** Register every creation entry point against the same scoped launch flow. */
export function registerNewSessionCommands(
  createSession: (projectPath?: string, pickAnotherWorkspace?: boolean, providerMode?: 'default' | 'explicit') => Promise<void>,
  register: (command: string, callback: (...args: any[]) => unknown) => vscode.Disposable = vscode.commands.registerCommand,
): vscode.Disposable[] {
  return [
    register('sessionplane.newSession', () => createSession()),
    register('sessionplane.newSessionWithProvider', () => createSession(undefined, false, 'explicit')),
    register('sessionplane.newSessionInAnotherWorkspace', () => createSession(undefined, true)),
    register('sessionplane.newSessionInProject', (argument: unknown) => {
      const { projectPath } = rowCommandTarget(argument);
      if (projectPath === undefined) return Promise.resolve();
      return createSession(projectPath);
    }),
  ];
}

/** globalState key: session ids the user pinned to the top of the tree. */
const PINNED_SESSIONS_KEY = 'sessionplane.pinnedSessions';

/** globalState key: session ids the user manually archived. */
const ARCHIVED_SESSIONS_KEY = 'sessionplane.archivedSessions';

/**
 * globalState key: session ids the user manually exempted from auto-archive.
 * Filed separately from a plain "not archived" so the auto-archive heuristic
 * does not re-archive a session the user deliberately pulled back out.
 */
const UNARCHIVED_SESSIONS_KEY = 'sessionplane.unarchivedSessions';

/**
 * VS Code's own commands for the two things a row's folder can be handed to.
 * Both are built in, so the sidebar asks the editor to do them rather than
 * shelling out to `open`/`explorer` and having to answer for the platform
 * itself.
 */
const REVEAL_IN_OS_COMMAND = 'revealFileInOS';
const OPEN_FOLDER_COMMAND = 'vscode.openFolder';

/** Session states that a daemon restart would interrupt. */
const MID_TURN_STATUSES: ReadonlySet<Session['status']> = new Set<Session['status']>(['running', 'needs-input']);

/** Shown for a running daemon that predates build stamping. */
const UNSTAMPED_BUILD_LABEL = 'unknown build';

/** Quick-pick hint for each filter scope. */
const SCOPE_DESCRIPTIONS: Record<SessionScope, string> = {
  active: 'running, waiting on you, or live and idle',
  today: 'sessions last active today',
  workspace: 'sessions under an open workspace folder',
  all: 'every session the daemon knows about',
};

/** Human-readable text for a caught error: the message for Error instances, String() otherwise. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * True when the daemon reports BranchNotMerged: the worktree was removed but
 * the branch has unmerged commits, and branch deletion cannot be forced.
 */
function isBranchNotMerged(error: unknown): boolean {
  return error instanceof DaemonRpcError && error.code === RpcErrorCodes.BranchNotMerged;
}

let client: DaemonClient | undefined;
let panels: ChatPanels | undefined;

/** The push side of the state controller: what it needs from the sidebar view. */
type SessionStateView = Pick<SidebarViewProvider, 'setPinnedSessionIds' | 'setArchivedSessionIds'>;

/**
 * True when two id lists name different sets of ids. These lists are never
 * read in a particular order and nothing in this file relies on their
 * order, so a set comparison — same size, same members — is the right
 * notion of "changed" here; a plain length check would miss a case where an
 * id was swapped for a different one without changing the count (possible
 * once an id can land on more than one list, which nothing here prevents).
 */
function idSetsDiffer(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return true;
  const bSet = new Set(b);
  return a.some((id) => !bSet.has(id));
}

/**
 * The pin/archive globalState controller: reads and writes the three id
 * lists (pinned, archived, unarchived) and pushes the result to the view.
 * Factored out of `activate` so its state transitions — pinning, archiving
 * and unarchiving (including the unpin an archive causes), and the dead-id
 * pruning both pin and archive run against the session list — can be driven
 * directly in tests, without a daemon connection.
 *
 * `getView` is a getter rather than the view itself because the view's own
 * constructor needs these callbacks before the view object exists; the
 * getter is only called once a command has actually fired, by which point
 * the caller has finished constructing it.
 */
export function createSessionStateController(context: vscode.ExtensionContext, getView: () => SessionStateView) {
  const setPinnedSessions = async (ids: string[]): Promise<void> => {
    await context.globalState.update(PINNED_SESSIONS_KEY, ids);
    getView().setPinnedSessionIds(ids);
  };
  /** Add or drop one pin, leaving the rest of the list as it was. */
  const setPinned = async (sessionId: string, pinned: boolean): Promise<void> => {
    const current = context.globalState.get<string[]>(PINNED_SESSIONS_KEY, []);
    if (pinned === current.includes(sessionId)) return;
    await setPinnedSessions(pinned ? [...current, sessionId] : current.filter((id) => id !== sessionId));
  };
  /** Persist both archive lists and push them to the view, mirroring setPinnedSessions. */
  const setArchivedSessions = async (archivedIds: string[], unarchivedIds: string[]): Promise<void> => {
    await context.globalState.update(ARCHIVED_SESSIONS_KEY, archivedIds);
    await context.globalState.update(UNARCHIVED_SESSIONS_KEY, unarchivedIds);
    getView().setArchivedSessionIds(archivedIds, unarchivedIds);
  };
  /**
   * Add or drop one archive mark. Archiving moves the id onto the archived
   * list and off the unarchived one (and vice versa for unarchiving), and
   * archiving a pinned session also unpins it — through the existing pinned
   * setter, so the view is pushed for that change too.
   */
  const setArchived = async (sessionId: string, archived: boolean): Promise<void> => {
    const currentArchived = context.globalState.get<string[]>(ARCHIVED_SESSIONS_KEY, []);
    const currentUnarchived = context.globalState.get<string[]>(UNARCHIVED_SESSIONS_KEY, []);
    // Idempotence has to check both lists, not just membership in the one
    // named by `archived`: a session can read as archived in the merged tree
    // (via the auto-archive heuristic) while absent from ARCHIVED_SESSIONS_KEY,
    // so unarchiving it must still write the exemption even though it was
    // never on the manual archived list.
    const isNoOp = archived
      ? currentArchived.includes(sessionId) && !currentUnarchived.includes(sessionId)
      : !currentArchived.includes(sessionId) && currentUnarchived.includes(sessionId);
    if (isNoOp) return;
    // Nothing stops a session id from ending up on both lists (the isNoOp
    // check above only guards against a session already fully settled on
    // its target list), so add via a set rather than a bare spread to avoid
    // pushing a duplicate onto whichever list gains the id.
    const nextArchived = archived
      ? [...new Set([...currentArchived, sessionId])]
      : currentArchived.filter((id) => id !== sessionId);
    const nextUnarchived = archived
      ? currentUnarchived.filter((id) => id !== sessionId)
      : [...new Set([...currentUnarchived, sessionId])];
    await setArchivedSessions(nextArchived, nextUnarchived);
    if (archived) await setPinned(sessionId, false);
  };
  /**
   * Archive every id in `sessionIds` in one pass: one read of each of the
   * three lists, one write to each list that actually changes, and one view
   * push per list that changes — rather than the single-session `setArchived`
   * looped once per id, which would read and write globalState, and push the
   * view, N times over and could each read a state the previous iteration's
   * write had not settled into view yet. Semantics match the single-session
   * path: every id lands on the archived list and off the unarchived one
   * (clearing any exemption), and any of them that were pinned are unpinned
   * through the existing bulk pin setter.
   */
  const archiveMany = async (sessionIds: readonly string[]): Promise<void> => {
    if (sessionIds.length === 0) return;
    const idSet = new Set(sessionIds);
    const currentArchived = context.globalState.get<string[]>(ARCHIVED_SESSIONS_KEY, []);
    const currentUnarchived = context.globalState.get<string[]>(UNARCHIVED_SESSIONS_KEY, []);
    const currentPinned = context.globalState.get<string[]>(PINNED_SESSIONS_KEY, []);
    const nextArchived = [...new Set([...currentArchived, ...sessionIds])];
    const nextUnarchived = currentUnarchived.filter((id) => !idSet.has(id));
    const nextPinned = currentPinned.filter((id) => !idSet.has(id));
    const archiveListsChanged =
      idSetsDiffer(nextArchived, currentArchived) || idSetsDiffer(nextUnarchived, currentUnarchived);
    if (archiveListsChanged) await setArchivedSessions(nextArchived, nextUnarchived);
    if (nextPinned.length !== currentPinned.length) await setPinnedSessions(nextPinned);
  };
  /**
   * Drop a session's archive-related ids on removal, without moving it onto
   * the other list the way setArchived would — the session is gone, so
   * neither list should still name it.
   */
  const dropArchived = async (sessionId: string): Promise<void> => {
    const archived = context.globalState.get<string[]>(ARCHIVED_SESSIONS_KEY, []);
    const unarchived = context.globalState.get<string[]>(UNARCHIVED_SESSIONS_KEY, []);
    const nextArchived = archived.filter((id) => id !== sessionId);
    const nextUnarchived = unarchived.filter((id) => id !== sessionId);
    if (nextArchived.length === archived.length && nextUnarchived.length === unarchived.length) return;
    await setArchivedSessions(nextArchived, nextUnarchived);
  };
  /**
   * Push the initial state — whatever globalState already holds — to a
   * freshly resolved view.
   */
  const pushInitial = (): void => {
    getView().setPinnedSessionIds(context.globalState.get<string[]>(PINNED_SESSIONS_KEY, []));
    getView().setArchivedSessionIds(
      context.globalState.get<string[]>(ARCHIVED_SESSIONS_KEY, []),
      context.globalState.get<string[]>(UNARCHIVED_SESSIONS_KEY, []),
    );
  };
  /**
   * Drop ids from all three lists that no longer name a session in `sessions`.
   * `sessions.list` is the existence check: a pin or archive mark for a
   * session that is gone (transcript removed) would otherwise sit in
   * globalState forever.
   */
  const pruneAgainst = async (sessions: { sessionId: string }[]): Promise<void> => {
    const pinned = context.globalState.get<string[]>(PINNED_SESSIONS_KEY, []);
    const livePinned = pinned.filter((id) => sessions.some((s) => s.sessionId === id));
    if (livePinned.length !== pinned.length) await setPinnedSessions(livePinned);

    const archived = context.globalState.get<string[]>(ARCHIVED_SESSIONS_KEY, []);
    const unarchived = context.globalState.get<string[]>(UNARCHIVED_SESSIONS_KEY, []);
    const liveArchived = archived.filter((id) => sessions.some((s) => s.sessionId === id));
    const liveUnarchived = unarchived.filter((id) => sessions.some((s) => s.sessionId === id));
    if (liveArchived.length !== archived.length || liveUnarchived.length !== unarchived.length) {
      await setArchivedSessions(liveArchived, liveUnarchived);
    }
  };
  return {
    setPinned,
    setPinnedSessions,
    setArchived,
    setArchivedSessions,
    archiveMany,
    dropArchived,
    pushInitial,
    pruneAgainst,
  };
}

/**
 * Confirms with the user, then archives a whole project group's worth of
 * sessions through the bulk method. The confirmation is injected rather than
 * read from `vscode.window` directly, so the gate — and the no-op a
 * dismissal leaves behind — can be driven in a test without an extension
 * host. Always confirms: this is a bulk action with no undo, and the
 * simplest correct behaviour is to ask every time rather than pick a count
 * below which it does not.
 */
export async function archiveGroupWithConfirm(
  sessionState: Pick<ReturnType<typeof createSessionStateController>, 'archiveMany'>,
  confirm: (projectName: string, count: number) => Promise<boolean>,
  projectName: string,
  sessionIds: readonly string[],
): Promise<void> {
  if (sessionIds.length === 0) return;
  const proceed = await confirm(projectName, sessionIds.length);
  if (!proceed) return;
  await sessionState.archiveMany(sessionIds);
}

/** The button an archive-group confirmation offers, and what a press of it answers with. */
const ARCHIVE_GROUP_CONFIRM_LABEL = 'Archive';

/**
 * The modal `archiveGroupWithConfirm` asks through in the real extension
 * host: a warning naming the project and the exact session count, answered
 * only by the one button or by dismissal.
 */
async function confirmArchiveGroup(projectName: string, count: number): Promise<boolean> {
  const noun = count === 1 ? 'session' : 'sessions';
  const choice = await vscode.window.showWarningMessage(
    `Archive ${count} ${noun} in ${projectName}?`,
    { modal: true },
    ARCHIVE_GROUP_CONFIRM_LABEL,
  );
  return choice === ARCHIVE_GROUP_CONFIRM_LABEL;
}

/**
 * Offers to restart a daemon left over from an earlier build. Restarting kills
 * live turns, so sessions mid-turn get a blunter prompt — but the choice stays
 * the user's: this is a dev tool and the stale daemon is usually the problem.
 */
async function offerDaemonRestart(
  skew: VersionSkew,
  daemon: DaemonClient,
  log: (message: string) => void,
): Promise<void> {
  const running = skew.runningBuildId ?? UNSTAMPED_BUILD_LABEL;
  let midTurn: Session[] = [];
  try {
    const sessions = await daemon.call('sessions.list', {});
    midTurn = sessions.filter((s) => s.liveness === 'attached' && MID_TURN_STATUSES.has(s.status));
  } catch (error) {
    log(`could not check for mid-turn sessions: ${errorMessage(error)}`);
  }

  const RESTART = 'Restart';
  const RESTART_ANYWAY = 'Restart anyway';
  const LATER = 'Not now';
  const action =
    midTurn.length > 0
      ? await vscode.window.showWarningMessage(
          `SessionPlane daemon is running an older build (${running}; installed ${skew.expectedBuildId}). ` +
            `${midTurn.length} session(s) are mid-turn — restarting interrupts the current turn. ` +
            'Transcripts are preserved and sessions can be resumed.',
          { modal: false },
          RESTART_ANYWAY,
          LATER,
        )
      : await vscode.window.showWarningMessage(
          `SessionPlane daemon is running an older build (${running}; installed ${skew.expectedBuildId}). Restart it?`,
          RESTART,
          LATER,
        );
  if (action !== RESTART && action !== RESTART_ANYWAY) return;

  await restartDaemonAfterConfirmation(daemon, log, action === RESTART_ANYWAY);
}

/**
 * Restarts after the caller has either established the daemon is idle or the
 * user has accepted the interruption. A daemon can still become busy between
 * those two operations, so the refusal is handled here for both restart entry
 * points.
 */
async function restartDaemonAfterConfirmation(
  daemon: Pick<DaemonClient, 'restartDaemon'>,
  log: (message: string) => void,
  force = false,
): Promise<void> {
  const RESTART_ANYWAY = 'Restart anyway';
  const LATER = 'Not now';
  try {
    await daemon.restartDaemon(force);
    void vscode.window.showInformationMessage('SessionPlane daemon restarted on the current build.');
  } catch (error) {
    if (!force && error instanceof DaemonRpcError && error.code === RpcErrorCodes.DaemonBusy) {
      // A turn started between the session check and the shutdown request.
      const retry = await vscode.window.showWarningMessage(
        'The daemon started a turn while restarting; restarting now interrupts it.',
        RESTART_ANYWAY,
        LATER,
      );
      if (retry !== RESTART_ANYWAY) return;
      try {
        await daemon.restartDaemon(true);
        void vscode.window.showInformationMessage('SessionPlane daemon restarted on the current build.');
        return;
      } catch (forced) {
        log(`daemon restart failed: ${errorMessage(forced)}`);
      }
    } else {
      log(`daemon restart failed: ${errorMessage(error)}`);
    }
    void vscode.window.showErrorMessage('SessionPlane: daemon restart failed — see the SessionPlane output.');
  }
}

/**
 * Implements the palette restart command. Idle daemons restart immediately;
 * a live turn gets a chance to cancel before it is interrupted.
 */
export async function restartDaemonFromCommand(
  daemon: Pick<DaemonClient, 'call' | 'restartDaemon'>,
  log: (message: string) => void,
): Promise<void> {
  let midTurn: Session[] = [];
  try {
    const sessions = await daemon.call('sessions.list', {});
    midTurn = sessions.filter((session) => session.liveness === 'attached' && MID_TURN_STATUSES.has(session.status));
  } catch (error) {
    // The shutdown RPC is still the authority on whether it is safe to
    // restart. Let it decide if the session listing was temporarily unavailable.
    log(`could not check for mid-turn sessions: ${errorMessage(error)}`);
  }

  if (midTurn.length === 0) {
    await restartDaemonAfterConfirmation(daemon, log);
    return;
  }

  const action = await vscode.window.showWarningMessage(
    `${midTurn.length} session(s) are mid-turn — restarting interrupts the current turn. ` +
      'Transcripts are preserved and sessions can be resumed.',
    { modal: false },
    'Restart anyway',
    'Not now',
  );
  if (action !== 'Restart anyway') return;
  await restartDaemonAfterConfirmation(daemon, log, true);
}

function findDaemonScript(context: vscode.ExtensionContext): string | undefined {
  const candidates = [
    context.asAbsolutePath(join('dist', 'daemon.mjs')),
    // Monorepo dev layout: sibling daemon package.
    context.asAbsolutePath(join('..', 'daemon', 'dist', 'daemon.js')),
  ];
  return candidates.find((p) => existsSync(p));
}

// Returns the context so the smoke suite (src/test/suite.ts) can reach the
// real extension-host SecretStorage; the host ignores the return value.
export function activate(context: vscode.ExtensionContext): vscode.ExtensionContext {
  const output = vscode.window.createOutputChannel('SessionPlane');
  // Copies settings saved under the former `vsagent.*` names; never blocks or fails activation.
  void importLegacySettingsInHost(context, (line) => output.appendLine(line));
  const settingsPanel = new SettingsPanel(context, new SettingsService(new VsCodeSettingsStorage(), context.secrets, process.env, { request: (method, params) => { if (!client) return Promise.reject(new Error('Daemon unavailable')); return client.call(method, params); } }));
  const sessionProfiles = new SessionProfiles(context.globalState);
  // Declared before the view so its handlers can call it; the view only calls
  // them once the user has clicked something, long after this runs. The
  // getter is resolved lazily, once sessionsView below has been assigned.
  const sessionState = createSessionStateController(context, () => sessionsView);
  const sessionsView = new SidebarViewProvider(context, {
    openSession: (sessionId, jump, soft) => {
      // A jump target has nowhere to ride on the palette-visible openChat
      // command's plain sessionId argument, so it goes straight to the panel
      // manager — the same way openSubagent below already bypasses commands
      // for addressing that a bare sessionId cannot carry.
      if (jump !== undefined) {
        void panels?.open(sessionId, jump);
        return;
      }
      if (soft === true) {
        void panels?.openSoft(sessionId);
        return;
      }
      void vscode.commands.executeCommand('sessionplane.openChat', sessionId);
    },
    setPinned: (sessionId, pinned) => {
      void sessionState.setPinned(sessionId, pinned);
    },
    setArchived: (sessionId, archived) => {
      void sessionState.setArchived(sessionId, archived);
    },
    setRead: (sessionIds, read) => {
      void markSessionsRead(client, sessionIds, read, (m) => output.appendLine(m));
    },
    archiveGroup: (projectName, sessionIds) => {
      void archiveGroupWithConfirm(sessionState, confirmArchiveGroup, projectName, sessionIds);
    },
    stopTask: (sessionId, taskId) => {
      void stopSessionTask(
        sessionId,
        taskId,
        (m) => output.appendLine(m),
        (message) => sessionsView.taskStopFailed(sessionId, taskId, message),
      );
    },
    openSubagent: (sessionId, ref) => {
      void panels?.openSubagent(sessionId, ref);
    },
    searchTranscripts: async (params) => {
      if (client === undefined || !client.connected) {
        throw new Error('not connected to the SessionPlane daemon');
      }
      return client.call('sessions.search', params);
    },
  });
  sessionState.pushInitial();
  // retainContextWhenHidden belongs to the registration for a view, not to the
  // webview options: without it the view is disposed and re-resolved every
  // time the activity bar moves away from it.
  const viewRegistration = vscode.window.registerWebviewViewProvider(SIDEBAR_VIEW_ID, sessionsView, {
    webviewOptions: { retainContextWhenHidden: true },
  });
  // No refresh ticker here. Rows carry elapsed times ("waiting 4m", "3h") and
  // the daemon only speaks when something happens, so something has to move
  // the clock; the webview view reads its own clock on a timer of its own,
  // which the native tree could not do. That timer is subject to the throttling
  // a hidden webview gets, so the view also re-reads the clock on its own
  // visibility event and on any message the host sends — including the one
  // re-push made on re-show, wired where the view is resolved.
  context.subscriptions.push(viewRegistration, sessionsView, output, settingsPanel);
  // Settings persists through VS Code configuration and SecretStorage; it is
  // useful even while a development build has no daemon bundle yet.
  context.subscriptions.push(vscode.commands.registerCommand('sessionplane.openSettings', () => settingsPanel.show()));

  const daemonScriptPath = findDaemonScript(context);
  if (daemonScriptPath === undefined) {
    sessionsView.setMessage('daemon bundle missing — run pnpm build');
    output.appendLine('no daemon.js found; built the daemon package?');
    return context;
  }

  const notifyCodexStatus = codexStatusNotifier((message) => { void vscode.window.showWarningMessage(message); });
  let authWarned = false;
  /**
   * Claude Code's auth state, from either the status poll or the daemon's own
   * daemon.status event. Warned once per transition into the failed state, so
   * a re-auth is asked for when it happens rather than at the next refresh.
   */
  const applyDaemonStatus = (status: { authRequired?: boolean; codex?: CodexStatus }): void => {
    notifyCodexStatus(status.codex);
    if (status.authRequired !== true) {
      authWarned = false;
      return;
    }
    if (authWarned) return;
    authWarned = true;
    void vscode.window.showWarningMessage(
      'Claude Code needs re-authentication — background sessions will stall. Run `claude` in a terminal to log in.',
    );
  };
  const refresh = async (): Promise<void> => {
    if (client === undefined || !client.connected) return;
    try {
      const [sessions, status] = await Promise.all([
        client.call('sessions.list', {}),
        client.call('daemon.status', {}),
      ]);
      sessionsView.setSessions(sessions);
      // An unavailable Codex catalog is incomplete, not evidence of deletion.
      if (status.codex === undefined || status.codex.state === 'available') await sessionState.pruneAgainst(sessions);
      applyDaemonStatus(status);
    } catch (error) {
      output.appendLine(`refresh failed: ${String(error)}`);
    }
  };

  setWorkspaceTrustReader(() => vscode.workspace.isTrusted);
  const copilotInference = new CopilotInferenceService({
    config: () => vscode.workspace.getConfiguration(CONFIG_SECTION),
    isTrusted: () => vscode.workspace.isTrusted,
    getSession: async (createIfNone) => {
      const session = await vscode.authentication.getSession(
        GITHUB_AUTH_PROVIDER_ID,
        GITHUB_AUTH_SCOPES,
        createIfNone ? { createIfNone: true } : { silent: true },
      );
      return session === undefined ? undefined : { accessToken: session.accessToken, account: { label: session.account.label } };
    },
    globalState: context.globalState,
    confirmRisk: async (message, acceptLabel) =>
      (await vscode.window.showWarningMessage(message, { modal: true }, acceptLabel)) === acceptLabel,
    setCredential: async (params) => {
      if (client === undefined || !client.connected) throw new CopilotDaemonNotConnectedError();
      return (await client.call('copilotInference.setCredential', params)).status;
    },
    getStatus: async () => {
      if (client === undefined || !client.connected) return undefined;
      return (await client.call('daemon.status', {})).copilotInference;
    },
    log: (m) => output.appendLine(m),
  });
  // Resolves a Copilot repair failure to its message; any other error is rethrown unchanged.
  const copilotRepairText = (error: unknown): string | undefined =>
    error instanceof CopilotRepairError ? error.message : undefined;
  context.subscriptions.push(
    vscode.authentication.onDidChangeSessions((event) => {
      if (event.provider.id === GITHUB_AUTH_PROVIDER_ID) void copilotInference.syncSilently();
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (
        event.affectsConfiguration(`${CONFIG_SECTION}.${COPILOT_ENABLED_KEY}`) ||
        event.affectsConfiguration(`${CONFIG_SECTION}.${COPILOT_TOKEN_SOURCE_KEY}`)
      ) {
        void copilotInference.settingsChanged();
      }
    }),
    vscode.workspace.onDidGrantWorkspaceTrust(() => void copilotInference.syncSilently()),
    vscode.commands.registerCommand('sessionplane.copilotInference.signIn', async () => {
      const problem = await copilotInference.signIn();
      if (problem === undefined) {
        void vscode.window.showInformationMessage('SessionPlane: GitHub Copilot (unofficial) is signed in and available.');
      } else {
        void vscode.window.showWarningMessage(`SessionPlane: ${problem}`);
      }
    }),
  );

  client = new DaemonClient({
    daemonScriptPath,
    spawnEnv: () => copilotDaemonEnv(vscode.workspace.getConfiguration(CONFIG_SECTION)),
    log: (m) => output.appendLine(m),
    onConnectStalled: (error) => {
      sessionsView.setMessage('Could not start daemon — retrying; see SessionPlane output');
      output.appendLine(`daemon connect stalled: ${String(error)}`);
    },
    onStartRefused: (message) => {
      sessionsView.setMessage(message);
      output.appendLine(`daemon start refused: ${message}`);
      void vscode.window.showErrorMessage(message);
    },
    onVersionSkew: (skew) => {
      if (client === undefined) return;
      void offerDaemonRestart(skew, client, (m) => output.appendLine(m));
    },
    onStateChange: (state) => {
      output.appendLine(`daemon: ${state}`);
      if (state === 'connected') {
        void refresh();
        void copilotInference.syncSilently();
        panels?.resubscribeAll();
      } else if (state === 'disconnected') {
        sessionsView.setMessage('Reconnecting to daemon…');
        panels?.workProjectionDisconnected();
      }
    },
    onSequenceGap: () => panels?.workProjectionSequenceGap(),
    onEvent: (method, params) => {
      if (method === 'session.updated') {
        const session = (params as { session: import('@sessionplane/protocol').Session }).session;
        sessionsView.upsert(session);
        panels?.routeSessionUpdate(session);
      } else if (method === 'session.removed') {
        const { sessionId } = params as { sessionId: string };
        sessionsView.remove(sessionId);
        // A pin outlives the session it named otherwise: the reconnect refresh
        // prunes dead pins against sessions.list, but that only runs when the
        // daemon connection comes up, and the daemon has just said this one is
        // gone.
        void sessionState.setPinned(sessionId, false);
        // Same reasoning for the archive lists: a session removed while
        // mid-turn would otherwise leave a stale id behind until the next
        // reconnect refresh.
        void sessionState.dropArchived(sessionId);
      } else if (method === 'copilotInference.credentialNeeded') {
        void copilotInference.syncSilently();
      } else if (method === 'daemon.status') {
        applyDaemonStatus((params as { status: { authRequired?: boolean; codex?: CodexStatus } }).status);
      } else if (method === 'chat.append' || method === 'chat.replace') {
        panels?.routeEvent(
          method,
          params as {
            sessionId: string;
            item: import('@sessionplane/protocol').ChatItem;
          },
        );
      } else if (method === 'chat.delta') {
        panels?.routeDelta(
          params as {
            sessionId: string;
            channel: 'text' | 'thinking';
            textDelta: string;
          },
        );
      } else if (method === 'permission.request') {
        panels?.routePermissionRequest(
          (
            params as {
              request: {
                sessionId: string;
                requestId: string;
                toolName: string;
                input: unknown;
              };
            }
          ).request,
        );
      } else if (method === 'permission.resolved') {
        panels?.routePermissionResolved(params as { sessionId: string; requestId: string });
      } else if (method === 'models.shortlistChanged') {
        const changed = params as { key: import('@sessionplane/protocol').ModelShortlistKey; shortlist: import('@sessionplane/protocol').ModelShortlist };
        panels?.routeModelShortlistChanged(changed.key, changed.shortlist);
        settingsPanel.routeModelShortlistChanged(changed.key, changed.shortlist);
      } else if (method === 'tasks.updated' || method === 'tasks.removed' || method === 'job.updated' || method === 'job.removed') {
        panels?.routeWorkEvent(method, params as {
          node?: import('@sessionplane/protocol').TaskNode;
          ref?: import('@sessionplane/protocol').TaskRef;
          job?: import('@sessionplane/protocol').DetachedJob;
          jobId?: string;
          revision: string;
        });
      }
    },
  });
  /**
   * Resolve launch-only environment overlays against the same scoped config a
   * new session uses. Profile secret references are consumed here and never
   * placed on ProviderProfile, globalState, or the daemon wire format.
   */
  const resolveLaunchEnvironment = async (
    configuration: import('./preferences.js').ConfigurationReader,
    profile: ProviderProfile | undefined,
  ): Promise<{ env?: Record<string, string>; profile?: ProviderProfile }> => {
    const sessionEnvironment = await resolveSessionEnvironment(configuration, context.secrets);
    if (!sessionEnvironment.ok) throw new Error(sessionEnvironment.error);
    if (profile === undefined) return sessionEnvironment.env === undefined ? {} : { env: sessionEnvironment.env };

    const profileEnvironment = await resolveProfileEnvironment(
      profile,
      profileEnvironmentSecretReferences(configuration, profile.id),
      context.secrets,
    );
    if (!profileEnvironment.ok) throw new Error(profileEnvironment.error);
    return {
      ...(sessionEnvironment.env === undefined ? {} : { env: sessionEnvironment.env }),
      profile: profileEnvironment.env === undefined ? profile : { ...profile, env: profileEnvironment.env },
    };
  };

  /**
   * A normal panel has the session's cwd from sessions.subscribe before its
   * composer can act. If it does not, read the daemon's session list instead
   * of silently resolving global/window configuration against the wrong
   * project. Shared by every SessionProfileAccess callback below that needs
   * a resource-scoped configuration.
   */
  const resolveSessionCwd = async (sessionId: string, knownCwd: string | undefined): Promise<string | undefined> => {
    if (knownCwd !== undefined) return knownCwd;
    const sessions = await client!.call('sessions.list', {});
    return sessions.find((session) => session.sessionId === sessionId)?.project.rootPath;
  };

  panels = new ChatPanels(context, client, (m) => output.appendLine(m), {
    resolve: async (sessionId, knownCwd) => {
      const cwd = await resolveSessionCwd(sessionId, knownCwd);
      if (cwd === undefined) {
        throw new Error(`Could not determine the working directory for session ${sessionId}; it cannot be resumed safely.`);
      }
      const configuration = vscode.workspace.getConfiguration(CONFIG_SECTION, vscode.Uri.file(cwd));
      const profileId = sessionProfiles.get(sessionId);
      if (profileId === undefined) return resolveLaunchEnvironment(configuration, undefined);
      const { profiles } = resolveProfileDefinitions(configuration);
      // An invalid settings override retains its shipped preset, matching
      // create-time behavior; only an entirely absent profile blocks resume.
      const profile = profiles.find((candidate) => candidate.id === profileId);
      if (profile === undefined) {
        const repair = missingCopilotProfileRepair(profileId, configuration);
        if (repair !== undefined) throw new CopilotRepairError(repair);
        throw new Error(
          `Session uses provider profile '${profileId}', but that profile is missing. Restore its configuration before resuming.`,
        );
      }
      await copilotInference.prepareLaunch(profile, false);
      const credential = await resolveProfileCredential(context.secrets, profile);
      const launch = await resolveLaunchEnvironment(configuration, profile);
      return {
        ...(launch.profile === undefined ? {} : { profile: launch.profile }),
        ...(credential.secret !== undefined ? { profileSecret: credential.secret } : {}),
        ...(launch.env === undefined ? {} : { env: launch.env }),
      };
    },
    credentialTrusted: (_profile, cwd) =>
      vscode.workspace.isTrusted ||
      workspaceDefinesNoProfiles(
        vscode.workspace.getConfiguration(CONFIG_SECTION, cwd === undefined ? undefined : vscode.Uri.file(cwd)),
      ),
    copy: (sourceSessionId, targetSessionId) =>
      sessionProfiles.copy(sourceSessionId, targetSessionId).then(() => undefined),
    options: async (session, knownCwd) => {
      const cwd = await resolveSessionCwd(session.sessionId, knownCwd);
      // With no resolvable cwd, this degrades to window/user-scoped
      // configuration rather than blocking the composer's model list too;
      // an unresolved cwd is the same "cannot resolve safely" case `resolve`
      // treats as fatal only because a resume launches a real runner.
      const configuration = vscode.workspace.getConfiguration(
        CONFIG_SECTION,
        cwd === undefined ? undefined : vscode.Uri.file(cwd),
      );
      return buildComposerProfileOptions(session, { config: configuration, secrets: context.secrets });
    },
    setProfile: async (sessionId, profileId, provider, knownCwd): Promise<SetProfileResolution> => {
      const cwd = await resolveSessionCwd(sessionId, knownCwd);
      if (cwd === undefined) {
        return { ok: false, error: `Could not determine the working directory for session ${sessionId}.` };
      }
      if (profileId === null) return { ok: true };
      const configuration = vscode.workspace.getConfiguration(CONFIG_SECTION, vscode.Uri.file(cwd));
      const prefs = resolveProfilePreferences(configuration, provider);
      if (prefs.disabledProfileIds.includes(profileId)) {
        return { ok: false, error: disabledProfileSelectionError(profileId) };
      }
      const profile = prefs.profiles.find(
        (candidate) => candidate.id === profileId && candidate.harnesses.includes(provider),
      );
      if (profile === undefined) {
        return {
          ok: false,
          error: `Provider profile '${profileId}' is not available in this project's settings.`,
        };
      }
      try {
        // Fallback resolution is not wired up yet anywhere in the extension
        // (sessions.create does not populate profileFallbacks either; see
        // TASK-31), so a manual switch installs only the chosen profile —
        // no chain — until that lands.
        await copilotInference.prepareLaunch(profile, true);
        const launch = await resolveLaunchEnvironment(configuration, profile);
        const credential = await resolveProfileCredential(context.secrets, profile);
        return {
          ok: true,
          profile: launch.profile ?? profile,
          ...(credential.secret !== undefined ? { profileSecret: credential.secret } : {}),
        };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
    persistProfile: (sessionId, profileId) =>
      profileId === null ? sessionProfiles.delete(sessionId) : sessionProfiles.set(sessionId, profileId),
  });
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(FILE_HISTORY_SCHEME, new FileHistoryContentProvider(client)),
  );
  context.subscriptions.push({ dispose: () => client?.dispose() }, { dispose: () => panels?.disposeAll() });

  /**
   * The new-session flow. A project path given up front — the right-click on a
   * sidebar project row — skips cwd selection and starts in that repo. The
   * normal command prefers the current workspace; the other-workspace command
   * deliberately bypasses it and opens the existing recent-project picker.
   */
  const createSession = async (projectPath?: string, pickAnotherWorkspace = false, providerMode: 'default' | 'explicit' = 'default'): Promise<void> => {
    if (client === undefined || !client.connected) {
      void vscode.window.showWarningMessage('SessionPlane: daemon not connected yet');
      return;
    }
    const rpc = client;
    let cwd = projectPath;
    if (cwd === undefined) {
      if (pickAnotherWorkspace) {
        cwd = await pickSessionCwd(rpc);
      } else {
        const workspacePick = await pickWorkspaceSessionCwd();
        if (workspacePick.kind === 'cancelled') return;
        cwd = workspacePick.kind === 'folder' ? workspacePick.cwd : await pickSessionCwd(rpc);
      }
    }
    if (cwd === undefined) return;
    const location = await pickSessionLocation({
      cwd,
      prefs: context.globalState,
      listWorktrees: async (repoPath) => (await rpc.call('worktrees.list', { repoPath })).worktrees,
    });
    if (location === null) return;
    try {
      // Passing the session's cwd as the resource scope lets folder-level
      // settings apply when that cwd falls inside one of the workspace
      // folders already open in this window, which is the only case VS Code
      // can resolve: getConfiguration finds a folder scope by matching the
      // uri against workspace.workspaceFolders, not by reading arbitrary
      // paths on disk. When the cwd sits outside every open folder, there is
      // no folder to match and resolution falls back to workspace, then
      // user, then the declared default. The target repo's own
      // .vscode/settings.json is deliberately never read off disk on its
      // own account; trusting settings from a repo that was merely cloned,
      // rather than opened and reviewed, is exactly the risk the escalation
      // clamp in resolvePermissionMode exists to contain. Anything left at
      // its default is omitted, which leaves the daemon deferring to the
      // provider exactly as it did before.
      const pickerConfiguration = vscode.workspace.getConfiguration(CONFIG_SECTION, vscode.Uri.file(location.cwd));
      // The cwd is known before the picker opens so a profile credential
      // supplied by this folder's env/envSecrets is recognized there, rather
      // than unnecessarily prompting for an API key from the window scope.
      const picked = await pickAgentAndProfile({
        config: pickerConfiguration,
        secrets: context.secrets,
        showQuickPick: (items, options) => vscode.window.showQuickPick(items, options),
        showInputBox: (options) => vscode.window.showInputBox(options),
        showWarningMessage: (message) => void vscode.window.showWarningMessage(message),
      }, providerMode);
      if (picked === undefined) return;
      // VS Code configuration objects are snapshots. Refresh after the picker
      // closes so disabled/deleted profiles cannot launch through a stale row.
      const configuration = vscode.workspace.getConfiguration(CONFIG_SECTION, vscode.Uri.file(location.cwd));
      const provider = picked.provider;
      const params: {
        cwd: string;
        provider: AgentProvider;
        worktree?: boolean;
        model?: string;
        permissionMode?: string;
        profile?: ProviderProfile;
        profileSecret?: string;
        env?: Record<string, string>;
      } = { cwd: location.cwd, provider };
      if (location.worktree) params.worktree = true;
      const defaults = resolveSessionDefaults(configuration, provider);
      const profilePreferences = resolveProfilePreferences(configuration, provider);
      for (const warning of profilePreferences.warnings) {
        void vscode.window.showWarningMessage(`SessionPlane: ${warning}`);
      }
      // The picker was built against this same cwd-scoped configuration so
      // env/envSecrets can satisfy a credential without a redundant key
      // prompt. Re-resolve anyway: a settings edit between picking and launch
      // must not send the picker's stale profile object to the daemon.
      const resolvedPick = providerMode === 'default' ? resolveConfiguredSessionPick(picked, configuration) : resolvePickedProfile(picked, profilePreferences);
      if (!resolvedPick.ok) {
        void vscode.window.showErrorMessage(
          `SessionPlane: ${resolvedPick.error}; session was not started. ` +
            'Check the configured default or use New Session with Provider to choose another profile.',
        );
        return;
      }
      const selectedProfile = resolvedPick.profile;
      const selectedModel = resolvedPick.model;
      try {
        await copilotInference.prepareLaunch(selectedProfile, true);
      } catch (error) {
        const repair = copilotRepairText(error);
        if (repair === undefined) throw error;
        void vscode.window.showWarningMessage(`SessionPlane: ${repair} The session was not started.`);
        return;
      }
      const launch = await resolveLaunchEnvironment(configuration, selectedProfile);
      if (launch.env !== undefined) params.env = launch.env;
      if (selectedProfile !== undefined) {
        // launch.profile differs only when profile envSecrets supplied a
        // value. That cloned profile is the one the daemon sees; references
        // never leave this extension host.
        params.profile = launch.profile ?? selectedProfile;
        const credential = await resolveProfileCredential(context.secrets, selectedProfile);
        if (credential.secret !== undefined) params.profileSecret = credential.secret;
      }
      if (selectedModel !== undefined) params.model = selectedModel;
      else if (defaults.model !== undefined) params.model = defaults.model;
      if (defaults.permissionMode !== undefined) params.permissionMode = defaults.permissionMode;
      if (defaults.clamp !== undefined) {
        void vscode.window.showWarningMessage(
          `SessionPlane: workspace settings asked for permission mode "${defaults.clamp.requested}", ` +
            `which grants more than your user setting "${defaults.clamp.applied}". ` +
            `Started in "${defaults.clamp.applied}" instead.`,
        );
      }
      const { session } = await client.call('sessions.create', params);
      if (selectedProfile !== undefined) {
        try {
          await sessionProfiles.set(session.sessionId, selectedProfile.id);
        } catch (error) {
          output.appendLine(`profile mapping persistence failed for ${session.sessionId}: ${String(error)}`);
          void vscode.window.showWarningMessage(
            'SessionPlane: the session started, but its provider profile could not be persisted for a future restart.',
          );
        }
      }
      sessionsView.upsert(session);
      await panels?.open(session.sessionId);
    } catch (error) {
      void vscode.window.showErrorMessage(`SessionPlane: could not create session: ${String(error)}`);
    }
  };

  context.subscriptions.push(
    ...registerNewSessionCommands(createSession),
    vscode.commands.registerCommand('sessionplane.searchSessions', () => sessionsView.focusSearch()),
    vscode.commands.registerCommand('sessionplane.refreshSessions', () => void refresh()),
    vscode.commands.registerCommand('sessionplane.restartDaemon', async () => {
      if (client === undefined || !client.connected) {
        void vscode.window.showWarningMessage('SessionPlane: daemon not connected yet');
        return;
      }
      await restartDaemonFromCommand(client, (m) => output.appendLine(m));
    }),
    vscode.commands.registerCommand('sessionplane.recentActivity', async () => {
      if (client === undefined || !client.connected) {
        void vscode.window.showWarningMessage('SessionPlane: daemon not connected yet');
        return;
      }
      await showRecentActivityQuickPick(client, sessionsView);
    }),
    vscode.commands.registerCommand('sessionplane.setProviderApiKey', async () => {
      const profile = await pickProviderProfile();
      if (profile === undefined) return;
      const value = await vscode.window.showInputBox({
        password: true,
        ignoreFocusOut: true,
        prompt: `API key for ${profile.displayName}`,
        validateInput: (candidate) => (candidate.trim() === '' ? 'API key cannot be empty' : undefined),
      });
      if (value === undefined) return;
      await setProfileSecret(context.secrets, profile, value);
      void vscode.window.showInformationMessage(`SessionPlane: ${profile.displayName} key stored securely in VS Code.`);
    }),
    vscode.commands.registerCommand('sessionplane.clearProviderApiKey', async () => {
      const profile = await pickProviderProfile();
      if (profile === undefined) return;
      const confirmed = await vscode.window.showWarningMessage(
        `Clear the stored ${profile.displayName} API key?`,
        { modal: true },
        'Clear',
      );
      if (confirmed !== 'Clear') return;
      await clearProfileSecret(context.secrets, profile);
      const status = await profileCredentialStatus(context.secrets, profile);
      void vscode.window.showInformationMessage(`SessionPlane: ${profile.displayName}: ${status.description}.`);
    }),
    vscode.commands.registerCommand('sessionplane.showProviderCredentialSource', async () => {
      const profile = await pickProviderProfile();
      if (profile === undefined) return;
      const status = await profileCredentialStatus(context.secrets, profile);
      void vscode.window.showInformationMessage(`SessionPlane: ${profile.displayName}: ${status.description}.`);
    }),
    vscode.commands.registerCommand('sessionplane.setEnvironmentSecret', async () => {
      const reference = await vscode.window.showInputBox({
        ignoreFocusOut: true,
        prompt: 'Secret reference from sessionplane.envSecrets or providerProfiles.<id>.envSecrets',
        validateInput: (candidate) => (candidate.trim() === '' ? 'Secret reference cannot be empty' : undefined),
      });
      if (reference === undefined) return;
      const value = await vscode.window.showInputBox({
        password: true,
        ignoreFocusOut: true,
        prompt: `Value for environment secret '${reference.trim()}'`,
        validateInput: (candidate) => {
          if (candidate === '') return 'Environment secret cannot be empty';
          return candidate.includes('\0') ? 'Environment secret cannot contain a NUL character' : undefined;
        },
      });
      if (value === undefined) return;
      await setEnvironmentSecret(context.secrets, reference, value);
      void vscode.window.showInformationMessage(`SessionPlane: environment secret '${reference.trim()}' stored securely in VS Code.`);
    }),
    vscode.commands.registerCommand('sessionplane.clearEnvironmentSecret', async () => {
      const reference = await vscode.window.showInputBox({
        ignoreFocusOut: true,
        prompt: 'Environment secret reference to clear',
        validateInput: (candidate) => (candidate.trim() === '' ? 'Secret reference cannot be empty' : undefined),
      });
      if (reference === undefined) return;
      const confirmed = await vscode.window.showWarningMessage(
        `Clear environment secret '${reference.trim()}'?`,
        { modal: true },
        'Clear',
      );
      if (confirmed !== 'Clear') return;
      await clearEnvironmentSecret(context.secrets, reference);
      void vscode.window.showInformationMessage(`SessionPlane: environment secret '${reference.trim()}' cleared.`);
    }),
    vscode.commands.registerCommand('sessionplane.openChat', (sessionId: string) => {
      void panels?.open(sessionId);
    }),
    vscode.commands.registerCommand('sessionplane.attachSelection', () => {
      if (panels === undefined) {
        void vscode.window.showWarningMessage('SessionPlane: daemon not connected yet');
        return;
      }
      panels.attachSelectionToChat();
    }),
    vscode.commands.registerCommand('sessionplane.revealTranscript', async (argument: unknown) => {
      const session = resolveRowSession(sessionsView, argument);
      if (session === undefined) return;
      if (session.transcriptPath === undefined || session.transcriptPath.startsWith('codex:')) {
        void vscode.window.showWarningMessage('SessionPlane: this session has no transcript on disk');
        return;
      }
      const doc = await vscode.workspace.openTextDocument(session.transcriptPath);
      await vscode.window.showTextDocument(doc, { preview: true });
    }),
    vscode.commands.registerCommand('sessionplane.copySessionId', (argument: unknown) => {
      const { sessionId } = rowCommandTarget(argument);
      if (sessionId !== undefined) void vscode.env.clipboard.writeText(sessionId);
    }),
    vscode.commands.registerCommand('sessionplane.worktrees', async (argument: unknown) => {
      const { projectPath } = rowCommandTarget(argument);
      if (projectPath === undefined || client === undefined || !client.connected) return;
      await showWorktreesQuickPick(client, projectPath, refresh);
    }),
    vscode.commands.registerCommand('sessionplane.worktreeMerge', async (argument: unknown) => {
      if (client === undefined || !client.connected) return;
      const session = resolveRowSession(sessionsView, argument);
      if (session === undefined) return;
      if (session.repoRootPath === undefined || session.gitBranch === undefined || session.gitBranch === '') {
        void vscode.window.showWarningMessage('SessionPlane: this session has no worktree branch to merge');
        return;
      }
      const merged = await mergeWorktreeBranch(client, session.repoRootPath, session.gitBranch);
      if (merged) void refresh();
    }),
    vscode.commands.registerCommand('sessionplane.worktreeRemove', async (argument: unknown) => {
      if (client === undefined || !client.connected) return;
      const session = resolveRowSession(sessionsView, argument);
      if (session === undefined) return;
      if (session.repoRootPath === undefined || session.worktreePath === undefined) {
        void vscode.window.showWarningMessage('SessionPlane: this session has no worktree to remove');
        return;
      }
      const removed = await removeWorktree(client, {
        repoPath: session.repoRootPath,
        worktreePath: session.worktreePath,
        branch: session.gitBranch,
        afterMerge: false,
      });
      if (removed) void refresh();
    }),
    vscode.commands.registerCommand('sessionplane.revealInFinder', async (argument: unknown) => {
      const folder = rowFolderPath(sessionsView, argument);
      if (folder === undefined) return;
      await vscode.commands.executeCommand(REVEAL_IN_OS_COMMAND, vscode.Uri.file(folder));
    }),
    vscode.commands.registerCommand('sessionplane.openInNewWindow', async (argument: unknown) => {
      const folder = rowFolderPath(sessionsView, argument);
      if (folder === undefined) return;
      await vscode.commands.executeCommand(OPEN_FOLDER_COMMAND, vscode.Uri.file(folder), {
        forceNewWindow: true,
      });
    }),
    vscode.commands.registerCommand('sessionplane.pinSession', async (argument: unknown) => {
      const { sessionId } = rowCommandTarget(argument);
      if (sessionId === undefined) return;
      await sessionState.setPinned(sessionId, true);
    }),
    vscode.commands.registerCommand('sessionplane.unpinSession', async (argument: unknown) => {
      const { sessionId } = rowCommandTarget(argument);
      if (sessionId === undefined) return;
      await sessionState.setPinned(sessionId, false);
    }),
    vscode.commands.registerCommand('sessionplane.archiveSession', async (argument: unknown) => {
      const { sessionId } = rowCommandTarget(argument);
      if (sessionId === undefined) return;
      await sessionState.setArchived(sessionId, true);
    }),
    vscode.commands.registerCommand('sessionplane.unarchiveSession', async (argument: unknown) => {
      const { sessionId } = rowCommandTarget(argument);
      if (sessionId === undefined) return;
      await sessionState.setArchived(sessionId, false);
    }),
    vscode.commands.registerCommand('sessionplane.markSessionRead', async (argument: unknown) => {
      const { sessionId } = rowCommandTarget(argument);
      if (sessionId === undefined) return;
      await markSessionsRead(client, [sessionId], true, (m) => output.appendLine(m));
    }),
    vscode.commands.registerCommand('sessionplane.markSessionUnread', async (argument: unknown) => {
      const { sessionId } = rowCommandTarget(argument);
      if (sessionId === undefined) return;
      await markSessionsRead(client, [sessionId], false, (m) => output.appendLine(m));
    }),
    vscode.commands.registerCommand('sessionplane.markProjectSessionsRead', async (argument: unknown) => {
      const sessionIds = unreadIdsTarget(argument);
      if (sessionIds.length === 0) return;
      await markSessionsRead(client, sessionIds, true, (m) => output.appendLine(m));
    }),
    vscode.commands.registerCommand('sessionplane.markAllSessionsRead', async () => {
      const sessionIds = sessionsView.unreadSessionIds();
      if (sessionIds.length === 0) return;
      await markSessionsRead(client, sessionIds, true, (m) => output.appendLine(m));
    }),
    vscode.commands.registerCommand('sessionplane.archiveProjectSessions', async (argument: unknown) => {
      const { projectName, sessionIds } = groupCommandTarget(argument);
      if (projectName === undefined || sessionIds.length === 0) return;
      await archiveGroupWithConfirm(sessionState, confirmArchiveGroup, projectName, sessionIds);
    }),
    vscode.commands.registerCommand('sessionplane.filterSessions', async (preset: unknown) => {
      const direct = typeof preset === 'string' ? SESSION_SCOPES.find((scope) => scope === preset) : undefined;
      if (direct !== undefined) {
        await sessionsView.setScope(direct);
        return;
      }
      const current = sessionsView.getScope();
      const picked = await vscode.window.showQuickPick(
        SESSION_SCOPES.map((scope) => ({
          label: SCOPE_LABELS[scope],
          description: scope === current ? 'current' : SCOPE_DESCRIPTIONS[scope],
          scope,
        })),
        { placeHolder: 'Which sessions should the tree show?' },
      );
      if (picked === undefined) return;
      await sessionsView.setScope(picked.scope);
    }),
    vscode.commands.registerCommand('sessionplane.resetWorktreePreference', async () => {
      const prefs = context.globalState.get<WorktreePrefs>(WORKTREE_PREF_KEY, {});
      const paths = Object.keys(prefs);
      if (paths.length === 0) {
        void vscode.window.showInformationMessage('SessionPlane: no stored worktree preferences');
        return;
      }
      const choice = await vscode.window.showQuickPick(
        paths.map((p) => ({
          label: basename(p),
          description: `${prefs[p]} · ${p}`,
          path: p,
        })),
        { placeHolder: 'Clear the worktree preference for which project?' },
      );
      if (choice === undefined) return;
      const next = { ...prefs };
      delete next[choice.path];
      await context.globalState.update(WORKTREE_PREF_KEY, next);
      void vscode.window.showInformationMessage(`SessionPlane: cleared worktree preference for ${choice.label}`);
    }),
  );

  void client.connectWithRetry();
  return context;
}

const RECENT_PROJECT_LIMIT = 15;

/** QuickPick label cap for a recent-activity prompt. */
const HISTORY_LABEL_MAX_CHARS = 80;

/** Said when a stop is asked for before the daemon connection is up. */
const DAEMON_NOT_CONNECTED_MESSAGE = 'daemon not connected yet';

/** Milliseconds per unit for relative-time rendering, below a day. */
/**
 * Stop one delegated task from its row in the sidebar, through the same
 * `sessions.stopTask` the chat panel's task rows call. Success is silent: the
 * substrate settles the task asynchronously and the session update carrying
 * its stopped state is what redraws the row.
 *
 * A refusal is worded by the shared task-error rules and reported twice: as a
 * warning, which is what a user with the sidebar hidden sees, and back to the
 * row that asked, which is what hands its stop control back. The row cannot
 * infer either for itself — nothing else is ever posted about a stop.
 */
/** Asks the daemon to mark sessions read or unread; failures are logged and warned about. */
export async function markSessionsRead(
  daemon: Pick<DaemonClient, 'call' | 'connected'> | undefined,
  sessionIds: string[],
  read: boolean,
  log: (message: string) => void,
): Promise<void> {
  if (daemon === undefined || !daemon.connected) {
    void vscode.window.showWarningMessage(`SessionPlane: ${DAEMON_NOT_CONNECTED_MESSAGE}`);
    return;
  }
  try {
    await daemon.call('sessions.markRead', { sessionIds, read });
  } catch (error) {
    log(`mark ${read ? 'read' : 'unread'} failed for ${sessionIds.length} session(s): ${String(error)}`);
    void vscode.window.showWarningMessage(`SessionPlane: could not mark sessions ${read ? 'read' : 'unread'}: ${String(error)}`);
  }
}

async function stopSessionTask(
  sessionId: string,
  taskId: string,
  log: (message: string) => void,
  onFailure: (message: string) => void,
): Promise<void> {
  const fail = (message: string): void => {
    void vscode.window.showWarningMessage(`SessionPlane: ${message}`);
    onFailure(message);
  };
  if (client === undefined || !client.connected) {
    fail(DAEMON_NOT_CONNECTED_MESSAGE);
    return;
  }
  try {
    await client.call('sessions.stopTask', { sessionId, taskId });
  } catch (error) {
    log(`stop task failed for ${sessionId}/${taskId}: ${String(error)}`);
    fail(stopTaskFailureMessage(error));
  }
}

const TIME_UNITS: { limitMs: number; unitMs: number; suffix: string }[] = [
  { limitMs: 60_000, unitMs: 1_000, suffix: 's ago' },
  { limitMs: 3_600_000, unitMs: 60_000, suffix: 'm ago' },
  { limitMs: 86_400_000, unitMs: 3_600_000, suffix: 'h ago' },
];

/** Unit for anything a day old or older, past every TIME_UNITS limit. */
const DAY_TIME_UNIT = { unitMs: 86_400_000, suffix: 'd ago' };

function relativeTime(iso: string): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '';
  const elapsed = Math.max(0, Date.now() - then);
  for (const { limitMs, unitMs, suffix } of TIME_UNITS) {
    if (elapsed < limitMs) return `${Math.floor(elapsed / unitMs)}${suffix}`;
  }
  return `${Math.floor(elapsed / DAY_TIME_UNIT.unitMs)}${DAY_TIME_UNIT.suffix}`;
}

function truncateLabel(text: string): string {
  const flattened = text.replace(/\s+/g, ' ').trim();
  if (flattened.length <= HISTORY_LABEL_MAX_CHARS) return flattened;
  return `${flattened.slice(0, HISTORY_LABEL_MAX_CHARS)}…`;
}

/**
 * Recent prompts across all projects (from the daemon's history.list), one
 * per session; picking one opens the session's chat panel via the same path
 * as the sessions tree (upsert into the tree, then open the panel).
 */
async function showRecentActivityQuickPick(client: DaemonClient, sessionsView: SidebarViewProvider): Promise<void> {
  let entries;
  try {
    ({ entries } = await client.call('history.list', {}));
  } catch (error) {
    void vscode.window.showErrorMessage(`SessionPlane: could not load recent activity: ${errorMessage(error)}`);
    return;
  }
  if (entries.length === 0) {
    void vscode.window.showInformationMessage('SessionPlane: no recent activity found');
    return;
  }
  const picked = await vscode.window.showQuickPick(
    entries.map((entry) => ({
      label: truncateLabel(entry.display),
      description: relativeTime(entry.timestamp),
      detail: entry.project,
      sessionId: entry.sessionId,
    })),
    { placeHolder: 'Recent Claude prompts across all projects', matchOnDetail: true },
  );
  if (picked === undefined) return;
  try {
    // No sessions.get RPC exists; membership in sessions.list is the
    // existence check, and the found record seeds the tree like the tree's
    // own open path does.
    const sessions = await client.call('sessions.list', {});
    const session = sessions.find((s) => s.sessionId === picked.sessionId);
    if (session === undefined) {
      void vscode.window.showWarningMessage(
        `SessionPlane: session for "${picked.label}" was not found (its transcript may have been removed)`,
      );
      return;
    }
    sessionsView.upsert(session);
    await panels?.open(session.sessionId);
  } catch (error) {
    void vscode.window.showErrorMessage(`SessionPlane: could not open session: ${errorMessage(error)}`);
  }
}

/** Any valid shipped or user-defined profile, for credential-management commands. */
async function pickProviderProfile(): Promise<ProviderProfile | undefined> {
  const { profiles, warnings } = resolveProfileDefinitions(vscode.workspace.getConfiguration(CONFIG_SECTION));
  for (const warning of warnings) {
    void vscode.window.showWarningMessage(`SessionPlane: ${warning}`);
  }
  const choice = await vscode.window.showQuickPick(
    profiles.map((profile) => ({
      label: profile.displayName,
      description: profile.id,
      detail: `${profileCredentialVar(profile)} · ${profile.harnesses.join(', ')}`,
      profile,
    })),
    { placeHolder: 'Provider profile' },
  );
  return choice?.profile;
}

export type WorkspaceSessionCwdPick =
  | { kind: 'folder'; cwd: string }
  | { kind: 'empty' }
  | { kind: 'cancelled' };

interface WorkspaceFolderPickItem extends vscode.QuickPickItem {
  folder: vscode.WorkspaceFolder;
}

/**
 * Pick a cwd from this VS Code window's workspace. An empty window is distinct
 * from cancelling a multi-root choice: only the former may fall through to the
 * recent-project picker.
 */
export async function pickWorkspaceSessionCwd(): Promise<WorkspaceSessionCwdPick> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length === 0) return { kind: 'empty' };
  if (folders.length === 1) return { kind: 'folder', cwd: folders[0]!.uri.fsPath };

  const activeUri = vscode.window.activeTextEditor?.document.uri;
  const activeFolder = activeUri === undefined ? undefined : vscode.workspace.getWorkspaceFolder(activeUri);
  if (activeFolder !== undefined) return { kind: 'folder', cwd: activeFolder.uri.fsPath };

  const choice = await vscode.window.showQuickPick<WorkspaceFolderPickItem>(
    folders.map((folder) => ({ label: folder.name, description: folder.uri.fsPath, folder })),
    { placeHolder: 'Workspace folder for the new session', matchOnDescription: true, ignoreFocusOut: true },
  );
  return choice === undefined
    ? { kind: 'cancelled' }
    : { kind: 'folder', cwd: choice.folder.uri.fsPath };
}

/** Project for a new session in another workspace: recent projects (activity-sorted), or browse anywhere. */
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
    ignoreFocusOut: true,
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

interface RemoveWorktreeArgs {
  repoPath: string;
  worktreePath: string;
  branch?: string | undefined;
  /** After a successful merge the branch is deleted without asking. */
  afterMerge: boolean;
}

/**
 * Confirm and remove a worktree, offering force-remove when the daemon
 * reports uncommitted changes. Returns true when the worktree was removed.
 */
async function removeWorktree(client: DaemonClient, args: RemoveWorktreeArgs): Promise<boolean> {
  const name = basename(args.worktreePath);
  // Attached runners are stopped on remove; surface the live session count.
  let sessionCount = 0;
  try {
    const { worktrees } = await client.call('worktrees.list', {
      repoPath: args.repoPath,
    });
    sessionCount = worktrees.find((w) => w.path === args.worktreePath)?.sessionIds.length ?? 0;
  } catch {
    // The count is advisory; confirmation proceeds without it.
  }
  const detailLines = [args.worktreePath];
  if (sessionCount > 0) {
    detailLines.push(
      sessionCount === 1
        ? '1 active session is attached; it will be stopped.'
        : `${sessionCount} active sessions are attached; they will be stopped.`,
    );
  }
  const confirm = await vscode.window.showWarningMessage(
    `Remove worktree ${name}?`,
    { modal: true, detail: detailLines.join('\n') },
    'Remove',
  );
  if (confirm !== 'Remove') return false;
  let deleteBranch = false;
  // A detached-HEAD worktree reports an empty branch; there is nothing to delete.
  if (args.branch !== undefined && args.branch !== '') {
    if (args.afterMerge) {
      deleteBranch = true;
    } else {
      const branchChoice = await vscode.window.showWarningMessage(
        `Also delete branch ${args.branch}?`,
        { modal: true },
        'Delete branch',
        'Keep branch',
      );
      if (branchChoice === undefined) return false;
      deleteBranch = branchChoice === 'Delete branch';
    }
  }
  const params = {
    repoPath: args.repoPath,
    worktreePath: args.worktreePath,
    deleteBranch,
  };
  try {
    await client.call('worktrees.remove', params);
  } catch (error) {
    if (error instanceof DaemonRpcError && error.code === RpcErrorCodes.WorktreeDirty) {
      const force = await vscode.window.showWarningMessage(
        `Worktree ${name} has uncommitted changes.`,
        { modal: true, detail: error.message },
        'Force remove',
      );
      if (force !== 'Force remove') return false;
      try {
        await client.call('worktrees.remove', { ...params, force: true });
      } catch (forceError) {
        if (isBranchNotMerged(forceError)) {
          void vscode.window.showWarningMessage(`SessionPlane: ${errorMessage(forceError)}`);
          return true;
        }
        void vscode.window.showErrorMessage(`SessionPlane: could not remove worktree: ${errorMessage(forceError)}`);
        return false;
      }
    } else if (isBranchNotMerged(error)) {
      // The worktree itself was removed; only the branch deletion was refused.
      void vscode.window.showWarningMessage(`SessionPlane: ${errorMessage(error)}`);
      return true;
    } else {
      void vscode.window.showErrorMessage(`SessionPlane: could not remove worktree: ${errorMessage(error)}`);
      return false;
    }
  }
  void vscode.window.showInformationMessage(`SessionPlane: removed worktree ${name}`);
  return true;
}

/**
 * Merge a worktree branch into the main checkout. Dirty-repo and
 * merge-conflict refusals surface the daemon's message as an error
 * notification. Returns true when the merge landed.
 */
async function mergeWorktreeBranch(client: DaemonClient, repoPath: string, branch: string): Promise<boolean> {
  try {
    const { commit } = await client.call('worktrees.merge', {
      repoPath,
      branch,
    });
    void vscode.window.showInformationMessage(`SessionPlane: merged ${branch} (${commit.slice(0, SHORT_HEAD_LENGTH)})`);
    return true;
  } catch (error) {
    if (
      error instanceof DaemonRpcError &&
      (error.code === RpcErrorCodes.RepoDirty || error.code === RpcErrorCodes.MergeConflict)
    ) {
      void vscode.window.showErrorMessage(`SessionPlane: ${error.message}`);
    } else {
      void vscode.window.showErrorMessage(`SessionPlane: merge failed: ${errorMessage(error)}`);
    }
    return false;
  }
}

/**
 * QuickPick of a project's managed worktrees, then Remove / Merge /
 * Merge & Remove actions for the picked one.
 */
async function showWorktreesQuickPick(
  client: DaemonClient,
  repoPath: string,
  refresh: () => Promise<void>,
): Promise<void> {
  let worktrees;
  try {
    ({ worktrees } = await client.call('worktrees.list', { repoPath }));
  } catch (error) {
    void vscode.window.showErrorMessage(`SessionPlane: could not list worktrees: ${errorMessage(error)}`);
    return;
  }
  if (worktrees.length === 0) {
    void vscode.window.showInformationMessage('SessionPlane: no managed worktrees for this project');
    return;
  }
  const picked = await vscode.window.showQuickPick(
    worktrees.map((w) => {
      const prunable = w.prunable;
      // Detached-HEAD worktrees have an empty branch; label them by name and short head.
      const label = w.branch !== '' ? w.branch : `${w.name} (detached ${w.head.slice(0, SHORT_HEAD_LENGTH)})`;
      return {
        label,
        description: [
          prunable ? 'missing on disk' : undefined,
          w.dirty ? 'dirty' : undefined,
          w.head.slice(0, SHORT_HEAD_LENGTH),
          `${w.sessionIds.length} session${w.sessionIds.length === 1 ? '' : 's'}`,
        ]
          .filter((p) => p !== undefined)
          .join(' · '),
        detail: w.path,
        worktree: w,
        prunable,
      };
    }),
    { placeHolder: 'Worktree', matchOnDescription: true, matchOnDetail: true },
  );
  if (picked === undefined) return;
  // Merge needs a branch and a worktree that still exists on disk.
  const mergeable = picked.worktree.branch !== '' && !picked.prunable;
  const action = await vscode.window.showQuickPick(
    [
      { label: 'Remove', action: 'remove' as const },
      ...(mergeable
        ? [
            { label: 'Merge', action: 'merge' as const },
            { label: 'Merge & Remove', action: 'merge-remove' as const },
          ]
        : []),
    ],
    { placeHolder: `${picked.label} — what should happen to it?` },
  );
  if (action === undefined) return;
  const w = picked.worktree;
  let changed = false;
  if (action.action === 'merge' || action.action === 'merge-remove') {
    const merged = await mergeWorktreeBranch(client, repoPath, w.branch);
    changed = merged;
    if (!merged && action.action === 'merge-remove') {
      // Merge failed; do not remove the worktree it came from.
      return;
    }
  }
  if (action.action === 'remove' || action.action === 'merge-remove') {
    const removed = await removeWorktree(client, {
      repoPath,
      worktreePath: w.path,
      branch: w.branch,
      afterMerge: action.action === 'merge-remove',
    });
    changed = changed || removed;
  }
  if (changed) void refresh();
}

export function deactivate(): void {
  client?.dispose();
  client = undefined;
}
