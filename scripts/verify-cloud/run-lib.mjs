// Pure helpers for run.mjs: checklist parsing, driver output parsing, report
// validation and the evidence rule. No I/O except the injected exists check.
import { z } from "zod";
import { basename, posix, sep } from "node:path";

export const STATUSES = ["pass", "fail", "blocked"];
const SCREENSHOT_NAME = /^\d+-.+\.png$/;
const MODEL_COPY_SUFFIX = ".model.png";

export function parseChecklist(text) {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("#"));
}

export const driverItemSchema = z.object({
  index: z.number().int().positive(),
  status: z.enum(STATUSES),
  evidence: z.string().default(""),
  note: z.string().default(""),
});
export const driverReportSchema = z.object({ items: z.array(driverItemSchema) });

/** Extracts the JSON object from the driver's final message, tolerating a code fence or surrounding prose. */
export function extractJsonObject(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("driver output contains no JSON object");
  return JSON.parse(body.slice(start, end + 1));
}

export function parseDriverReport(text) {
  return driverReportSchema.parse(extractJsonObject(text));
}

/**
 * Builds the final items. Every checklist entry gets a verdict: a missing verdict, a missing
 * or uncited screenshot, or a cited file that is not in the artifact dir becomes `fail`.
 * `exists(name)` reports whether a file with that base name is in the artifact directory.
 */
export function applyEvidenceRule(checklist, driverReport, exists) {
  const byIndex = new Map();
  for (const it of driverReport?.items ?? []) if (!byIndex.has(it.index)) byIndex.set(it.index, it);
  return checklist.map((text, i) => {
    const verdict = byIndex.get(i + 1);
    if (!verdict) {
      return { index: i + 1, item: text, status: "fail", evidence: null, note: "driver returned no verdict for this item" };
    }
    const name = basename(verdict.evidence.trim());
    const valid = SCREENSHOT_NAME.test(name) && !name.endsWith(MODEL_COPY_SUFFIX) && exists(name);
    if (!valid) {
      return {
        index: i + 1,
        item: text,
        status: "fail",
        evidence: null,
        note: `cited screenshot not found in artifact dir (${verdict.evidence}); driver verdict was ${verdict.status}. ${verdict.note}`.trim(),
      };
    }
    return { index: i + 1, item: text, status: verdict.status, evidence: name, note: verdict.note };
  });
}

export const reportSchema = z.object({
  runId: z.string(),
  sandboxId: z.string().nullable(),
  vsix: z.string(),
  checklistFile: z.string(),
  items: z.array(
    z.object({
      index: z.number().int(),
      item: z.string(),
      status: z.enum(STATUSES),
      evidence: z.string().nullable(),
      note: z.string(),
    }),
  ),
  driver: z.object({
    model: z.string(),
    costUsd: z.number().nullable(),
    turns: z.number().nullable(),
    durationMs: z.number().nullable(),
    error: z.string().nullable(),
  }),
  timings: z.record(z.number()),
  allPassed: z.boolean(),
});

/** Pulls cost, turns and duration out of `claude -p --output-format json` output when present. */
export function driverStats(out) {
  const num = (v) => (typeof v === "number" ? v : null);
  return {
    costUsd: num(out?.total_cost_usd),
    turns: num(out?.num_turns),
    durationMs: num(out?.duration_ms),
    error: out?.is_error ? String(out.result ?? out.subtype ?? "driver error") : null,
  };
}

// Variables the driver must not inherit: API keys would bypass the subscription login.
// CLAUDE_CODE_OAUTH_TOKEN is deliberately kept; it is the CI credential for `claude -p`.
export const DRIVER_STRIPPED_ENV = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];

export function buildDriverEnv(env) {
  const out = { ...env };
  for (const k of DRIVER_STRIPPED_ENV) delete out[k];
  return out;
}

// ---- Evidence markdown -------------------------------------------------------------------

export const TASK_ID_PATTERN = /^TASK-\d+(\.\d+)*$/i;
export const EVIDENCE_DIR_NAME = "docs/verify-evidence";
export const EVIDENCE_FILE = "evidence.md";
const EMPTY_CELL = "-";

/** Validates --task / --no-task. Returns `{ taskId }` (null with --no-task) or throws a usage error. */
export function parseTaskArgs({ task, "no-task": noTask }) {
  if (task && noTask) throw new Error("--task and --no-task are mutually exclusive");
  if (noTask) return { taskId: null };
  if (!task) throw new Error("usage: pass --task TASK-ID, or --no-task to skip attaching evidence to a Backlog task");
  if (!TASK_ID_PATTERN.test(task)) throw new Error(`--task ${task} is not a task id like TASK-12 or TASK-12.3`);
  return { taskId: task.toUpperCase() };
}

/** Repo-relative directory that holds the committed PNGs for one run. */
export function evidenceDirFor(taskId, runId) {
  return `${EVIDENCE_DIR_NAME}/${taskId}/${runId}`;
}

/** Extracts the task file path from `backlog task view --plain` output. */
export function parseTaskFilePath(plain) {
  const m = plain.match(/^File: (.+)$/m);
  if (!m) throw new Error("backlog task view output has no File: line");
  return m[1].trim();
}

