// Writes the readable evidence for one verify-cloud run directory: evidence.md in the run dir and,
// when a Backlog task is given, committed-ready PNG copies plus the same evidence appended to the task notes.
// Takes a run directory so `verify-cloud:attach` can reuse it on a downloaded CI artifact.
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  EVIDENCE_FILE, ciRunUrl, buildEvidenceMarkdown, citedScreenshots, evidenceDirFor, mp4Link, parseTaskFilePath, relativeFrom, reportSchema,
} from "./run-lib.mjs";

const REPORT_FILE = "report.json";
const MP4_FILE = "session.mp4";
const GIT_SHA_LENGTH = 12;

/** Runs `backlog task view` and returns the plain output; throws when the task does not exist. */
export function viewTask(repoRoot, taskId) {
  return execFileSync("backlog", ["task", "view", taskId, "--plain"], { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

export function gitMeta(repoRoot, now = new Date()) {
  const git = (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
  return {
    date: now.toISOString().slice(0, 10),
    gitRef: git("rev-parse", "--abbrev-ref", "HEAD"),
    gitSha: git("rev-parse", `--short=${GIT_SHA_LENGTH}`, "HEAD"),
  };
}

/**
 * Writes `<runDir>/evidence.md`. With `taskId`, also copies the cited PNGs to
 * docs/verify-evidence/<taskId>/<runId>/ and appends the evidence to the task notes.
 * `remoteRunUrl` (attach of a CI run) makes the report link point at the workflow run page.
 * Returns the repo-relative paths the caller should commit.
 */
export async function writeEvidence({ runDir, repoRoot, taskId = null, env = process.env, meta = gitMeta(repoRoot), append = appendNotes, remoteRunUrl = null }) {
  const report = reportSchema.parse(JSON.parse(await readFile(join(runDir, REPORT_FILE), "utf8")));
  const evidencePath = join(runDir, EVIDENCE_FILE);
  const runMp4Line = mp4Link({ env, mp4Path: MP4_FILE });
  await writeFile(evidencePath, buildEvidenceMarkdown({ report, meta, imageBase: "", mp4Line: runMp4Line, reportTarget: REPORT_FILE }));
  const result = { evidencePath, commit: [] };
  if (!taskId) return result;

  const relDir = evidenceDirFor(taskId, report.runId);
  const destDir = join(repoRoot, relDir);
  await mkdir(destDir, { recursive: true });
  for (const name of citedScreenshots(report)) await copyFile(join(runDir, name), join(destDir, name));

  const taskFile = parseTaskFilePath(viewTask(repoRoot, taskId));
  const imageBase = relativeFrom(dirname(taskFile), destDir);
  // The run dir is untracked, so notes link to its files relative to the task file.
  const taskDir = dirname(taskFile);
  const runRel = relativeFrom(taskDir, resolve(runDir));
  // A downloaded CI artifact lives in a temp dir, so its notes link to the workflow run page instead.
  const notesMp4Line = mp4Link({ env, mp4Path: `${runRel}/${MP4_FILE}` });
  const notes = buildEvidenceMarkdown({
    report, meta, imageBase, mp4Line: notesMp4Line,
    reportTarget: remoteRunUrl ?? `${runRel}/${REPORT_FILE}`, reportLocalOnly: !remoteRunUrl && !ciRunUrl(env),
  });
  await append(repoRoot, taskId, notes);
  result.commit = [relDir, taskFile];
  result.taskFile = taskFile;
  result.notes = notes;
  return result;
}

function appendNotes(repoRoot, taskId, notes) {
  execFileSync("backlog", ["task", "edit", taskId, "--append-notes", notes], { cwd: repoRoot, stdio: ["ignore", "pipe", "inherit"] });
}
