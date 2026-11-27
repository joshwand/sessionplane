import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM module without types
import {
  applyEvidenceRule, buildDriverEnv, driverStats, extractJsonObject, parseChecklist, parseDriverReport, reportSchema,
  buildEvidenceMarkdown, parseTaskArgs, evidenceDirFor, relativeFrom, parseTaskFilePath, mp4Link, ciRunUrl, citedScreenshots,
  assertRunFinished, metaFromGhRun, envFromRunUrl, parseRunId,
} from "./run-lib.mjs";

describe("evidence markdown", () => {
  const report = {
    runId: "2026-01-01T00-00-00-000Z-1", sandboxId: null, vsix: "x", checklistFile: "c",
    items: [
      { index: 1, item: "a | b", status: "pass", evidence: "001-a b.png", note: "line1\nline2 | x" },
      { index: 2, item: "two", status: "fail", evidence: null, note: "" },
    ],
    driver: { model: "sonnet", costUsd: 1.5, turns: 7, durationMs: 1, error: null },
    timings: {}, allPassed: false,
  };
  const meta = { date: "2026-01-01", gitRef: "main", gitSha: "abc1234" };

  it("validates --task and --no-task", () => {
    expect(parseTaskArgs({ task: "task-149.8" })).toEqual({ taskId: "TASK-149.8" });
    expect(parseTaskArgs({ "no-task": true })).toEqual({ taskId: null });
    expect(() => parseTaskArgs({})).toThrow(/usage/);
    expect(() => parseTaskArgs({ task: "TASK-1", "no-task": true })).toThrow(/exclusive/);
    expect(() => parseTaskArgs({ task: "nope" })).toThrow(/not a task id/);
  });

  it("computes image paths relative to the task file", () => {
    const png = `/repo/${evidenceDirFor("TASK-149.8", "run1")}`;
    expect(relativeFrom("/repo/.backlog/tasks", png)).toBe("../../docs/verify-evidence/TASK-149.8/run1");
  });

  it("parses the task file path", () => {
    expect(parseTaskFilePath("File: /r/.backlog/tasks/task-1 - x.md\n\nTask")).toBe("/r/.backlog/tasks/task-1 - x.md");
    expect(() => parseTaskFilePath("nothing")).toThrow();
  });

  it("escapes pipes and newlines and encodes spaces in image targets", () => {
    const md = buildEvidenceMarkdown({ report, meta, imageBase: "../../docs/e/T/r", mp4Line: "mp4", reportTarget: "report.json" });
    expect(md).toContain("| 1 | a \\| b | pass | line1<br>line2 \\| x | ![001-a b.png](../../docs/e/T/r/001-a%20b.png) |");
    expect(md).toContain("| 2 | two | fail | - | - |");
    expect(md).toContain("## Verification evidence: FAIL");
    expect(md).toContain("7 turns, cost $1.5000");
  });

  it("links the MP4 locally or to the CI run page", () => {
    const local = mp4Link({ env: {}, mp4Path: "../../.verify-runs/r 1/session.mp4" });
    expect(local).toBe("[session.mp4](../../.verify-runs/r%201/session.mp4) (local only, not committed)");
    const md = buildEvidenceMarkdown({
      report, meta, imageBase: "../../docs/e/T/r", mp4Line: local, reportTarget: "../../.verify-runs/r/report.json", reportLocalOnly: true,
    });
    expect(md).not.toMatch(/file:\/\/|\(\/|`\/|\/Users\//);
    expect(md).toContain("[report.json](../../.verify-runs/r/report.json) (local only, not committed)");
    const ci = mp4Link({ env: { GITHUB_RUN_ID: "9", GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "o/r" }, mp4Path: "/x" });
    expect(ci).toContain("https://github.com/o/r/actions/runs/9");
    expect(ciRunUrl({ GITHUB_RUN_ID: "9" })).toBeNull();
  });

  it("lists distinct cited screenshots", () => {
    expect(citedScreenshots(report)).toEqual(["001-a b.png"]);
  });
});

describe("parseChecklist", () => {
  it("keeps one item per non-empty, non-comment line", () => {
    expect(parseChecklist("  first item \n\n# note\nsecond\r\n")).toEqual(["first item", "second"]);
  });
});

describe("driver output parsing", () => {
  const json = '{"items":[{"index":1,"status":"pass","evidence":"001-a.png","note":"ok"}]}';
  it("accepts bare, fenced and prose-wrapped JSON", () => {
    for (const text of [json, "```json\n" + json + "\n```", "Done.\n" + json]) {
      expect(parseDriverReport(text).items[0].status).toBe("pass");
    }
  });
  it("rejects missing JSON and invalid status", () => {
    expect(() => extractJsonObject("no json here")).toThrow();
    expect(() => parseDriverReport('{"items":[{"index":1,"status":"maybe","evidence":"x"}]}')).toThrow();
  });
});

describe("applyEvidenceRule", () => {
  const files = new Set(["001-a.png", "002-b.png"]);
  const exists = (n: string) => files.has(n);
  const checklist = ["one", "two", "three", "four"];
  const report = {
    items: [
      { index: 1, status: "pass", evidence: "001-a.png", note: "" },
      { index: 2, status: "pass", evidence: "/tmp/run/009-gone.png", note: "claimed" },
      { index: 3, status: "blocked", evidence: "/x/y/002-b.png", note: "cannot open" },
    ],
  };
  const out = applyEvidenceRule(checklist, report, exists);
  it("keeps verdicts whose screenshot exists, resolving by base name", () => {
    expect(out[0]).toMatchObject({ status: "pass", evidence: "001-a.png" });
    expect(out[2]).toMatchObject({ status: "blocked", evidence: "002-b.png" });
  });
  it("fails an item citing a missing screenshot and keeps the claim in the note", () => {
    expect(out[1].status).toBe("fail");
    expect(out[1].note).toContain("009-gone.png");
  });
  it("fails an item with no verdict", () => {
    expect(out[3]).toMatchObject({ status: "fail", evidence: null });
  });
  it("rejects model copies and non-screenshot names as evidence", () => {
    const names = new Set(["001-a.png.model.png", "notes.txt"]);
    for (const evidence of ["001-a.png.model.png", "notes.txt"]) {
      const r = applyEvidenceRule(["x"], { items: [{ index: 1, status: "pass", evidence, note: "" }] }, (n: string) => names.has(n));
      expect(r[0].status).toBe("fail");
    }
  });
  it("fails every item when the driver report is absent", () => {
    expect(applyEvidenceRule(["a", "b"], null, exists).map((i: { status: string }) => i.status)).toEqual(["fail", "fail"]);
  });
});

describe("report schema and driver stats", () => {
  it("validates a complete report", () => {
    const report = {
      runId: "r",
      sandboxId: "s",
      vsix: "v.vsix",
      checklistFile: "c.txt",
      items: [{ index: 1, item: "a", status: "pass", evidence: "001-a.png", note: "" }],
      driver: { model: "sonnet", ...driverStats({ total_cost_usd: 0.5, num_turns: 3, duration_ms: 1000 }) },
      timings: { total: 1 },
      allPassed: true,
    };
    expect(reportSchema.parse(report).driver).toEqual({ model: "sonnet", costUsd: 0.5, turns: 3, durationMs: 1000, error: null });
    expect(() => reportSchema.parse({ ...report, items: [{ ...report.items[0], status: "ok" }] })).toThrow();
  });
  it("reports driver errors and tolerates missing stats", () => {
    expect(driverStats({ is_error: true, result: "boom" })).toEqual({ costUsd: null, turns: null, durationMs: null, error: "boom" });
    expect(driverStats(undefined).error).toBeNull();
  });
});

describe("buildDriverEnv", () => {
  it("strips API keys, keeps the OAuth token and other variables, and does not mutate the input", () => {
    const input = { ANTHROPIC_API_KEY: "a", ANTHROPIC_AUTH_TOKEN: "b", CLAUDE_CODE_OAUTH_TOKEN: "c", PATH: "/bin" };
    const out = buildDriverEnv(input);
    expect(out).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: "c", PATH: "/bin" });
    expect(input.ANTHROPIC_API_KEY).toBe("a");
  });
});

describe("attach helpers", () => {
  const run = { url: "https://github.com/o/r/actions/runs/123", headSha: "b901de5b014d4bac25b268109104dab30b736239", headBranch: "main", status: "completed", conclusion: "success", createdAt: "2026-11-27T01:02:03Z" };
  it("maps gh run json to meta", () => {
    expect(metaFromGhRun(run)).toEqual({ date: "2026-11-27", gitRef: "main", gitSha: "b901de5b014d" });
  });
  it("refuses unfinished runs", () => {
    expect(() => assertRunFinished({ ...run, status: "in_progress" })).toThrow(/in_progress/);
    expect(() => assertRunFinished(run)).not.toThrow();
  });
  it("derives CI env from the run url", () => {
    const env = envFromRunUrl(run.url);
    expect(ciRunUrl(env)).toBe(run.url);
    expect(() => envFromRunUrl("nope")).toThrow(/run URL/);
  });
  it("validates the run id", () => {
    expect(parseRunId("45947178724")).toBe("45947178724");
    expect(() => parseRunId("abc")).toThrow(/usage/);
    expect(() => parseRunId(undefined)).toThrow(/usage/);
  });
});

describe("remote report link", () => {
  it("keeps an https report target unencoded", () => {
    const md = buildEvidenceMarkdown({
      report: { runId: "r", items: [], driver: { model: "m", costUsd: null, turns: null, error: null }, allPassed: true },
      meta: { date: "d", gitRef: "main", gitSha: "abc" }, imageBase: "", mp4Line: "x", reportTarget: "https://github.com/o/r/actions/runs/1",
    });
    expect(md).toContain("[report.json](https://github.com/o/r/actions/runs/1)");
  });
});
