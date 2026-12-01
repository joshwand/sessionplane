#!/usr/bin/env node
// Live check for the host-side entry: create a sessionplane-verify sandbox, spawn the
// host MCP server on this machine as a stdio server pointed at it, drive a
// terminal through MCP, and time each tool.
// Usage: pnpm build:verify-mcp-host && node --env-file="$HOME/.apikeys" scripts/verify-cloud/mcp/host-live-check.mjs
import { Sandbox } from "@e2b/desktop";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TEMPLATE_NAME } from "../template/template.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const BUNDLE = join(HERE, "dist", "computer-use-mcp-host.mjs");
const RESOLUTION = [1600, 900];
const SANDBOX_TIMEOUT_MS = 10 * 60 * 1000;
const WINDOW_POS = [100, 100];
const TERMINAL_CMD = `xfce4-terminal --geometry=80x24+${WINDOW_POS[0]}+${WINDOW_POS[1]}`;
const TERMINAL_CENTER = [420, 300];
const WINDOW_SETTLE_MS = 4000;
const TYPE_SETTLE_MS = 1500;
const TYPED_TEXT = "echo hello-from-host";
const REPS = 5;
const PASSTHROUGH_ENV = ["PATH", "HOME", "E2B_API_KEY", "E2B_DOMAIN"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function main() {
  if (!process.env.E2B_API_KEY) throw new Error("E2B_API_KEY is not set");
  const gitCommonDir = resolve(HERE, execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: HERE }).toString().trim());
  const runDir = join(dirname(gitCommonDir), ".verify-runs", `host-live-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  await mkdir(runDir, { recursive: true });
  console.log(`run dir: ${runDir}`);

  let sbx;
  let client;
  try {
    sbx = await Sandbox.create(TEMPLATE_NAME, { resolution: RESOLUTION, timeoutMs: SANDBOX_TIMEOUT_MS });
    console.log(`sandbox ${sbx.sandboxId}`);
    await sbx.commands.run(TERMINAL_CMD, { background: true, timeoutMs: 0 });
    await sleep(WINDOW_SETTLE_MS);

    const env = Object.fromEntries(PASSTHROUGH_ENV.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
    client = new Client({ name: "host-live-check", version: "0" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [BUNDLE],
        env: { ...env, E2B_SANDBOX_ID: sbx.sandboxId, VERIFY_ARTIFACT_DIR: runDir },
        stderr: "inherit",
      }),
    );
    console.log("tools:", (await client.listTools()).tools.map((t) => t.name).join(", "));

    const timings = { screenshot: [], click: [], type: [], key: [] };
    const call = async (name, args = {}) => {
      const t = performance.now();
      const r = await client.callTool({ name, arguments: args });
      const ms = Math.round(performance.now() - t);
      if (r.isError) throw new Error(`${name} failed: ${JSON.stringify(r.content)}`);
      timings[name]?.push(ms);
      return r.content;
    };
    const textOf = (c) => c.find((x) => x.type === "text").text;

    const first = textOf(await call("screenshot", { label: "before" }));
    const m = /\((\d+)x(\d+)\); image shown is (\d+)x(\d+)/.exec(first);
    const [dw, dh, iw, ih] = m.slice(1).map(Number);
    const cx = Math.round((TERMINAL_CENTER[0] * iw) / dw);
    const cy = Math.round((TERMINAL_CENTER[1] * ih) / dh);
    await call("click", { x: cx, y: cy });
    await call("type", { text: TYPED_TEXT });
    await call("key", { keys: "Return" });
    await call("wait", { ms: TYPE_SETTLE_MS });
    const second = textOf(await call("screenshot", { label: "after-typing" }));
    console.log(first, "\n", second);

    for (let i = 1; i < REPS; i++) await call("screenshot", { label: `rep-${i}` });
    for (let i = 1; i < REPS; i++) await call("click", { x: cx, y: cy });
    for (let i = 1; i < REPS; i++) await call("type", { text: "#" });
    for (let i = 1; i < REPS; i++) await call("key", { keys: "shift" });

    const summary = Object.fromEntries(
      Object.entries(timings).map(([k, v]) => [k, { n: v.length, minMs: Math.min(...v), medianMs: median(v), maxMs: Math.max(...v), samplesMs: v }]),
    );
    await writeFile(join(runDir, "latency.json"), JSON.stringify(summary, null, 2));
    console.log("tool      n   min  median   max (ms)");
    for (const [k, s] of Object.entries(summary)) {
      console.log(`${k.padEnd(10)}${String(s.n).padStart(2)}${String(s.minMs).padStart(6)}${String(s.medianMs).padStart(8)}${String(s.maxMs).padStart(7)}`);
    }
  } finally {
    await client?.close().catch(() => {});
    if (sbx) await sbx.kill();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
