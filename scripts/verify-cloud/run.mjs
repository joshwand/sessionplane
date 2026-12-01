#!/usr/bin/env node
// Checklist-driven verification of the SessionPlane extension in an E2B sandbox.
// Usage: node --env-file="$HOME/.apikeys" scripts/verify-cloud/run.mjs --checklist FILE (--task TASK-ID | --no-task)
//        [--vsix PATH] [--template NAME] [--model ALIAS] [--max-turns N]
// Credentials come from the host environment. E2B_API_KEY reaches only the E2B SDK and
// the host MCP child process; `claude -p` uses the host's Claude login, or CLAUDE_CODE_OAUTH_TOKEN
// when set (CI). VERIFY_RUNS_DIR overrides the artifacts root. Nothing secret is uploaded to the sandbox.
import { parseArgs } from "node:util";
import { spawn, execFileSync } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { TEMPLATE_NAME } from "./template/template.mjs";
import {
  REPO_ROOT, SANDBOX_HOME, defaultRunsDir, electronFlags, createSandbox, installExtension, startRecording,
  stopRecording, launchVsCode, revealAgentView, readRemoteText, toArrayBuffer, REMOTE_FFMPEG_LOG, REMOTE_VSCODE_LOG,
} from "./sandbox.mjs";
import {
  applyEvidenceRule, parseTaskArgs, buildDriverEnv, driverStats, extractJsonObject, driverReportSchema, parseChecklist, reportSchema, summarize,
} from "./run-lib.mjs";

import { viewTask, writeEvidence } from "./evidence.mjs";

const HERE = import.meta.dirname;
const DEFAULT_MODEL = "sonnet";
const DEFAULT_MAX_TURNS = 60;
const DRIVER_TIMEOUT_MS = 20 * 60 * 1000;
const PROMPT_FILE = join(HERE, "driver-prompt.md");
const MCP_BUNDLE = join(HERE, "mcp", "dist", "computer-use-mcp-host.mjs");
// "computer-use" is a reserved server name in Claude Code and is silently not loaded.
const MCP_SERVER_NAME = "verify-display";
const MCP_TOOLS = ["screenshot", "click", "type", "key", "scroll", "move", "wait"].map((t) => `mcp__${MCP_SERVER_NAME}__${t}`);
// Built-in tools the driver must not have; the computer-use tools are its only way to act.
const DISALLOWED_TOOLS = ["Bash", "Edit", "Write", "NotebookEdit", "Read", "Glob", "Grep", "WebFetch", "WebSearch", "Task"];
const FIXTURE_DIR = join(REPO_ROOT, "packages", "transcript", "test", "fixtures");
// Scrubbed transcripts; each file holds a single session, whose id and cwd come from its content.
const FIXTURE_SESSIONS = ["compact-boundary.jsonl", "subagents.jsonl", "compaction-and-patch.jsonl"];
const SANDBOX_CLAUDE_DIR = `${SANDBOX_HOME}/fixture-claude`;
// The extension locates daemon.json only under ~/.sessionplane and ignores SESSIONPLANE_HOME, so the sandbox home must equal that default.
const SANDBOX_SESSIONPLANE_HOME = `${SANDBOX_HOME}/.sessionplane`;
const DAEMON_LOG = `${SANDBOX_SESSIONPLANE_HOME}/daemon.log`;

const mangle = (cwd) => cwd.replace(/[^a-zA-Z0-9]/g, "-");
const timings = {};
const timed = async (name, fn) => {
  const t = Date.now();
  try {
    return await fn();
  } finally {
    timings[name] = (Date.now() - t) / 1000;
    console.log(`[time] ${name}: ${timings[name].toFixed(1)}s`);
  }
};

