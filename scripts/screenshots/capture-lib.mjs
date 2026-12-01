// Pure helpers for capture.mjs: launch arguments, paths and daemon-record parsing.
import path from 'node:path';
import { scratchLayout } from './demo-sessions-lib.mjs';

export const CODE_APP = '/Applications/Visual Studio Code.app';
export const CODE_CLI_REL = 'Contents/Resources/app/bin/code';
export const CODE_BINARY_REL = 'Contents/MacOS/Code';
// Activity bar tab title from contributes.viewsContainers in packages/extension/package.json.
export const VIEW_TITLE = 'Agent Sessions';
export const ACTIVITY_TAB_SELECTOR = `.activitybar .action-label[aria-label^="${VIEW_TITLE}"]`;
// Chromium switch that swaps the macOS keychain for an in-memory store. The scratch HOME has
// no Library/Keychains, so without it Electron safeStorage pops a "Keychain Not Found" dialog.
// Creating a keychain instead would add it to the user's keychain search list.
export const MOCK_KEYCHAIN_FLAG = '--use-mock-keychain';
export const WINDOW_SIZE = { width: 1440, height: 900 };
export const SIDEBAR_SELECTOR = '#workbench\\.parts\\.sidebar';
export const LAUNCH_TIMEOUT_MS = 60_000;
export const SIDEBAR_TIMEOUT_MS = 60_000;
export const SETTLE_MS = 1_500;
export const DAEMON_STATE_DIR = '.sessionplane';
export const DAEMON_FILE = 'daemon.json';
export const DAEMON_COMMAND_MARKER = 'daemon';

/** Scratch layout plus the extra directories the capture needs. */
export function captureLayout(root) {
  const base = scratchLayout(root);
  return {
    ...base,
    userDataDir: path.join(root, 'user-data'),
    extensionsDir: path.join(root, 'extensions'),
    outDir: path.join(root, 'out'),
    homeRuntimeDirs: [path.join(base.homeDir, '.codex'), path.join(base.homeDir, 'Library')],
    stateDir: path.join(base.homeDir, DAEMON_STATE_DIR),
    daemonFile: path.join(base.homeDir, DAEMON_STATE_DIR, DAEMON_FILE),
    sidebarShot: path.join(root, 'out', 'sidebar.png'),
  };
}

/** Isolation flags shared by the CLI install and the app launch. */
export function isolationArgs(layout) {
  return [`--user-data-dir=${layout.userDataDir}`, `--extensions-dir=${layout.extensionsDir}`];
}

export function installArgs(layout, vsixPath) {
  return [...isolationArgs(layout), '--install-extension', vsixPath, '--force'];
}

export function launchArgs(layout, workspaceDir) {
  return [
    ...isolationArgs(layout),
    '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes',
    '--disable-updates', '--new-window', MOCK_KEYCHAIN_FLAG,
    workspaceDir,
  ];
}

/** Environment for the launched VS Code: HOME points at the scratch home. */
export function launchEnv(baseEnv, layout) {
  const env = { ...baseEnv, HOME: layout.homeDir, USERPROFILE: layout.homeDir };
  delete env.SESSIONPLANE_HOME;
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.VSCODE_IPC_HOOK_CLI;
  return env;
}

/** Parses daemon.json text; returns {pid, port} or throws on a malformed record. */
export function parseDaemonRecord(text) {
  const rec = JSON.parse(text);
  if (!Number.isInteger(rec.pid) || rec.pid <= 1) throw new Error('daemon.json has no valid pid');
  return { pid: rec.pid, port: rec.port };
}

/** True when a `ps -o command=` line looks like the SessionPlane daemon. */
export function isDaemonCommand(command) {
  return /sessionplane/i.test(command) && command.includes(DAEMON_COMMAND_MARKER);
}

/** True when every project name occurs in the text. */
export function showsAllProjects(text, names) {
  return names.every((n) => text.includes(n));
}
