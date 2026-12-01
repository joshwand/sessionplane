// Bounded, historical Claude subagent discovery.  This has no server or
// TaskRegistry dependency: callers reconcile these provider sightings later.
import { readdir } from 'node:fs/promises';
import { agentIdFromToolResult, listSidecars, readHead, readTailLines, subagentsDirFor, type SidecarRef } from '@sessionplane/transcript';

import type { TaskObservation } from './task-registry.js';

const DEFAULT_PER_TRANSCRIPT_BYTES = 64 * 1024;
const DEFAULT_TOTAL_BYTES = 1024 * 1024;

export interface ClaudeTaskDiscoveryOptions {
  perTranscriptBytes?: number;
  totalBytes?: number;
  listSidecars?: typeof listSidecars;
  readHead?: typeof readHead;
  /** Strict byte-capped tail reader; unlike jsonl-tail's paging reader this
   * cannot scan past the adapter's total discovery budget. */
  readTailLines?: typeof readTailLines;
}

export interface ClaudeTaskDiscovery {
  observations: TaskObservation[];
  discoveryComplete: boolean;
}

interface Spawn { toolUseId: string; ownerAgentId?: string; input: Record<string, unknown>; }
interface Result { toolUseId: string; agentId: string; ownerAgentId?: string; async: boolean; }

/**
 * Read bounded head/tail windows of the root and every sidecar.  A tool use
 * only proves parentage when it occurs in an actual assistant Agent/Task call;
 * metadata and matching result records merely identify that same call.
 */
export async function discoverClaudeTasks(
  rootSessionId: string,
  transcriptPath: string,
  options: ClaudeTaskDiscoveryOptions = {},
): Promise<ClaudeTaskDiscovery> {
  const perTranscriptBytes = positive(options.perTranscriptBytes, DEFAULT_PER_TRANSCRIPT_BYTES);
  const totalBytes = positive(options.totalBytes, DEFAULT_TOTAL_BYTES);
  const list = options.listSidecars ?? listSidecars;
  const head = options.readHead ?? readHead;
  const tail = options.readTailLines ?? readTailLines;
  let complete = true;
  let remaining = totalBytes;
  let refs: SidecarRef[];
  // listSidecars deliberately turns every directory error into an empty list
  // for old callers. Discovery coverage cannot do that: a missing directory
  // is a valid empty source, but ENOTDIR/EACCES means the source was unseen.
  if (options.listSidecars === undefined && !await sidecarDirectoryReadable(transcriptPath)) {
    return { observations: [], discoveryComplete: false };
  }
  try { refs = await list(transcriptPath); } catch { return { observations: [], discoveryComplete: false }; }

  const sources = [{ path: transcriptPath, agentId: undefined as string | undefined }, ...refs.map((ref) => ({ path: ref.jsonlPath, agentId: ref.agentId }))];
  const spawns: Spawn[] = [];
  const results: Result[] = [];
  for (const source of sources) {
    if (remaining < 2) { complete = false; continue; }
    const budget = Math.min(perTranscriptBytes, remaining);
    if (budget < 2) { complete = false; continue; }
    // Reserve before opening either window. A failed read must still consume
    // its allowance, otherwise repeated failures could exceed the total cap.
    remaining -= budget;
    // Split the budget: spawn calls tend to be near the head, while their
    // result can arrive at the end. Both windows are always byte-bounded.
    const headBudget = Math.max(1, Math.floor(budget / 2));
    const tailBudget = budget - headBudget;
    try {
      const first = await head(source.path, headBudget);
      // A complete head is already the whole source.  Do not spend a second
      // read (or mistake its deliberately short tail window for truncation).
      const last = first.complete ? undefined : await tail(source.path, tailBudget);
      if (!first.complete) complete = false;
      // A complete head already contains every physical record.  Keeping the
      // tail too would manufacture a duplicate spawn from the same line.
      const parsedHead = parseRecords(first.lines);
      const parsedTail = last ? parseRecords(last) : { records: [], malformed: false };
      if (parsedHead.malformed || parsedTail.malformed) complete = false;
      const records = mergeWindows(parsedHead.records, parsedTail.records);
      for (const record of records) {
        const message = object(record.message);
        const content = Array.isArray(message?.content) ? message.content : [];
        if (record.type === 'assistant' && message?.role === 'assistant') {
          for (const block of content) {
            const value = object(block);
            if (value?.type !== 'tool_use' || (value.name !== 'Agent' && value.name !== 'Task') || typeof value.id !== 'string') continue;
            spawns.push({ toolUseId: value.id, ...(source.agentId ? { ownerAgentId: source.agentId } : {}), input: object(value.input) ?? {} });
          }
        }
        if (record.type === 'user') for (const block of content) {
          const value = object(block);
          if (value?.type !== 'tool_result' || typeof value.tool_use_id !== 'string') continue;
          const agentId = agentIdFromToolResult(text(value.content));
          // The record's structured toolUseResult (not the result text) says
          // whether Claude Code launched the agent asynchronously.
          const launch = object(record.toolUseResult);
          const async = launch?.isAsync === true || launch?.status === 'async_launched';
          if (agentId) results.push({ toolUseId: value.tool_use_id, agentId, async, ...(source.agentId ? { ownerAgentId: source.agentId } : {}) });
          else if (async) results.push({ toolUseId: value.tool_use_id, agentId: string(launch?.agentId) ?? '', async, ...(source.agentId ? { ownerAgentId: source.agentId } : {}) });
        }
      }
    } catch { complete = false; }
  }

  const observations = refs.map((ref) => observationFor(ref, rootSessionId, spawns, results));
  // A known sidecar without a unique evidence-backed owner remains visible,
  // but coverage cannot claim that recursive ancestry was fully recovered.
  if (observations.some((observation) => observation.parent === undefined)) complete = false;
  return { observations, discoveryComplete: complete };
}

