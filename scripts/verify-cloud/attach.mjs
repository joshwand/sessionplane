#!/usr/bin/env node
// Attaches a GitHub Actions verify-cloud run's evidence to a Backlog task.
// Usage: pnpm verify-cloud:attach <gh-run-id> --task TASK-ID
// Needs an authenticated `gh`. Downloads the `verify-cloud-run` artifact to a temp dir outside the repo,
// then runs writeEvidence on each run dir in it. MP4 and report links point at the workflow run page.
import { parseArgs } from "node:util";
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REPO_ROOT } from "./sandbox.mjs";
import { CI_ARTIFACT_NAME, GH_RUN_FIELDS, assertRunFinished, envFromRunUrl, metaFromGhRun, parseRunId, parseTaskArgs } from "./run-lib.mjs";
import { viewTask, writeEvidence } from "./evidence.mjs";

const REPORT_FILE = "report.json";

const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** Run dirs (those holding report.json) directly under the downloaded artifact root. */
async function findRunDirs(root) {
  const dirs = [];
  for (const name of await readdir(root)) {
    const dir = join(root, name);
    if ((await stat(dir)).isDirectory() && (await readdir(dir)).includes(REPORT_FILE)) dirs.push(dir);
  }
  return dirs;
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { task: { type: "string" } } });
  let taskId, runId;
  try {
    runId = parseRunId(positionals[0]);
    ({ taskId } = parseTaskArgs({ task: values.task }));
    viewTask(REPO_ROOT, taskId);
  } catch (e) {
    console.error(`${e.message}${taskId ? `\n(task ${taskId} not found by \`backlog task view\`)` : ""}`);
    process.exit(2);
  }

  const run = JSON.parse(gh("run", "view", runId, "--json", GH_RUN_FIELDS));
  assertRunFinished(run);
  const tmp = await mkdtemp(join(tmpdir(), "verify-cloud-attach-"));
  try {
    try {
      gh("run", "download", runId, "-n", CI_ARTIFACT_NAME, "-D", tmp);
    } catch (e) {
      throw new Error(`run ${run.url} has no downloadable '${CI_ARTIFACT_NAME}' artifact (missing or expired): ${String(e.stderr ?? e.message).trim()}`);
    }
    const runDirs = await findRunDirs(tmp);
    if (!runDirs.length) throw new Error(`artifact '${CI_ARTIFACT_NAME}' of ${run.url} contains no run directory with ${REPORT_FILE}`);
    const commit = new Set();
    for (const runDir of runDirs) {
      const result = await writeEvidence({ runDir, repoRoot: REPO_ROOT, taskId, env: envFromRunUrl(run.url), meta: metaFromGhRun(run), remoteRunUrl: run.url });
      result.commit.forEach((p) => commit.add(p));
    }
    console.log(`appended ${runDirs.length} run(s) to ${taskId}; commit these:\n  ${[...commit].join("\n  ")}`);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
