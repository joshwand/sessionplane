// Pure helpers for run.mjs: checklist parsing, driver output parsing, report
// validation and the evidence rule. No I/O except the injected exists check.
import { z } from "zod";
import { basename } from "node:path";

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

export function summarize(report) {
  return report.items
    .map(
      (it) =>
        `${it.status.toUpperCase().padEnd(7)} ${it.index}. ${it.item}${it.evidence ? ` [${it.evidence}]` : ""}${it.note ? `\n        ${it.note}` : ""}`,
    )
    .join("\n");
}
