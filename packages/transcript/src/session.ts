// Load a full session (main chain + subagent sidecars) into ChatItems.
// Reads line-by-line via streams — bounded memory per line, never the whole
// file in one buffer. Windowed tail-loading for huge files layers on top later.

import { createReadStream } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';

import type { ChatItem } from '@vsagent/protocol';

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
}

/** Load and reduce every subagent sidecar for a session, keyed by spawning toolUseId. */
export async function loadSubagents(transcriptPath: string): Promise<Map<string, SubagentSource>> {
  const sessionId = basename(transcriptPath, '.jsonl');
  const subagentsDir = join(dirname(transcriptPath), sessionId, 'subagents');
  const out = new Map<string, SubagentSource>();

  let entries;
  try {
    entries = await readdir(subagentsDir, { withFileTypes: true });
  } catch {
    return out;
  }

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.meta.json')) continue;
    const metaPath = join(subagentsDir, entry.name);
    const jsonlPath = metaPath.replace(/\.meta\.json$/, '.jsonl');
    let meta: SubagentMeta;
    try {
      meta = JSON.parse(await readFile(metaPath, 'utf8')) as SubagentMeta;
    } catch {
      continue;
    }
    if (typeof meta.toolUseId !== 'string') continue;

    let items: ChatItem[] = [];
    try {
      const lines: ParsedLine[] = [];
      for await (const parsed of streamParsedLines(jsonlPath)) lines.push(parsed);
      items = reduceChain(activeChain(buildTree(lines)));
    } catch {
      // Sidecar unreadable: show the subagent shell without its conversation.
    }

    const source: SubagentSource = {
      toolUseId: meta.toolUseId,
      agentType: meta.agentType ?? 'agent',
      description: meta.description ?? '',
      items,
    };
    if (typeof meta.model === 'string') source.model = meta.model;
    out.set(meta.toolUseId, source);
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
