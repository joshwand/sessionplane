// Load a full session (main chain + subagent sidecars) into ChatItems.
// Reads line-by-line via streams — bounded memory per line, never the whole
// file in one buffer. Windowed tail-loading for huge files layers on top later.

import { createReadStream } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';

import type { ChatItem } from '@vsagent/protocol';

import { readTailLines } from './io.js';
import { parseLine, type ParsedLine } from './parser.js';
import { reduceChain, type SubagentSource } from './reduce.js';
import { activeChain, buildTree } from './tree.js';

export async function* streamParsedLines(path: string): AsyncGenerator<ParsedLine> {
  const stream = createReadStream(path, { encoding: 'utf8' });
  const reader = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const text of reader) {
      const parsed = parseLine(text);
      if (parsed !== null) yield parsed;
    }
  } finally {
    reader.close();
    stream.close();
  }
}

interface SubagentMeta {
  agentType?: string;
  description?: string;
  toolUseId?: string;
  model?: string;
  spawnDepth?: number;
}

/**
 * Sidecar transcripts sit one directory below the session that spawned them:
 *   <project>/<sessionId>/subagents/agent-<agentId>.jsonl
 * with an optional sibling agent-<agentId>.meta.json. The agentId is also the
 * id the running CLI uses for the task, so a live task row and a finished
 * sidecar name the same subagent.
 */
export function subagentsDirFor(transcriptPath: string): string {
  const sessionId = basename(transcriptPath, '.jsonl');
  return join(dirname(transcriptPath), sessionId, 'subagents');
}

/**
 * Sidecar filenames worth surfacing. The id is required to be hexadecimal
 * because the same directory also holds housekeeping sidecars the CLI writes
 * for its own machinery — agent-prompt_suggestion-<hex> and
 * agent-compact-<hex> — which are not delegated work anyone asked for. Across
 * ~/.claude/projects this filter kept 456 subagent sidecars and dropped 39
 * housekeeping ones (measured 2026-08-13).
 */
const SIDECAR_FILE_PATTERN = /^agent-([0-9a-f]+)\.jsonl$/;

/**
 * The Agent tool's own result text names the subagent it launched:
 * "Async agent launched successfully. ... agentId: a955bb59d0c0de81e ...".
 * That makes the sidecar reachable from the main transcript alone, which
 * matters because a quarter of sidecars on disk have no .meta.json at all and
 * so cannot be reached from the metadata side.
 */
const AGENT_ID_IN_RESULT_PATTERN = /agentId:\s*([0-9a-f]{6,})/;

/** Pull the sidecar agentId out of an Agent tool's result text, if it names one. */
export function agentIdFromToolResult(text: string): string | undefined {
  const match = AGENT_ID_IN_RESULT_PATTERN.exec(text);
  return match?.[1];
}

/** A subagent sidecar on disk, before its conversation is read. */
export interface SidecarRef {
  /** Id in the filename; also the substrate's live task id for this subagent. */
  agentId: string;
  jsonlPath: string;
  /** Sibling metadata file, when the CLI wrote one. */
  metaPath?: string;
  /** tool_use id of the Agent call that spawned it, when the metadata names one. */
  toolUseId?: string;
  agentType?: string;
  description?: string;
  model?: string;
  spawnDepth?: number;
}

/**
 * Every subagent sidecar belonging to a session, in directory order. Missing
 * or unreadable metadata leaves a ref with only its agentId and path, because
 * the conversation is readable whether or not the metadata survived.
 */
