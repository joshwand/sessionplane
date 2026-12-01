#!/usr/bin/env node
// Spike: boot Electron VS Code with the SessionPlane VSIX inside an E2B Desktop
// sandbox, record the display with ffmpeg, and pull a screenshot and MP4 back.
// Usage: node --env-file="$HOME/.apikeys" scripts/verify-cloud/spike.mjs [path/to/sessionplane.vsix]
//        [--template NAME|stock] [--drop-flag FLAG]... [--quick]
// --template defaults to the custom template; "stock" uses the E2B desktop
// template and downloads VS Code per run. --drop-flag removes one Electron flag.
// Runs land in VERIFY_RUNS_DIR (default: <main checkout>/.verify-runs).
import { mkdir, writeFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { TEMPLATE_NAME } from "./template/template.mjs";
import {
  REPO_ROOT, defaultRunsDir, sleep, electronFlags, createSandbox, installExtension, startRecording,
  stopRecording, launchVsCode, revealAgentView, readRemoteText, REMOTE_VSCODE_LOG, REMOTE_FFMPEG_LOG, basename,
} from "./sandbox.mjs";

const RECORD_MS = 35_000;
const DEFAULT_VSIX_DIR = join(REPO_ROOT, "packages", "extension");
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

const t0 = Date.now();
const timings = {};
const mark = (name, since) => {
  timings[name] = (Date.now() - since) / 1000;
  console.log(`[time] ${name}: ${timings[name].toFixed(1)}s`);
};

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
    sbx = await createSandbox(ARGS.template);
    mark("sandbox_create", t);

    t = Date.now();
    const bin = await installExtension(sbx, { template: ARGS.template, vsixPath });
    mark("vscode_install", t);

    const ffmpeg = await startRecording(sbx);
    const tWindow = Date.now();
    const code = await launchVsCode(sbx, { bin, flags: electronFlags(ARGS.dropFlags) });
    mark("time_to_vscode_window", tWindow);
    await revealAgentView(sbx);

    await writeFile(join(runDir, "sessionplane-sidebar.png"), await sbx.screenshot());
    console.log("screenshot saved");

    if (!ARGS.quick) await sleep(RECORD_MS);
    await stopRecording(sbx, ffmpeg, join(runDir, "session.mp4"));
    for (const f of [REMOTE_VSCODE_LOG, REMOTE_FFMPEG_LOG]) {
      await writeFile(join(runDir, basename(f)), await readRemoteText(sbx, f));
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
