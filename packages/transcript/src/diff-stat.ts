// Edit footprint of a single file-tool result: the +added/-removed line counts
// Claude Code writes into toolUseResult.structuredPatch next to every file
// edit. Lives here rather than in the daemon because both readers of a
// transcript need it — the bounded head scan in ClaudeStore, which can prove a
// session's totals for a small transcript, and the daemon's incremental index,
// which handles the transcripts too large for that scan.

import type { SessionDiffStat } from '@sessionplane/protocol';

import type { RawStructuredPatchHunk } from './raw.js';

/** Line counts carried by one file-tool result, or undefined for other tools. */
export function diffStatOfToolResult(result: unknown): SessionDiffStat | undefined {
  if (typeof result !== 'object' || result === null) return undefined;
  const record = result as {
    type?: unknown;
    filePath?: unknown;
    content?: unknown;
    originalFile?: unknown;
    structuredPatch?: unknown;
  };
  const filePath = typeof record.filePath === 'string' ? record.filePath : undefined;
  if (filePath === undefined) return undefined;
  const hunks = Array.isArray(record.structuredPatch)
    ? (record.structuredPatch as RawStructuredPatchHunk[])
    : undefined;

  // Writing a new file records an empty patch and carries the whole file as
  // content instead, so the patch alone would score the write as zero lines.
  // The missing-key case is defensive rather than observed: a survey of all
  // 1249 transcripts in ~/.claude/projects (2026-08) found 1154 type='create'
  // results and every one of them carried structuredPatch: [], so no CC build
  // in that corpus omits the key. The 14 results carrying a filePath with no
  // structuredPatch at all were ExitPlanMode payloads — {plan, isAgent,
  // filePath}, no type — which edit nothing. That is why this branch keys on
  // the type discriminator and not on the absence of a patch: relaxing it to
  // "no patch means a create" would sweep plans into the edit totals.
  if (record.type === 'create' && (hunks === undefined || hunks.length === 0)) {
    return {
      added: countLines(record.content),
      removed: countLines(record.originalFile),
      files: 1,
    };
  }
  if (hunks === undefined) return undefined;

  let added = 0;
  let removed = 0;
  for (const hunk of hunks) {
    if (!Array.isArray(hunk?.lines)) continue;
    for (const line of hunk.lines) {
      if (typeof line !== 'string') continue;
      if (line.startsWith('+')) added += 1;
      else if (line.startsWith('-')) removed += 1;
    }
  }
  return { added, removed, files: 1 };
}

/** The file path a diff-stat-bearing tool result touched. */
export function diffStatFilePath(result: unknown): string | undefined {
  if (typeof result !== 'object' || result === null) return undefined;
  const filePath = (result as { filePath?: unknown }).filePath;
  return typeof filePath === 'string' ? filePath : undefined;
}

function countLines(value: unknown): number {
  if (typeof value !== 'string' || value.length === 0) return 0;
  const withoutTrailingNewline = value.endsWith('\n') ? value.slice(0, -1) : value;
  return withoutTrailingNewline.split('\n').length;
}
