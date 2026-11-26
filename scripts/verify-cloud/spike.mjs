#!/usr/bin/env node
// Spike: boot Electron VS Code with the vsagent VSIX inside an E2B Desktop
// sandbox, record the display with ffmpeg, and pull a screenshot and MP4 back.
// Usage: node --env-file="$HOME/.apikeys" scripts/verify-cloud/spike.mjs [path/to/vsagent.vsix]
//        [--template NAME|stock] [--drop-flag FLAG]... [--quick]
// --template defaults to the custom template; "stock" uses the E2B desktop
// template and downloads VS Code per run. --drop-flag removes one Electron flag.
// Runs land in VERIFY_RUNS_DIR (default: <main checkout>/.verify-runs).
import { Sandbox } from "@e2b/desktop";
import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { TEMPLATE_NAME } from "./template/template.mjs";

const VSCODE_VERSION = "1.105.1";
const VSCODE_URL = `https://update.code.visualstudio.com/${VSCODE_VERSION}/linux-x64/stable`;
const RESOLUTION = [1600, 900];
const FRAMERATE = 15;
const SANDBOX_TIMEOUT_MS = 20 * 60 * 1000;
const CMD_TIMEOUT_MS = 5 * 60 * 1000;
const WINDOW_WAIT_S = 90;
const SETTLE_MS = 8_000;
const PALETTE_STEP_MS = 1_500;
const RECORD_MS = 35_000;
const FFMPEG_STOP_WAIT_MS = 3_000;
const AGENT_VIEW_PALETTE_ENTRY = "View: Show Agent Sessions";

const SANDBOX_HOME = "/home/user";
const VSCODE_DIR = `${SANDBOX_HOME}/vscode`;
const DOWNLOADED_VSCODE_BIN = `${VSCODE_DIR}/bin/code`;
const STOCK_TEMPLATE = "stock";
const MAXIMIZE_SETTLE_MS = 1_500;
const TOP_PANEL_PX = 27;
const USER_DATA_DIR = `${SANDBOX_HOME}/vscode-data`;
const EXTENSIONS_DIR = `${SANDBOX_HOME}/vscode-ext`;
const WORKSPACE_DIR = `${SANDBOX_HOME}/workspace`;
const REMOTE_VSIX = `${SANDBOX_HOME}/vsagent.vsix`;
const REMOTE_MP4 = `${SANDBOX_HOME}/session.mp4`;
const REMOTE_VSCODE_LOG = `${SANDBOX_HOME}/vscode-stdout.log`;
const REMOTE_FFMPEG_LOG = `${SANDBOX_HOME}/ffmpeg.log`;
// Flags measured as needed: workspace trust prompt and welcome tab otherwise
// block the palette flow. --no-sandbox, --disable-gpu and --disable-dev-shm-usage
// were measured as unnecessary in the custom template.
const ALL_ELECTRON_FLAGS = [
  "--disable-workspace-trust",
  "--skip-welcome",
  "--skip-release-notes",
  "--disable-telemetry",
  "--disable-updates",
  `--user-data-dir=${USER_DATA_DIR}`,
  `--extensions-dir=${EXTENSIONS_DIR}`,
];
const THROWAWAY_FLAG_PREFIXES = ["--user-data-dir=", "--extensions-dir="];
const EXTENSION_ENV = {
  VSAGENT_CLAUDE_EXECUTABLE: "/usr/bin/false",
  VSAGENT_CODEX_EXECUTABLE: "/usr/bin/false",
};
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DEFAULT_VSIX_DIR = join(REPO_ROOT, "packages", "extension");

function defaultRunsDir() {
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  }).trim();
  return join(dirname(common), ".verify-runs");
}
const RUNS_DIR = process.env.VERIFY_RUNS_DIR || defaultRunsDir();