/** Builds `projects/<mangled cwd>/<session id>.jsonl` upload entries from the repo's scrubbed fixtures. */
async function buildFixtureFiles() {
  const files = [];
  for (const name of FIXTURE_SESSIONS) {
    const data = await readFile(join(FIXTURE_DIR, name));
    const text = data.toString("utf8");
    const sessionId = text.match(/"sessionId":"([^"]+)"/)?.[1];
    const cwd = text.match(/"cwd":"([^"]+)"/)?.[1];
    if (!sessionId || !cwd) throw new Error(`fixture ${name} has no sessionId or cwd`);
    files.push({ path: `${SANDBOX_CLAUDE_DIR}/projects/${mangle(cwd)}/${sessionId}.jsonl`, data: toArrayBuffer(data) });
  }
  return files;
}

function buildVsix(outPath) {
  execFileSync("pnpm", ["-r", "build"], { cwd: REPO_ROOT, stdio: "inherit" });
  execFileSync("pnpm", ["--filter", "./packages/extension", "run", "package", "--out", outPath], { cwd: REPO_ROOT, stdio: "inherit" });
  return outPath;
}

function runDriver({ prompt, args, cwd, env }) {
  return new Promise((resolveRun, reject) => {
    const child = spawn("claude", args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGTERM"), DRIVER_TIMEOUT_MS);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolveRun({ code, stdout, stderr });
    });
    child.stdin.end(prompt);
  });
}

