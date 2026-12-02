#!/usr/bin/env node
// Builds the extension, installs it into a scratch VS Code profile and captures the
// sidebar with Playwright's Electron driver. Everything runs against the scratch HOME
// from demo-sessions.mjs, so the user's real ~/.sessionplane daemon is never contacted.
//
//   pnpm screenshots:capture
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';
import { SCRATCH_ROOT, PROJECTS } from './demo-projects.mjs';
import { scanTree } from './demo-sessions-lib.mjs';
import { optimizePng, describeSizes } from './optimize.mjs';
import {
  CODE_APP, CODE_CLI_REL, CODE_BINARY_REL, ACTIVITY_TAB_SELECTOR, WINDOW_SIZE, SIDEBAR_SELECTOR,
  LAUNCH_TIMEOUT_MS, SIDEBAR_TIMEOUT_MS, SETTLE_MS, DAEMON_STATE_DIR, DAEMON_FILE,
  SIDEBAR_WIDTH, SASH_SELECTOR, STEP_TIMEOUT_MS, EDITOR_SELECTOR, DIFF_CARD_SELECTOR, CHAT_SESSION_TITLE, COMMAND_PALETTE_KEY,
  SETTINGS_COMMAND_TITLE, SETTINGS_MARKER_TEXT, CLOSE_SECONDARY_BAR_COMMAND_TITLE, CLEAR_NOTIFICATION_COMMANDS,
  API_KEY_ENV, NEW_SESSION_COMMAND_TITLE, PERMISSION_MODE_ASKING, LIVE_STEP_TIMEOUT_MS, COMPOSER_SELECTOR, BLOCKING_BAR_SELECTOR,
  PERMISSION_DENY_SELECTOR, APP_ROOT_SELECTOR, PERMISSION_PROMPT, CLOSE_ALL_EDITORS_COMMAND_TITLE, LIVE_SCAN_SKIP_DIRS, FOLLOW_UP_PICKER_COUNT, API_KEY_PREFIX,
  liveSettings, newPaths, planSteps, WORKBENCH_SELECTOR, pageTextPatterns, findPageTextHits,
  captureLayout, shotPath, selectSteps, parseCaptureArgs, sashDragTarget, installArgs, launchArgs, launchEnv, parseDaemonRecord, isDaemonCommand, showsAllProjects,
} from './capture-lib.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXTENSION_DIR = path.join(REPO_ROOT, 'packages', 'extension');
const SESSIONS_SCRIPT = path.join(REPO_ROOT, 'scripts', 'screenshots', 'demo-sessions.mjs');
const SNIPPET_CHARS = 60;
const POLL_MS = 500;
const CLOSE_TIMEOUT_MS = 15_000;
const DAEMON_EXIT_WAIT_MS = 5_000;
const DOCS_IMAGES_DIR = path.join(REPO_ROOT, 'docs', 'images');
const WORKSPACE_PROJECT = PROJECTS[0].name;

const args = parseCaptureArgs(process.argv.slice(2));
const layout = captureLayout(process.env.SESSIONPLANE_SHOTS_ROOT || SCRATCH_ROOT);
const realDaemonFile = path.join(os.homedir(), DAEMON_STATE_DIR, DAEMON_FILE);

