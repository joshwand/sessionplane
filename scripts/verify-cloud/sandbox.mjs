// Shared E2B sandbox and VS Code lifecycle for the verify-cloud scripts
// (spike.mjs and run.mjs). No credential is passed into the sandbox.
import { Sandbox } from "@e2b/desktop";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";

export const VSCODE_VERSION = "1.105.1";
export const VSCODE_URL = `https://update.code.visualstudio.com/${VSCODE_VERSION}/linux-x64/stable`;
export const RESOLUTION = [1600, 900];
export const STOCK_TEMPLATE = "stock";
export const SANDBOX_HOME = "/home/user";
export const WORKSPACE_DIR = `${SANDBOX_HOME}/workspace`;
export const REMOTE_MP4 = `${SANDBOX_HOME}/session.mp4`;
export const REMOTE_VSCODE_LOG = `${SANDBOX_HOME}/vscode-stdout.log`;
export const REMOTE_FFMPEG_LOG = `${SANDBOX_HOME}/ffmpeg.log`;
export const AGENT_VIEW_PALETTE_ENTRY = "View: Show Agent Sessions";
export const PROVIDER_STUB_ENV = {
  SESSIONPLANE_CLAUDE_EXECUTABLE: "/usr/bin/false",
  SESSIONPLANE_CODEX_EXECUTABLE: "/usr/bin/false",
};

const FRAMERATE = 15;
const SANDBOX_TIMEOUT_MS = 20 * 60 * 1000;
const CMD_TIMEOUT_MS = 5 * 60 * 1000;
const WINDOW_WAIT_S = 90;
const SETTLE_MS = 8_000;
const PALETTE_STEP_MS = 1_500;
const FFMPEG_STOP_WAIT_MS = 3_000;
const MAXIMIZE_SETTLE_MS = 1_500;
const TOP_PANEL_PX = 27;
const VSCODE_DIR = `${SANDBOX_HOME}/vscode`;
const DOWNLOADED_VSCODE_BIN = `${VSCODE_DIR}/bin/code`;
const USER_DATA_DIR = `${SANDBOX_HOME}/vscode-data`;
const EXTENSIONS_DIR = `${SANDBOX_HOME}/vscode-ext`;
const REMOTE_VSIX = `${SANDBOX_HOME}/sessionplane.vsix`;
// Flags measured as needed: workspace trust prompt and welcome tab otherwise
// block the palette flow. --no-sandbox, --disable-gpu and --disable-dev-shm-usage
// were measured as unnecessary in the custom template.
export const ALL_ELECTRON_FLAGS = [
  "--disable-workspace-trust",
  "--skip-welcome",
  "--skip-release-notes",
  "--disable-telemetry",
  "--disable-updates",
  `--user-data-dir=${USER_DATA_DIR}`,
  `--extensions-dir=${EXTENSIONS_DIR}`,
];
const THROWAWAY_FLAG_PREFIXES = ["--user-data-dir=", "--extensions-dir="];

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export function defaultRunsDir() {
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  }).trim();
  return join(dirname(common), ".verify-runs");
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function electronFlags(dropFlags = []) {
  return ALL_ELECTRON_FLAGS.filter(
    (f) => !dropFlags.includes(f) || THROWAWAY_FLAG_PREFIXES.some((p) => f.startsWith(p)),
  );
}

export const toArrayBuffer = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

export async function createSandbox(template) {
  return Sandbox.create(...(template === STOCK_TEMPLATE ? [] : [template]), {
    resolution: RESOLUTION,
    timeoutMs: SANDBOX_TIMEOUT_MS,
  });
}

/** Runs a command and throws with stdout/stderr on a non-zero exit. */
export function makeShell(sbx) {
  return async (cmd, opts = {}) => {
    // CommandExitError carries stdout/stderr/exitCode, so catch and inspect it.
    const r = await sbx.commands.run(cmd, { timeoutMs: CMD_TIMEOUT_MS, ...opts }).catch((e) => e);
    if (r.exitCode !== 0) {
      throw new Error(`command failed (${r.exitCode}): ${cmd}\n${r.stdout ?? ""}\n${r.stderr ?? r.message}`);
    }
    return r;
  };
}

