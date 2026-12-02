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
// Renders at 2x so shots stay sharp on Retina screens; the window keeps its logical WINDOW_SIZE.
export const DEVICE_SCALE_FACTOR = 2;
export const SCALE_FLAG = `--force-device-scale-factor=${DEVICE_SCALE_FACTOR}`;
export const WINDOW_SIZE = { width: 1440, height: 900 };
export const SIDEBAR_SELECTOR = '#workbench\\.parts\\.sidebar';
export const LAUNCH_TIMEOUT_MS = 60_000;
export const SIDEBAR_TIMEOUT_MS = 60_000;
export const SETTLE_MS = 1_500;
export const SIDEBAR_WIDTH = 520;
export const SASH_SELECTOR = '.monaco-workbench .monaco-sash.vertical';
export const STEP_TIMEOUT_MS = 30_000;
export const EDITOR_SELECTOR = '#workbench\\.parts\\.editor';
// Webview DOM classes from the chat panel's diff cards (a <details> element, open once expanded).
export const DIFF_CARD_SELECTOR = 'details.diff-card';
// Session title in the word-stats demo project: a transcript with Read calls and an Edit diff.
export const CHAT_SESSION_TITLE = 'Count_words punctuation stripping';
export const COMMAND_PALETTE_KEY = 'Meta+Shift+P';
export const SETTINGS_COMMAND_TITLE = 'SessionPlane: Open Settings';
export const SETTINGS_MARKER_TEXT = 'Providers';
export const CLOSE_SECONDARY_BAR_COMMAND_TITLE = 'View: Close Secondary Side Bar';
export const CLEAR_NOTIFICATION_COMMANDS = ['Notifications: Hide Notification Toasts', 'Notifications: Clear All Notifications'];
export const SHOT_EXTENSION = '.png';
export const DAEMON_STATE_DIR = '.sessionplane';
export const DAEMON_FILE = 'daemon.json';
export const DAEMON_COMMAND_MARKER = 'daemon';
// Live steps start real sessions against the Anthropic API and need the key and a cheap model.
export const API_KEY_ENV = 'ANTHROPIC_API_KEY';
export const API_KEY_PREFIX = 'sk-ant';
// Project the new-session picker is answered with; its live session files are removed after the run.
// Claude Code caches third-party plugin marketplace metadata under .claude/plugins (repository URLs
// containing the substring of a username). It holds no user data and is deleted after the live run.
export const LIVE_SCAN_SKIP_DIRS = ['node_modules', '.git', 'plugins'];
export const FOLLOW_UP_PICKER_COUNT = 2;
export const LIVE_MODEL = 'haiku';
export const CLOSE_ALL_EDITORS_COMMAND_TITLE = 'View: Close All Editors';
export const NEW_SESSION_COMMAND_TITLE = 'SessionPlane: New Session';
// Settings written into the scratch user profile for live runs only.
export const LIVE_SETTINGS_FILE_REL = path.join('User', 'settings.json');
export const PERMISSION_MODE_ASKING = 'default';
export const LIVE_STEP_TIMEOUT_MS = 120_000;
export const COMPOSER_SELECTOR = 'textarea';
export const BLOCKING_BAR_SELECTOR = '.blocking-bar';
export const PERMISSION_DENY_SELECTOR = '.blocking-bar button.deny';
export const PERMISSION_ALLOW_SELECTOR = '.blocking-bar button.allow';
export const APP_ROOT_SELECTOR = '.app';
export const PERMISSION_PROMPT = 'Use the Bash tool to run exactly this command and nothing else: touch notes.txt';
// Live shots are written here first and promoted to the final name after the privacy scan.
export const PENDING_DIR_NAME = '.pending';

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
    pendingDir: path.join(root, 'out', PENDING_DIR_NAME),
    settingsFile: path.join(root, 'user-data', LIVE_SETTINGS_FILE_REL),
    sidebarShot: path.join(root, 'out', 'sidebar.png'),
    shotsDir: path.join(root, 'out'),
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
    '--disable-updates', '--new-window', MOCK_KEYCHAIN_FLAG, SCALE_FLAG,
    workspaceDir,
  ];
}

/** Environment for the launched VS Code: HOME points at the scratch home. */
export function launchEnv(baseEnv, layout, live = false) {
  const env = { ...baseEnv, HOME: layout.homeDir, USERPROFILE: layout.homeDir };
  if (!live) delete env[API_KEY_ENV];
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

/** Output path for a named shot. */
export function shotPath(layout, name) {
  return path.join(layout.shotsDir, `${name}${SHOT_EXTENSION}`);
}

/** Picks the steps to run: all in declared order, or only the named ones (unknown names throw). */
export function selectSteps(steps, only) {
  if (!only || only.length === 0) return steps;
  const known = steps.map((s) => s.name);
  const unknown = only.filter((n) => !known.includes(n));
  if (unknown.length) throw new Error(`Unknown shot(s): ${unknown.join(', ')} (known: ${known.join(', ')})`);
  return steps.filter((s) => only.includes(s.name));
}

/** Parses `--only a,b` / `--only=a,b`, `--skip-build` and `--live` from argv, ignoring a bare `--`. */
export function parseCaptureArgs(argv) {
  const out = { only: [], skipBuild: false, live: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    // pnpm forwards the `--` separator from `pnpm <script> -- <args>`.
    if (a === '--') continue;
    if (a === '--skip-build') out.skipBuild = true;
    else if (a === '--live') out.live = true;
    else if (a === '--only') out.only = (argv[++i] ?? '').split(',').filter(Boolean);
    else if (a.startsWith('--only=')) out.only = a.slice(7).split(',').filter(Boolean);
    else throw new Error(`Unknown argument: ${a}`);
  }
  return out;
}

/** Drag target for the sidebar sash: same y, x moved by the width still needed (never negative). */
export function sashDragTarget(sashX, sashY, currentWidth, wantedWidth) {
  return { x: sashX + Math.max(0, wantedWidth - currentWidth), y: sashY };
}

/**
 * Splits steps into those that run and those skipped. Without `live`, steps marked live are
 * skipped; unknown names in `only` throw.
 */
export function planSteps(steps, only, live) {
  const chosen = selectSteps(steps, only);
  return {
    run: chosen.filter((s) => live || !s.live),
    skipped: chosen.filter((s) => s.live && !live),
  };
}

/** Settings.json content for a live run: haiku model and the permission mode being demonstrated. */
export function liveSettings(permissionMode) {
  return {
    'sessionplane.claude.defaultModel': LIVE_MODEL,
    'sessionplane.defaultPermissionMode': permissionMode,
  };
}

/** Paths in `after` that were not in `before` (used to find files a live run created). */
export function newPaths(before, after) {
  const known = new Set(before);
  return after.filter((p) => !known.has(p));
}

export const WORKBENCH_SELECTOR = '.monaco-workbench';

/** The patterns the rendered page text must never contain, labelled so a hit can be reported without echoing a key. */
export function pageTextPatterns(homeDir, username, keyPrefix) {
  return [
    { label: 'home path', needle: homeDir },
    { label: 'username', needle: username },
    { label: 'API key prefix', needle: keyPrefix },
  ].filter((p) => p.needle);
}

/** Labels of the patterns found in any of the texts (workbench and webview frames). */
export function findPageTextHits(texts, patterns) {
  const joined = texts.join('\n');
  return patterns.filter((p) => joined.includes(p.needle)).map((p) => p.label);
}