export async function listSidecars(transcriptPath: string): Promise<SidecarRef[]> {
  const subagentsDir = subagentsDirFor(transcriptPath);
  let entries;
  try {
    entries = await readdir(subagentsDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const refs: SidecarRef[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const match = SIDECAR_FILE_PATTERN.exec(entry.name);
    if (match === null) continue;
    const agentId = match[1] as string;
    const jsonlPath = join(subagentsDir, entry.name);
    const metaPath = join(subagentsDir, `agent-${agentId}.meta.json`);
    const ref: SidecarRef = { agentId, jsonlPath };
    let meta: SubagentMeta | undefined;
    try {
      meta = JSON.parse(await readFile(metaPath, 'utf8')) as SubagentMeta;
      ref.metaPath = metaPath;
    } catch {
      meta = undefined;
    }
    if (meta !== undefined) {
      if (typeof meta.toolUseId === 'string') ref.toolUseId = meta.toolUseId;
      if (typeof meta.agentType === 'string') ref.agentType = meta.agentType;
      if (typeof meta.description === 'string') ref.description = meta.description;
      if (typeof meta.model === 'string') ref.model = meta.model;
      if (typeof meta.spawnDepth === 'number') ref.spawnDepth = meta.spawnDepth;
    }
    refs.push(ref);
  }
  return refs;
}

/**
 * How much of a sidecar transcript is read. Sidecars are as unbounded as the
 * work they record — the largest in ~/.claude/projects is 8.0 MB — and every
 * byte read here is reduced, crossed over the RPC socket and handed to a
 * client that renders the lot. Past this, the newest bytes are kept and the
 * rest is dropped, which is the same end of the file the main transcript's
 * paging starts from.
 */
export const DEFAULT_SIDECAR_MAX_BYTES = 4 * 1024 * 1024;

/** Id of the marker item a truncated sidecar leads with, minus its agent id. */
export const SIDECAR_TRUNCATION_ID_PREFIX = 'sidecar-truncated';

/** Subtype on that marker, so a client can recognize it rather than parse prose. */
export const SIDECAR_TRUNCATION_SUBTYPE = 'transcript-truncated';

export interface SidecarReadOptions {
  /** Bytes of the sidecar to read, newest first. Defaults to DEFAULT_SIDECAR_MAX_BYTES. */
  maxBytes?: number;
}

function byteLengthOfLines(lines: readonly string[]): number {
  let total = 0;
  for (const line of lines) total += Buffer.byteLength(line, 'utf8') + 1;
  return total;
}

/**
 * The item a truncated read leads with. It is a real ChatItem rather than a
 * flag beside the list because every path that carries these items — the
 * subagent RPC, and a sidecar stitched into its parent transcript — carries
 * items and nothing else, and a reader who is shown part of a conversation
 * has to be told that is what they are looking at.
 */
function truncationNotice(agentId: string, droppedBytes: number, totalBytes: number): ChatItem {
  const droppedMb = (droppedBytes / (1024 * 1024)).toFixed(1);
  const totalMb = (totalBytes / (1024 * 1024)).toFixed(1);
  return {
    kind: 'system',
    id: `${SIDECAR_TRUNCATION_ID_PREFIX}:${agentId}`,
    subtype: SIDECAR_TRUNCATION_SUBTYPE,
    text:
      `This subagent transcript is ${totalMb} MB; the earliest ${droppedMb} MB are not shown. ` +
      `What follows is the end of the conversation.`,
  };
}

/**
 * Read and reduce one sidecar's conversation, bounded to maxBytes. Unreadable
 * sidecars reduce to nothing. A truncated read leads with a system item saying
 * so, so a partial conversation never reads as a whole one.
 */
export async function loadSidecarItems(
  ref: SidecarRef,
  options: SidecarReadOptions = {},
): Promise<ChatItem[]> {
  const maxBytes = options.maxBytes ?? DEFAULT_SIDECAR_MAX_BYTES;
  try {
    const { size } = await stat(ref.jsonlPath);
    if (size <= maxBytes) {
      const lines: ParsedLine[] = [];
      for await (const parsed of streamParsedLines(ref.jsonlPath)) lines.push(parsed);
      return reduceChain(activeChain(buildTree(lines)));
    }
    const rawLines = await readTailLines(ref.jsonlPath, maxBytes);
    const lines: ParsedLine[] = [];
    for (const text of rawLines) {
      const parsed = parseLine(text);
      if (parsed !== null) lines.push(parsed);
    }
    // The chain walks back from the newest record and stops where the window
    // does: a parent outside the window simply ends the walk.
    const items = reduceChain(activeChain(buildTree(lines)));
    const dropped = Math.max(size - byteLengthOfLines(rawLines), 0);
    return [truncationNotice(ref.agentId, dropped, size), ...items];
  } catch {
    return [];
  }
}

/**
 * Load and reduce every subagent sidecar for a session, keyed by spawning
 * toolUseId. Sidecars whose metadata does not name a toolUseId are skipped:
 * without it there is no tool call in the main transcript to stitch them onto.
 * They remain readable through listSidecars, which is how the daemon serves a
 * sidecar addressed by agentId.
 */
export async function loadSubagents(
  transcriptPath: string,
  options: SidecarReadOptions = {},
): Promise<Map<string, SubagentSource>> {
  const out = new Map<string, SubagentSource>();
  for (const ref of await listSidecars(transcriptPath)) {
    if (ref.toolUseId === undefined) continue;
    const source: SubagentSource = {
      toolUseId: ref.toolUseId,
      agentId: ref.agentId,
      agentType: ref.agentType ?? 'agent',
      description: ref.description ?? '',
      items: await loadSidecarItems(ref, options),
    };
    if (ref.model !== undefined) source.model = ref.model;
    out.set(ref.toolUseId, source);
  }
  return out;
}

/** Load the whole session as ChatItems (active chain only, subagents stitched in). */
export async function loadSessionItems(transcriptPath: string): Promise<ChatItem[]> {
  const lines: ParsedLine[] = [];
  for await (const parsed of streamParsedLines(transcriptPath)) lines.push(parsed);
  const chain = activeChain(buildTree(lines));
  const subagents = await loadSubagents(transcriptPath);
  return reduceChain(chain, { subagents });
}