/** Uploads the VSIX and installs it; downloads the pinned VS Code when the template lacks it. Returns the code binary. */
export async function installExtension(sbx, { template, vsixPath, log = console.log }) {
  const sh = makeShell(sbx);
  await sh(`mkdir -p ${WORKSPACE_DIR}`);
  // The stock desktop template ships an unpinned /usr/bin/code, so it always downloads the pinned build.
  const preinstalled =
    template !== STOCK_TEMPLATE &&
    (await sbx.commands.run("command -v code", { timeoutMs: CMD_TIMEOUT_MS }).catch((e) => e)).exitCode === 0;
  let bin = "code";
  log(`template=${template} code preinstalled=${preinstalled}`);
  if (!preinstalled) {
    bin = DOWNLOADED_VSCODE_BIN;
    await sh(
      `mkdir -p ${VSCODE_DIR} && curl -fsSL '${VSCODE_URL}' -o /tmp/vscode.tar.gz && tar -xzf /tmp/vscode.tar.gz -C ${VSCODE_DIR} --strip-components=1`,
    );
    const missing = await sh(`ldd ${VSCODE_DIR}/code | grep 'not found' || true`);
    if (missing.stdout.trim()) {
      log(`missing libs:\n${missing.stdout}`);
      await sh(
        "apt-get update -qq && apt-get install -y -qq libnss3 libgbm1 libasound2t64 libxkbfile1 libgtk-3-0 || apt-get install -y -qq libasound2",
        { user: "root" },
      );
    }
  }
  await sbx.files.write(REMOTE_VSIX, toArrayBuffer(await readFile(vsixPath)));
  const inst = await sh(
    `${bin} --user-data-dir=${USER_DATA_DIR} --extensions-dir=${EXTENSIONS_DIR} --install-extension ${REMOTE_VSIX} 2>&1`,
  );
  log(inst.stdout.trim());
  return bin;
}

/** Starts ffmpeg x11grab in the background; pass the result to stopRecording. */
export async function startRecording(sbx) {
  const sh = makeShell(sbx);
  await sh("command -v ffmpeg || (apt-get update -qq && apt-get install -y -qq ffmpeg)", { user: "root" });
  const [w, h] = RESOLUTION;
  return sbx.commands.run(
    `ffmpeg -y -f x11grab -video_size ${w}x${h} -framerate ${FRAMERATE} -i :0 -c:v libx264 -preset ultrafast -pix_fmt yuv420p ${REMOTE_MP4} 2> ${REMOTE_FFMPEG_LOG}`,
    { background: true, timeoutMs: 0 },
  );
}

/** Stops ffmpeg with SIGINT so the MP4 is finalized, then downloads it. */
export async function stopRecording(sbx, ffmpeg, localMp4) {
  await sbx.commands.run("pkill -INT -x ffmpeg || true");
  await Promise.race([ffmpeg.wait().catch(() => {}), sleep(FFMPEG_STOP_WAIT_MS * 3)]);
  await sleep(FFMPEG_STOP_WAIT_MS);
  await writeFile(localMp4, await sbx.files.read(REMOTE_MP4, { format: "bytes" }));
}

/** Launches VS Code with the extension, sizes the window and returns the background command handle. */
export async function launchVsCode(sbx, { bin, flags, env = {}, log = console.log }) {
  const code = await sbx.commands.run(
    `${bin} ${flags.join(" ")} ${WORKSPACE_DIR} > ${REMOTE_VSCODE_LOG} 2>&1`,
    { background: true, timeoutMs: 0, envs: { ...PROVIDER_STUB_ENV, ...env } },
  );
  const up = await sbx.waitAndVerify(
    "xdotool search --onlyvisible --class code | head -1 | grep .",
    (r) => r.exitCode === 0,
    WINDOW_WAIT_S,
  );
  if (!up) throw new Error("VS Code window did not appear");
  await sleep(SETTLE_MS);
  // The window manager's maximize leaves an 80px strip at the left, so size
  // the window explicitly to the screen below the top panel.
  await sbx
    .commands.run(
      `W=$(xdotool search --onlyvisible --class code | head -1) && xdotool windowmove $W 0 ${TOP_PANEL_PX} windowsize $W ${RESOLUTION[0]} ${RESOLUTION[1] - TOP_PANEL_PX}`,
    )
    .catch((e) => log(`maximize failed: ${e.stderr ?? e.message}`));
  await sleep(MAXIMIZE_SETTLE_MS);
  return code;
}

/** Reveals the SessionPlane view container via the command palette. */
export async function revealAgentView(sbx) {
  await sbx.press(["ctrl", "shift", "p"]);
  await sleep(PALETTE_STEP_MS);
  await sbx.write(AGENT_VIEW_PALETTE_ENTRY);
  await sleep(PALETTE_STEP_MS);
  await sbx.press("enter");
  await sleep(SETTLE_MS);
}

export async function readRemoteText(sbx, path) {
  return sbx.files.read(path).catch((e) => `unreadable: ${e.message}`);
}

export { basename };
