#!/usr/bin/env node
// Live check: boot a stock E2B desktop sandbox, upload the bundled MCP server,
// drive it over stdio from inside the sandbox, and download the screenshots.
// Usage: node --env-file="$HOME/.apikeys" scripts/verify-cloud/mcp/live-check.mjs
// Build the bundle first: pnpm build:verify-mcp
import { Sandbox } from "@e2b/desktop";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const BUNDLE_LOCAL = join(HERE, "dist", "computer-use-mcp.mjs");
const CLIENT_LOCAL = join(HERE, "live-client.mjs");
const REMOTE_DIR = "/home/user/mcp";
const REMOTE_BUNDLE = `${REMOTE_DIR}/computer-use-mcp.mjs`;
const REMOTE_CLIENT = `${REMOTE_DIR}/live-client.mjs`;
const REMOTE_ARTIFACTS = "/home/user/artifacts";
const RESOLUTION = [1600, 900];
const SANDBOX_TIMEOUT_MS = 10 * 60 * 1000;
const CMD_TIMEOUT_MS = 2 * 60 * 1000;
const WINDOW_POS = [100, 100];
const TERMINAL_GEOMETRY = "80x24";
const TERMINAL_CENTER = [420, 300];
const TYPED_TEXT = "echo hello-from-mcp";
const TERMINAL_CANDIDATES = [
  `xterm -geometry ${TERMINAL_GEOMETRY}+${WINDOW_POS[0]}+${WINDOW_POS[1]} -fa Monospace -fs 14`,
  `xfce4-terminal --geometry=${TERMINAL_GEOMETRY}+${WINDOW_POS[0]}+${WINDOW_POS[1]}`,
];
const WINDOW_SETTLE_MS = 3000;
const NODE_VERSION = "22.11.0";
const NODE_DIR = "/home/user/node";
const NODE_URL = `https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const toArrayBuffer = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

async function main() {
  if (!process.env.E2B_API_KEY) throw new Error("E2B_API_KEY is not set");
  const gitCommonDir = resolve(execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: HERE }).toString().trim());
  const runDir = join(dirname(gitCommonDir), ".verify-runs", `mcp-live-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  await mkdir(runDir, { recursive: true });
  console.log(`run dir: ${runDir}`);

  let sbx;
  try {
    sbx = await Sandbox.create({ resolution: RESOLUTION, timeoutMs: SANDBOX_TIMEOUT_MS });
    const sh = async (cmd, opts = {}) => {
      const r = await sbx.commands.run(cmd, { timeoutMs: CMD_TIMEOUT_MS, ...opts }).catch((e) => e);
      if (r.exitCode !== 0) throw new Error(`command failed (${r.exitCode}): ${cmd}\n${r.stdout ?? ""}\n${r.stderr ?? r.message}`);
      return r;
    };
    const tools = await sh("for t in node xdotool ffmpeg xterm xfce4-terminal scrot import; do printf '%s: ' $t; command -v $t || echo missing; done");
    console.log(tools.stdout);

    // The stock sandbox has no Node; the real template bakes it in.
    await sh(`mkdir -p ${REMOTE_DIR} ${NODE_DIR} && curl -fsSL ${NODE_URL} | tar -xJ -C ${NODE_DIR} --strip-components=1`);
    await sbx.files.write(REMOTE_BUNDLE, toArrayBuffer(await readFile(BUNDLE_LOCAL)));
    await sbx.files.write(REMOTE_CLIENT, toArrayBuffer(await readFile(CLIENT_LOCAL)));

    let launched = false;
    for (const cmd of TERMINAL_CANDIDATES) {
      const bin = cmd.split(" ")[0];
      if ((await sbx.commands.run(`command -v ${bin}`).catch((e) => e)).exitCode === 0) {
        await sbx.commands.run(cmd, { background: true, timeoutMs: 0 });
        console.log(`launched: ${cmd}`);
        launched = true;
        break;
      }
    }
    if (!launched) throw new Error("no terminal emulator in the sandbox");
    await sleep(WINDOW_SETTLE_MS);

    const run = await sh(
      `VERIFY_ARTIFACT_DIR=${REMOTE_ARTIFACTS} ${NODE_DIR}/bin/node ${REMOTE_CLIENT} ${REMOTE_BUNDLE} ${TERMINAL_CENTER[0]} ${TERMINAL_CENTER[1]} '${TYPED_TEXT}'`,
    );
    console.log(`client stderr: ${run.stderr.trim()}`);
    const result = JSON.parse(run.stdout.trim().split("\n").at(-1));
    console.log(JSON.stringify(result));
    await writeFile(join(runDir, "result.json"), JSON.stringify(result, null, 2));
    for (const [i, p] of [result.path1, result.path2].entries()) {
      const bytes = Buffer.from(await sbx.files.read(p, { format: "bytes" }));
      await writeFile(join(runDir, p.split("/").at(-1)), bytes);
      console.log(`downloaded ${i + 1}: ${p} (${bytes.length} bytes)`);
    }
  } finally {
    if (sbx) await sbx.kill();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