/** POSIX relative path from `fromDir` to `toPath`, both absolute. */
export function relativeFrom(fromDir, toPath) {
  return posix.relative(fromDir.split(sep).join("/"), toPath.split(sep).join("/"));
}

/** Escapes text for one markdown table cell: pipes are escaped and line breaks become <br>. */
export function escapeCell(text) {
  return String(text ?? "").replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>").trim();
}

/** Percent-encodes a relative path for use inside a markdown link or image target. */
export function encodePath(p) {
  return p.split("/").map((s) => (s === ".." || s === "." ? s : encodeURIComponent(s))).join("/");
}

/** Detects a GitHub Actions run from its environment; returns the run page URL or null. */
export function ciRunUrl(env) {
  const { GITHUB_RUN_ID: id, GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repo } = env;
  return id && server && repo ? `${server}/${repo}/actions/runs/${id}` : null;
}

/** Markdown for session.mp4: the workflow run page in CI, else the local-only absolute path. */
export function mp4Link({ env, mp4Path }) {
  // `mp4Path` is relative to the file being written, so no machine-specific path is emitted.
  const url = ciRunUrl(env);
  if (url) return `[session.mp4](${url}) (workflow artifact \`session.mp4\` on the run page; expires, needs a GitHub login)`;
  return `[session.mp4](${encodePath(mp4Path)}) (local only, not committed)`;
}

/**
 * Builds the evidence markdown. `imageBase` is the directory prefix of the cited PNGs as seen from
 * where the markdown is read: "" for evidence.md in the run dir, the path relative to the task file for notes.
 */
export function buildEvidenceMarkdown({ report, meta, imageBase, mp4Line, reportTarget, reportLocalOnly = false, heading = "Verification evidence" }) {
  const base = imageBase ? `${imageBase.replace(/\/$/, "")}/` : "";
  const verdict = report.allPassed ? "PASS" : "FAIL";
  const driver = report.driver;
  const passed = report.items.filter((i) => i.status === "pass").length;
  const lines = [
    `## ${heading}: ${verdict}`,
    "",
    `- Run: \`${report.runId}\``,
    `- Date: ${meta.date}`,
    `- Git: \`${meta.gitRef}\` @ \`${meta.gitSha}\``,
    `- Model: ${driver.model}`,
    `- Driver: ${driver.turns ?? "n/a"} turns, cost ${driver.costUsd == null ? "n/a" : `$${driver.costUsd.toFixed(4)}`}`,
    `- Result: ${verdict} (${passed}/${report.items.length} items passed)`,
    ...(driver.error ? [`- Driver error: ${escapeCell(driver.error)}`] : []),
    `- Video: ${mp4Line}`,
    `- Report: [report.json](${/^https?:\/\//.test(reportTarget) ? reportTarget : encodePath(reportTarget)})${reportLocalOnly ? " (local only, not committed)" : ""}`,
    "",
    "| # | Item | Status | Note | Screenshot |",
    "| --- | --- | --- | --- | --- |",
  ];
  for (const it of report.items) {
    const shot = it.evidence ? `![${escapeCell(it.evidence)}](${encodePath(base + it.evidence)})` : EMPTY_CELL;
    lines.push(`| ${it.index} | ${escapeCell(it.item)} | ${it.status} | ${escapeCell(it.note) || EMPTY_CELL} | ${shot} |`);
  }
  return `${lines.join("\n")}\n`;
}

/** Distinct cited screenshot names, in checklist order. */
export function citedScreenshots(report) {
  return [...new Set(report.items.map((i) => i.evidence).filter(Boolean))];
}

export function summarize(report) {
  return report.items
    .map(
      (it) =>
        `${it.status.toUpperCase().padEnd(7)} ${it.index}. ${it.item}${it.evidence ? ` [${it.evidence}]` : ""}${it.note ? `\n        ${it.note}` : ""}`,
    )
    .join("\n");
}

// ---- Attaching a GitHub Actions run -------------------------------------------------------

export const GH_RUN_FIELDS = "url,headSha,headBranch,status,conclusion,createdAt";
export const CI_ARTIFACT_NAME = "verify-cloud-run";
const GIT_SHA_LENGTH = 12;

/** Throws unless the run has finished; a failed run is still attachable (its evidence is the point). */
export function assertRunFinished(run) {
  if (run.status !== "completed") throw new Error(`run ${run.url} is ${run.status}, not completed; wait for it to finish`);
}

/** Maps `gh run view --json` output to the evidence meta (date, gitRef, gitSha). */
export function metaFromGhRun(run) {
  return { date: String(run.createdAt).slice(0, 10), gitRef: run.headBranch, gitSha: String(run.headSha).slice(0, GIT_SHA_LENGTH) };
}

/** Environment that makes `ciRunUrl` / `mp4Link` point at the given workflow run page. */
export function envFromRunUrl(url) {
  const m = String(url).match(/^(https?:\/\/[^/]+)\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)/);
  if (!m) throw new Error(`not a GitHub Actions run URL: ${url}`);
  return { GITHUB_SERVER_URL: m[1], GITHUB_REPOSITORY: m[2], GITHUB_RUN_ID: m[3] };
}

/** Parses the positional gh run id (digits only). */
export function parseRunId(id) {
  if (!/^\d+$/.test(String(id ?? ""))) throw new Error("usage: verify-cloud:attach <gh-run-id> --task TASK-ID");
  return String(id);
}