function parseArgs(argv) {
  const out = { template: TEMPLATE_NAME, dropFlags: [], vsix: undefined };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--template") out.template = argv[++i];
    else if (argv[i] === "--quick") out.quick = true;
    else if (argv[i] === "--drop-flag") out.dropFlags.push(argv[++i]);
    else out.vsix = argv[i];
  }
  return out;
}
const ARGS = parseArgs(process.argv.slice(2));
const ELECTRON_FLAGS = ALL_ELECTRON_FLAGS.filter(
  (f) => !ARGS.dropFlags.includes(f) || THROWAWAY_FLAG_PREFIXES.some((p) => f.startsWith(p)),
);

const t0 = Date.now();
const timings = {};
const mark = (name, since) => {
  timings[name] = (Date.now() - since) / 1000;
  console.log(`[time] ${name}: ${timings[name].toFixed(1)}s`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function findVsix() {
  if (ARGS.vsix) return ARGS.vsix;
  const files = (await readdir(DEFAULT_VSIX_DIR)).filter((f) => f.endsWith(".vsix"));
  if (files.length === 0) throw new Error(`no .vsix in ${DEFAULT_VSIX_DIR}; run vsce package`);
  return join(DEFAULT_VSIX_DIR, files.sort().at(-1));
}

async function main() {
  if (!process.env.E2B_API_KEY) throw new Error("E2B_API_KEY is not set");
  const vsixPath = await findVsix();
  const runDir = join(RUNS_DIR, `${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}`);
  await mkdir(runDir, { recursive: true });
  console.log(`run dir: ${runDir}\nvsix: ${vsixPath}`);

  let sbx;
  try {
    let t = Date.now();
    sbx = await Sandbox.create(
      ...(ARGS.template === STOCK_TEMPLATE ? [] : [ARGS.template]),
      { resolution: RESOLUTION, timeoutMs: SANDBOX_TIMEOUT_MS },
    );
    mark("sandbox_create", t);

    // Sandbox envs carry only DISPLAY; no credentials are passed in.
    const sh = async (cmd, opts = {}) => {
      // CommandExitError carries stdout/stderr/exitCode, so catch and inspect it.
      const r = await sbx.commands.run(cmd, { timeoutMs: CMD_TIMEOUT_MS, ...opts }).catch((e) => e);
      if (r.exitCode !== 0) {
        throw new Error(`command failed (${r.exitCode}): ${cmd}\n${r.stdout ?? ""}\n${r.stderr ?? r.message}`);
      }
      return r;
    };

    t = Date.now();
    await sh(`mkdir -p ${WORKSPACE_DIR}`);
    // The stock desktop template ships an unpinned /usr/bin/code, so it always downloads the pinned build.
    const preinstalled = ARGS.template !== STOCK_TEMPLATE && (await sbx.commands.run("command -v code", { timeoutMs: CMD_TIMEOUT_MS }).catch((e) => e)).exitCode === 0;
    let VSCODE_BIN = "code";
    console.log(`template=${ARGS.template} code preinstalled=${preinstalled} dropped=${ARGS.dropFlags.join(",") || "none"}`);
    if (!preinstalled) {
      VSCODE_BIN = DOWNLOADED_VSCODE_BIN;
      await sh(
        `mkdir -p ${VSCODE_DIR} && curl -fsSL '${VSCODE_URL}' -o /tmp/vscode.tar.gz && tar -xzf /tmp/vscode.tar.gz -C ${VSCODE_DIR} --strip-components=1`,
      );
      const missing = await sh(`ldd ${VSCODE_DIR}/code | grep 'not found' || true`);
      if (missing.stdout.trim()) {
        console.log(`missing libs:\n${missing.stdout}`);
        await sh(
          "apt-get update -qq && apt-get install -y -qq libnss3 libgbm1 libasound2t64 libxkbfile1 libgtk-3-0 || apt-get install -y -qq libasound2",
          { user: "root" },
        );
      }
    }
    const vsixBytes = await readFile(vsixPath);
    await sbx.files.write(
      REMOTE_VSIX,
      vsixBytes.buffer.slice(vsixBytes.byteOffset, vsixBytes.byteOffset + vsixBytes.byteLength),
    );
    const inst = await sh(
      `${VSCODE_BIN} --user-data-dir=${USER_DATA_DIR} --extensions-dir=${EXTENSIONS_DIR} --install-extension ${REMOTE_VSIX} 2>&1`,
    );
    console.log(inst.stdout.trim());
    mark("vscode_install", t);

    await sh("command -v ffmpeg || (apt-get update -qq && apt-get install -y -qq ffmpeg)", { user: "root" });
    const [w, h] = RESOLUTION;
    const ffmpeg = await sbx.commands.run(
      `ffmpeg -y -f x11grab -video_size ${w}x${h} -framerate ${FRAMERATE} -i :0 -c:v libx264 -preset ultrafast -pix_fmt yuv420p ${REMOTE_MP4} 2> ${REMOTE_FFMPEG_LOG}`,
      { background: true, timeoutMs: 0 },
    );
    const tWindow = Date.now();

    const code = await sbx.commands.run(
      `${VSCODE_BIN} ${ELECTRON_FLAGS.join(" ")} ${WORKSPACE_DIR} > ${REMOTE_VSCODE_LOG} 2>&1`,
      { background: true, timeoutMs: 0, envs: EXTENSION_ENV },
    );
    const up = await sbx.waitAndVerify(
      "xdotool search --onlyvisible --class code | head -1 | grep .",
      (r) => r.exitCode === 0,
      WINDOW_WAIT_S,
    );
    if (!up) throw new Error("VS Code window did not appear");
    mark("time_to_vscode_window", tWindow);
    await sleep(SETTLE_MS);

    // The window manager's maximize leaves an 80px strip at the left, so size
    // the window explicitly to the screen below the top panel.
    await sbx.commands.run(
      `W=$(xdotool search --onlyvisible --class code | head -1) && xdotool windowmove $W 0 ${TOP_PANEL_PX} windowsize $W ${RESOLUTION[0]} ${RESOLUTION[1] - TOP_PANEL_PX}`,
    ).catch((e) => console.log(`maximize failed: ${e.stderr ?? e.message}`));
    await sleep(MAXIMIZE_SETTLE_MS);

    // Reveal the vsagent view container via the command palette.
    await sbx.press(["ctrl", "shift", "p"]);
    await sleep(PALETTE_STEP_MS);
    await sbx.write(AGENT_VIEW_PALETTE_ENTRY);
    await sleep(PALETTE_STEP_MS);
    await sbx.press("enter");
    await sleep(SETTLE_MS);

    await writeFile(join(runDir, "vsagent-sidebar.png"), await sbx.screenshot());
    console.log("screenshot saved");

    if (!ARGS.quick) await sleep(RECORD_MS);
    await sbx.commands.run("pkill -INT -x ffmpeg || true");
    await Promise.race([ffmpeg.wait().catch(() => {}), sleep(FFMPEG_STOP_WAIT_MS * 3)]);
    await sleep(FFMPEG_STOP_WAIT_MS);
    await writeFile(join(runDir, "session.mp4"), await sbx.files.read(REMOTE_MP4, { format: "bytes" }));
    for (const f of [REMOTE_VSCODE_LOG, REMOTE_FFMPEG_LOG]) {
      const text = await sbx.files.read(f).catch((e) => `unreadable: ${e.message}`);
      await writeFile(join(runDir, basename(f)), text);
    }
    await code.kill?.().catch(() => {});
    console.log(`artifacts in ${runDir}`);
  } finally {
    if (sbx) {
      await sbx.kill().then(
        () => console.log("sandbox killed"),
        (e) => console.error("kill failed", e),
      );
    }
    mark("total", t0);
    console.log(JSON.stringify(timings));
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