function sh(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
  if (res.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed:\n${res.stdout}\n${res.stderr}`);
  return res.stdout;
}

function readPid(file) {
  try { return parseDaemonRecord(fs.readFileSync(file, 'utf8')).pid; } catch { return undefined; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function ensureSessions() {
  console.log('Ensuring demo sessions (cached runs are free)...');
  sh('node', [SESSIONS_SCRIPT], { stdio: ['ignore', 'inherit', 'inherit'] });
}

function buildAndInstall() {
  const havePackage = fs.readdirSync(EXTENSION_DIR).some((f) => f.endsWith('.vsix'));
  if (args.skipBuild && havePackage) {
    console.log('Reusing the existing .vsix (--skip-build)');
  } else {
    console.log('Building and packaging the extension...');
    sh('pnpm', ['-r', 'build'], { cwd: REPO_ROOT });
    for (const f of fs.readdirSync(EXTENSION_DIR)) if (f.endsWith('.vsix')) fs.rmSync(path.join(EXTENSION_DIR, f));
    sh('pnpm', ['--filter', 'sessionplane', 'package'], { cwd: REPO_ROOT });
  }
  const vsix = fs.readdirSync(EXTENSION_DIR).find((f) => f.endsWith('.vsix'));
  if (!vsix) throw new Error('No .vsix produced');
  fs.mkdirSync(layout.extensionsDir, { recursive: true });
  fs.mkdirSync(layout.outDir, { recursive: true });
  const out = sh(path.join(CODE_APP, CODE_CLI_REL), installArgs(layout, path.join(EXTENSION_DIR, vsix)));
  console.log(out.trim());
}

async function findSidebarFrame(page) {
  const names = PROJECTS.map((p) => p.name);
  const deadline = Date.now() + SIDEBAR_TIMEOUT_MS;
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      let text = '';
      try { text = await frame.evaluate(() => document.body?.innerText ?? ''); } catch { continue; }
      if (showsAllProjects(text, names)) return frame;
    }
    await sleep(POLL_MS);
  }
  throw new Error('Sidebar webview never showed all demo projects');
}

function stopScratchDaemon() {
  const pid = readPid(layout.daemonFile);
  if (pid === undefined) { console.log('No scratch daemon record to stop.'); return; }
  if (!isAlive(pid)) { console.log(`Scratch daemon pid ${pid} already exited.`); return; }
  const command = sh('ps', ['-p', String(pid), '-o', 'command=']).trim();
  if (!isDaemonCommand(command)) throw new Error(`pid ${pid} is not the SessionPlane daemon: ${command}`);
  console.log(`Stopping scratch daemon pid ${pid}: ${command}`);
  process.kill(pid, 'SIGTERM');
}

async function waitForDaemonExit(pid) {
  const deadline = Date.now() + DAEMON_EXIT_WAIT_MS;
  while (isAlive(pid) && Date.now() < deadline) await sleep(POLL_MS);
  console.log(isAlive(pid) ? `Scratch daemon pid ${pid} still alive` : `Scratch daemon pid ${pid} is gone`);
}

// The profile dirs hold real paths (VS Code logs), so they are removed before the session
// privacy scan runs on the scratch root and again once the capture is done.
// The scratch daemon also clones codex plugins into HOME/.codex, and VS Code writes HOME/Library.
function removeProfileDirs() {
  for (const dir of [layout.userDataDir, layout.extensionsDir, layout.stateDir, ...layout.homeRuntimeDirs]) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Playwright's close() can hang once the window is gone, so it is raced against a timeout and
// the launched pid is stopped by number (after confirming it is the scratch instance) if needed.
async function closeApp(app, pid) {
  const closed = await Promise.race([app.close().then(() => true, () => true), sleep(CLOSE_TIMEOUT_MS).then(() => false)]);
  if (closed) { console.log('VS Code closed via Playwright'); return; }
  if (!isAlive(pid)) { console.log(`VS Code pid ${pid} already exited; Playwright close hung`); return; }
  const command = sh('ps', ['-p', String(pid), '-o', 'command=']);
  if (!command.includes(layout.userDataDir)) throw new Error(`pid ${pid} is not the scratch VS Code: ${command}`);
  console.log(`Playwright close timed out; stopping scratch VS Code pid ${pid}`);
  process.kill(pid, 'SIGTERM');
}

async function widenSidebar(page) {
  const box = await page.locator(SIDEBAR_SELECTOR).boundingBox();
  const sashes = await page.locator(SASH_SELECTOR).all();
  let best;
  for (const candidate of sashes) {
    const b = await candidate.boundingBox();
    if (b && Math.abs(b.x + b.width / 2 - (box.x + box.width)) < 6) { best = b; break; }
  }
  if (!best) throw new Error('Sidebar sash not found');
  const from = { x: best.x + best.width / 2, y: box.y + box.height / 2 };
  const to = sashDragTarget(from.x, from.y, box.width, SIDEBAR_WIDTH);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
  await sleep(SETTLE_MS);
  console.log(`Sidebar width ${Math.round(box.width)} -> ${Math.round((await page.locator(SIDEBAR_SELECTOR).boundingBox()).width)}`);
}

// Runs a command-palette command by its title.
async function runCommand(page, title) {
  await page.keyboard.press(COMMAND_PALETTE_KEY);
  await sleep(POLL_MS);
  await page.keyboard.type(title);
  await sleep(POLL_MS * 2);
  await page.keyboard.press('Enter');
  await sleep(POLL_MS * 2);
}

async function clearNotifications(page) {
  for (const title of CLEAR_NOTIFICATION_COMMANDS) await runCommand(page, title);
}

// Polls every frame with `probe` (a promise that rejects when the content is absent) until one passes.
async function waitForFrame(page, probe, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      if (await probe(frame).then(() => true, () => false)) return frame;
    }
    await sleep(POLL_MS);
  }
  throw new Error('No frame matched before the timeout');
}

// Visible text of the workbench and every webview frame, scanned before a shot is written.
async function assertPageTextClean(page, stepName) {
  const texts = [await page.locator(WORKBENCH_SELECTOR).first().innerText()];
  for (const frame of page.frames()) {
    try { texts.push(await frame.evaluate(() => document.body?.innerText ?? '')); } catch { /* detached frame */ }
  }
  const patterns = pageTextPatterns(os.homedir(), os.userInfo().username, API_KEY_PREFIX);
  const hits = findPageTextHits(texts, patterns);
  if (hits.length) throw new Error(`Page text privacy check failed in step ${stepName}: found ${hits.join(', ')}; shot not written`);
}

async function saveShot(page, locator, step, file) {
  await assertPageTextClean(page, step);
  await locator.screenshot({ path: file });
}

// Opens the word-stats session, expands its first diff, scrolls to the top and clears toasts.
async function openChatWithDiff(page, sidebarFrame) {
  await sidebarFrame.getByText(CHAT_SESSION_TITLE).click();
  const frame = await waitForFrame(page, (f) => f.locator(DIFF_CARD_SELECTOR).first().waitFor({ timeout: POLL_MS }), STEP_TIMEOUT_MS);
  const card = frame.locator(DIFF_CARD_SELECTOR).first();
  if (!(await card.evaluate((el) => el.open))) await card.locator('summary .edit-path').click();
  await frame.locator(`${DIFF_CARD_SELECTOR}[open] .diff`).first().waitFor({ timeout: STEP_TIMEOUT_MS });
  await frame.evaluate(() => {
    for (const el of document.querySelectorAll('*')) if (el.scrollTop > 0) el.scrollTop = 0;
  });
  await clearNotifications(page);
  await sleep(SETTLE_MS);
}

// Each step takes ctx = {page, layout, sidebarFrame} and writes its own shot named after the step.
const STEPS = [
  {
    name: 'sidebar',
    async run({ page, layout, sidebarFrame }) {
      await sleep(SETTLE_MS);
      await saveShot(page, page.locator(SIDEBAR_SELECTOR), 'sidebar', shotPath(layout, 'sidebar'));
      console.log(`Sidebar frame text:\n${(await sidebarFrame.evaluate(() => document.body.innerText)).slice(0, 600)}`);
    },
  },
  {
    name: 'chat',
    async run({ page, layout, sidebarFrame }) {
      await openChatWithDiff(page, sidebarFrame);
      await saveShot(page, page.locator(EDITOR_SELECTOR), 'chat', shotPath(layout, 'chat'));
    },
  },
  {
    // The whole window: sidebar plus the word-stats chat with its diff expanded.
    name: 'hero',
    async run({ page, layout, sidebarFrame }) {
      await openChatWithDiff(page, sidebarFrame);
      await assertPageTextClean(page, 'hero');
      await page.screenshot({ path: shotPath(layout, 'hero') });
    },
  },
  {
    name: 'settings',
    async run({ page, layout }) {
      await runCommand(page, SETTINGS_COMMAND_TITLE);
      await waitForFrame(page, (f) => f.getByText(SETTINGS_MARKER_TEXT).first().waitFor({ timeout: POLL_MS }), STEP_TIMEOUT_MS);
      await clearNotifications(page);
      await sleep(SETTLE_MS);
      await saveShot(page, page.locator(EDITOR_SELECTOR), 'settings', shotPath(layout, 'settings'));
    },
  },
  {
    name: 'permission',
    live: true,
    async run({ page, layout }) {
      const frame = await startLiveSession(page, PERMISSION_PROMPT);
      await waitForVisible(frame, BLOCKING_BAR_SELECTOR);
      await clearNotifications(page);
      await sleep(SETTLE_MS);
      await saveShot(page, page.locator(EDITOR_SELECTOR), 'permission', stepShotPath(this));
      await frame.locator(PERMISSION_DENY_SELECTOR).first().click();
      await frame.locator(BLOCKING_BAR_SELECTOR).first().waitFor({ state: 'detached', timeout: STEP_TIMEOUT_MS });
      await sleep(SETTLE_MS * 3);
    },
  },
];

function listTree(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { recursive: true }).map((rel) => path.join(dir, rel));
}

function writeLiveSettings() {
  fs.mkdirSync(path.dirname(layout.settingsFile), { recursive: true });
  fs.writeFileSync(layout.settingsFile, JSON.stringify(liveSettings(PERMISSION_MODE_ASKING), null, 2));
}

// Path a step writes its shot to: live shots wait in a pending dir until the privacy scan passes.
function stepShotPath(step) {
  if (!step.live) return shotPath(layout, step.name);
  fs.mkdirSync(layout.pendingDir, { recursive: true });
  return path.join(layout.pendingDir, `${step.name}.png`);
}

// Starts a session in the open workspace, types the prompt and sends it; returns the chat frame.
async function startLiveSession(page, prompt) {
  await runCommand(page, CLOSE_ALL_EDITORS_COMMAND_TITLE);
  await runCommand(page, NEW_SESSION_COMMAND_TITLE);
  // The workspace has one folder, so the project picker is skipped: "Where should this session work?" (first entry: main checkout) and the agent picker (first: Claude Code).
  for (let i = 0; i < FOLLOW_UP_PICKER_COUNT; i++) {
    await sleep(POLL_MS * 2);
    await page.keyboard.press('Enter');
  }
  const frame = await waitForFrame(page, (f) => f.locator(COMPOSER_SELECTOR).first().waitFor({ state: 'visible', timeout: POLL_MS }), STEP_TIMEOUT_MS);
  const box = frame.locator(COMPOSER_SELECTOR).first();
  await box.click();
  await page.keyboard.type(prompt);
  await page.keyboard.press('Enter');
  return frame;
}

async function waitForVisible(frame, selector) {
  await frame.locator(selector).first().waitFor({ state: 'visible', timeout: LIVE_STEP_TIMEOUT_MS });
}

// Scans everything the live run wrote, removes the session files it created and promotes the shots.
function finishLive(before, ranSteps) {
  const forbidden = [os.homedir(), os.userInfo().username, API_KEY_PREFIX];
  const findings = scanTree(layout.root, forbidden, LIVE_SCAN_SKIP_DIRS);
  const context = (f) => f.hits.filter((h) => !h.startsWith(API_KEY_PREFIX)).map((h) => {
    const text = fs.readFileSync(f.file, 'utf8');
    const at = text.indexOf(h);
    return at < 0 ? h : `${h} in ...${text.slice(Math.max(0, at - SNIPPET_CHARS), at + h.length + SNIPPET_CHARS)}...`;
  });
  const snippets = findings.map((f) => ({ file: f.file, context: context(f) }));
  const created = newPaths(before, listTree(layout.claudeDir)).sort((a, b) => b.length - a.length);
  for (const p of created) fs.rmSync(p, { recursive: true, force: true });
  console.log(`Removed ${created.length} path(s) the live run created from ${layout.claudeDir}`);
  if (findings.length) {
    fs.rmSync(layout.pendingDir, { recursive: true, force: true });
    console.error('Live privacy check FAILED (live shots discarded):');
    for (const f of snippets) console.error(`  ${f.file}: ${f.context.join(' | ') || '<key prefix>'}`);
    throw new Error('Live privacy check failed');
  }
  console.log(`Live privacy check passed over ${layout.root} (${created.length} live session paths scanned before removal)`);
  for (const step of ranSteps) {
    const pending = path.join(layout.pendingDir, `${step.name}.png`);
    if (fs.existsSync(pending)) fs.renameSync(pending, shotPath(layout, step.name));
  }
  fs.rmSync(layout.pendingDir, { recursive: true, force: true });
}

// Writes an optimized copy of every step's shot (including live steps skipped this run) to docs/images.
async function publishShots() {
  console.log(`Publishing optimized shots to ${DOCS_IMAGES_DIR}`);
  for (const step of STEPS) {
    const src = shotPath(layout, step.name);
    if (!fs.existsSync(src)) { console.log(`No ${step.name} shot to publish (run it with --live)`); continue; }
    const { before, after } = await optimizePng(src, path.join(DOCS_IMAGES_DIR, `${step.name}.png`));
    console.log(describeSizes(step.name, before, after));
  }
}

async function main() {
  removeProfileDirs();
  ensureSessions();
  buildAndInstall();

  const realPidBefore = readPid(realDaemonFile);
  fs.rmSync(layout.stateDir, { recursive: true, force: true });
  const workspace = path.join(layout.projectsDir, WORKSPACE_PROJECT);

  if (args.live) writeLiveSettings();
  const app = await electron.launch({
    executablePath: path.join(CODE_APP, CODE_BINARY_REL),
    args: launchArgs(layout, workspace),
    env: launchEnv(process.env, layout, args.live),
    timeout: LAUNCH_TIMEOUT_MS,
  });
  const appPid = app.process().pid;
  console.log(`Launched a new VS Code process, pid ${appPid}`);
  let scratchPid;
  let liveBefore;
  let plan;
  try {
    const page = await app.firstWindow();
    // Resizing the BrowserWindow keeps the 2x device scale; page.setViewportSize would reset it to 1x.
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size.width, size.height), WINDOW_SIZE);
    console.log(`devicePixelRatio ${await page.evaluate(() => window.devicePixelRatio)}, viewport ${JSON.stringify(await page.evaluate(() => [innerWidth, innerHeight]))}`);
    const tab = page.locator(ACTIVITY_TAB_SELECTOR);
    await tab.waitFor({ timeout: LAUNCH_TIMEOUT_MS });
    const selected = await tab.evaluate((el) => el.closest('.action-item')?.classList.contains('checked'));
    if (!selected || !(await page.locator(SIDEBAR_SELECTOR).isVisible())) await tab.click();
    await page.locator(SIDEBAR_SELECTOR).waitFor({ state: 'visible', timeout: LAUNCH_TIMEOUT_MS });
    await runCommand(page, CLOSE_SECONDARY_BAR_COMMAND_TITLE);
    await widenSidebar(page);
    const ctx = { page, layout };
    ctx.sidebarFrame = await findSidebarFrame(page).catch(async (err) => {
      await page.screenshot({ path: shotPath(layout, 'debug') });
      throw err;
    });
    plan = planSteps(STEPS, args.only, args.live);
    for (const step of plan.skipped) console.log(`Skipping live step ${step.name} (pass --live; its existing PNG is left as is)`);
    if (args.live) {
      liveBefore = listTree(layout.claudeDir);
    }
    for (const step of plan.run) {
      console.log(`Step ${step.name}...`);
      try {
        await step.run(ctx);
      } catch (err) {
        await page.screenshot({ path: shotPath(layout, `debug-${step.name}`) }).catch(() => {});
        throw err;
      }
      console.log(`Saved ${step.live ? 'live shot (pending privacy scan) for ' : ''}${shotPath(layout, step.name)}`);
    }

    scratchPid = readPid(layout.daemonFile);
    if (scratchPid === undefined) throw new Error(`No scratch daemon record at ${layout.daemonFile}`);
    console.log(`Scratch daemon record ${layout.daemonFile}: pid ${scratchPid}`);
    if (scratchPid === realPidBefore) throw new Error('Scratch daemon pid equals the real daemon pid');
  } finally {
    await closeApp(app, appPid);
    if (scratchPid !== undefined || fs.existsSync(layout.daemonFile)) {
      const daemonPid = scratchPid ?? readPid(layout.daemonFile);
      stopScratchDaemon();
      if (daemonPid !== undefined) await waitForDaemonExit(daemonPid);
    }
    removeProfileDirs();
    if (liveBefore !== undefined) {
      try { finishLive(liveBefore, plan?.run.filter((s) => s.live) ?? []); } catch (err) { console.error(err.message); process.exitCode = 1; }
    }
  }
  if (process.exitCode) throw new Error('Not publishing: the live privacy check failed');
  await publishShots();
  const realPidAfter = readPid(realDaemonFile);
  console.log(`Real daemon pid before/after: ${realPidBefore} / ${realPidAfter} (${realPidBefore === realPidAfter ? 'untouched' : 'CHANGED'})`);
}

main().catch((err) => { console.error(err); process.exit(1); });