async function main() {
  const { values } = parseArgs({
    options: {
      vsix: { type: "string" },
      checklist: { type: "string" },
      template: { type: "string", default: TEMPLATE_NAME },
      model: { type: "string", default: DEFAULT_MODEL },
      "max-turns": { type: "string", default: String(DEFAULT_MAX_TURNS) },
      live: { type: "boolean", default: false },
      task: { type: "string" },
      "no-task": { type: "boolean", default: false },
    },
  });
  let taskId;
  try {
    ({ taskId } = parseTaskArgs(values));
    if (taskId) viewTask(REPO_ROOT, taskId);
  } catch (e) {
    console.error(`${e.message}${taskId ? `\n(task ${taskId} not found by \`backlog task view\`)` : ""}`);
    process.exit(2);
  }
  if (values.live) {
    console.error("--live is not implemented (TASK-149.5)");
    process.exit(2);
  }
  if (!values.checklist) throw new Error("--checklist FILE is required");
  if (!process.env.E2B_API_KEY) throw new Error("E2B_API_KEY is not set");
  const maxTurns = Number(values["max-turns"]);
  if (!Number.isInteger(maxTurns) || maxTurns < 1) throw new Error("--max-turns must be a positive integer");
  const checklistFile = resolve(values.checklist);
  const checklist = parseChecklist(await readFile(checklistFile, "utf8"));
  if (checklist.length === 0) throw new Error(`checklist ${checklistFile} has no items`);

  const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}`;
  const artifactDir = join(process.env.VERIFY_RUNS_DIR || defaultRunsDir(), runId);
  await mkdir(artifactDir, { recursive: true });
  console.log(`run dir: ${artifactDir}`);

  const vsixPath = values.vsix ? resolve(values.vsix) : await timed("build_vsix", async () => buildVsix(join(artifactDir, "sessionplane.vsix")));
  execFileSync("pnpm", ["build:verify-mcp-host"], { cwd: REPO_ROOT, stdio: "ignore" });
  const fixtures = await buildFixtureFiles();

  const t0 = Date.now();
  let sbx;
  let sandboxId = null;
  let driverOut;
  let driverText = "";
  let driverError = null;
  try {
    sbx = await timed("sandbox_create", () => createSandbox(values.template));
    sandboxId = sbx.sandboxId;
    const bin = await timed("vscode_install", () => installExtension(sbx, { template: values.template, vsixPath }));
    await sbx.files.write(fixtures);
    await sbx.commands.run(`mkdir -p ${SANDBOX_SESSIONPLANE_HOME}`);

    const ffmpeg = await startRecording(sbx);
    const code = await timed("vscode_launch", () =>
      launchVsCode(sbx, {
        bin,
        flags: electronFlags(),
        env: { SESSIONPLANE_CLAUDE_DIR: SANDBOX_CLAUDE_DIR, SESSIONPLANE_HOME: SANDBOX_SESSIONPLANE_HOME },
      }),
    );
    await revealAgentView(sbx);

    // The config references ${E2B_API_KEY} so the key is never written to disk; the sandbox id is not a secret.
    const mcpConfigPath = join(artifactDir, "mcp-config.json");
    await writeFile(
      mcpConfigPath,
      JSON.stringify({
        mcpServers: {
          [MCP_SERVER_NAME]: {
            command: process.execPath,
            args: [MCP_BUNDLE],
            env: { E2B_API_KEY: "${E2B_API_KEY}", E2B_SANDBOX_ID: sandboxId, VERIFY_ARTIFACT_DIR: artifactDir },
          },
        },
      }, null, 2),
    );
    const systemPrompt = await readFile(PROMPT_FILE, "utf8");
    const userPrompt = `Checklist to verify:\n${checklist.map((c, i) => `${i + 1}. ${c}`).join("\n")}`;
    const driverEnv = buildDriverEnv(process.env);
    const args = [
      "-p",
      "--model", values.model,
      "--max-turns", String(maxTurns),
      "--output-format", "json",
      "--mcp-config", mcpConfigPath,
      "--strict-mcp-config",
      "--append-system-prompt", systemPrompt,
      "--allowedTools", ...MCP_TOOLS,
      "--disallowedTools", ...DISALLOWED_TOOLS,
    ];
    const run = await timed("driver", () => runDriver({ prompt: userPrompt, args, cwd: artifactDir, env: driverEnv }));
    await writeFile(join(artifactDir, "driver-output.json"), run.stdout);
    if (run.stderr.trim()) await writeFile(join(artifactDir, "driver-stderr.log"), run.stderr);
    try {
      driverOut = JSON.parse(run.stdout);
      driverText = typeof driverOut.result === "string" ? driverOut.result : "";
    } catch (e) {
      driverError = `driver exit ${run.code}; output is not JSON: ${e.message}`;
    }

    await stopRecording(sbx, ffmpeg, join(artifactDir, "session.mp4"));
    await writeFile(join(artifactDir, "daemon.log"), await readRemoteText(sbx, DAEMON_LOG));
    await writeFile(join(artifactDir, "vscode-stdout.log"), await readRemoteText(sbx, REMOTE_VSCODE_LOG));
    await writeFile(join(artifactDir, "ffmpeg.log"), await readRemoteText(sbx, REMOTE_FFMPEG_LOG));
    await code.kill?.().catch(() => {});
  } finally {
    if (sbx) {
      await sbx.kill().then(
        () => console.log("sandbox killed"),
        (e) => console.error("sandbox kill failed", e),
      );
    }
  }
  timings.total = (Date.now() - t0) / 1000;

  let driverReport = null;
  if (!driverError) {
    try {
      driverReport = driverReportSchema.parse(extractJsonObject(driverText));
    } catch (e) {
      driverError = `driver final message is not a valid report: ${e.message}`;
    }
  }
  const files = new Set(await readdir(artifactDir));
  const items = applyEvidenceRule(checklist, driverReport, (name) => files.has(name));
  const stats = driverStats(driverOut);
  const report = reportSchema.parse({
    runId,
    sandboxId,
    vsix: vsixPath,
    checklistFile,
    items,
    driver: { model: values.model, ...stats, error: stats.error ?? driverError },
    timings,
    allPassed: items.every((i) => i.status === "pass"),
  });
  await writeFile(join(artifactDir, "report.json"), JSON.stringify(report, null, 2));

  console.log(`\n${summarize(report)}`);
  if (report.driver.error) console.log(`driver error: ${report.driver.error}`);
  console.log(`driver: turns=${report.driver.turns} cost=${report.driver.costUsd} duration_ms=${report.driver.durationMs}`);
  console.log(`report: ${join(artifactDir, "report.json")}`);
  const evidence = await writeEvidence({ runDir: artifactDir, repoRoot: REPO_ROOT, taskId });
  console.log(`evidence: ${evidence.evidencePath}`);
  if (evidence.commit.length) console.log(`appended to ${taskId}; commit these:\n  ${evidence.commit.join("\n  ")}`);
  process.exitCode = report.allPassed ? 0 : 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