function observationFor(ref: SidecarRef, root: string, spawns: Spawn[], results: Result[]): TaskObservation {
  const candidates = spawns.filter((spawn) => spawn.toolUseId === ref.toolUseId || results.some((result) => result.agentId === ref.agentId && result.toolUseId === spawn.toolUseId && result.ownerAgentId === spawn.ownerAgentId));
  // A duplicate tool id / result is explicitly ambiguous; never select an
  // owner by depth, source order, or timestamps.
  const spawn = candidates.length === 1 ? candidates[0] : undefined;
  const background = spawn !== undefined && (spawn.input.run_in_background === true
    || results.some((result) => result.async && result.toolUseId === spawn.toolUseId && result.ownerAgentId === spawn.ownerAgentId));
  const parent = spawn === undefined ? undefined : spawn.ownerAgentId === undefined
    ? { kind: 'session' as const, sessionId: root }
    : { kind: 'task' as const, rootSessionId: root, identity: { provider: 'claude', ownerSessionId: root, providerTaskId: spawn.ownerAgentId, executionId: null } };
  const label = ref.description ?? string(spawn?.input.description) ?? `subagent ${ref.agentId.slice(0, 8)}`;
  const summary = { taskId: ref.agentId, kind: 'subagent' as const, label, state: 'closed' as const, origin: 'transcript' as const,
    ...(ref.toolUseId ? { toolUseId: ref.toolUseId } : {}), ...(ref.agentType ? { agentType: ref.agentType } : {}), ...(ref.model ? { model: ref.model } : {}) };
  return { rootSessionId: root, provider: 'claude', ownerSessionId: root, providerTaskId: ref.agentId, executionId: null, summary,
    ...(parent ? { parent } : {}), lifetime: background ? 'background' : 'unknown',
    relationToOwnerTurn: background ? 'non-blocking' : 'unknown', observation: 'historical',
    control: { canStop: false, canOpenTranscript: true, stopScope: 'unknown' }, transcript: { sessionId: root, agentId: ref.agentId } };
}

function parseRecords(lines: string[]): { records: Record<string, unknown>[]; malformed: boolean } { const records: Record<string, unknown>[] = []; let malformed = false; for (const line of lines) { try { const value = JSON.parse(line); if (value && typeof value === 'object' && !Array.isArray(value)) records.push(value as Record<string, unknown>); else malformed = true; } catch { malformed = true; } } return { records, malformed }; }
/** Remove only UUID-addressable overlap; separate records (even identical ones)
 * stay separate so genuine duplicate spawns remain ambiguous. */
function mergeWindows(head: Record<string, unknown>[], tail: Record<string, unknown>[]): Record<string, unknown>[] { const seen = new Set(head.map((record) => string(record.uuid)).filter((id): id is string => id !== undefined)); return [...head, ...tail.filter((record) => { const id = string(record.uuid); if (!id) return true; if (seen.has(id)) return false; seen.add(id); return true; })]; }
function object(value: unknown): Record<string, unknown> | undefined { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined; }
function string(value: unknown): string | undefined { return typeof value === 'string' ? value : undefined; }
function text(value: unknown): string { if (typeof value === 'string') return value; if (!Array.isArray(value)) return ''; return value.map((part) => string(object(part)?.text) ?? '').join('\n'); }
function positive(value: number | undefined, fallback: number): number { return value !== undefined && Number.isSafeInteger(value) && value >= 1 ? value : fallback; }
async function sidecarDirectoryReadable(transcriptPath: string): Promise<boolean> {
  try { await readdir(subagentsDirFor(transcriptPath)); return true; }
  catch (error: unknown) { return (error as { code?: unknown }).code === 'ENOENT'; }
}
