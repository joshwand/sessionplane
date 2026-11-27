import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM module without types
import { applyEvidenceRule, buildDriverEnv, driverStats, extractJsonObject, parseChecklist, parseDriverReport, reportSchema } from "./run-lib.mjs";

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
