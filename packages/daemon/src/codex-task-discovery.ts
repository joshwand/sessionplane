// Bounded, read-only Codex subagent discovery.  Thread metadata is the only
// ancestry evidence here: forks, paths, timestamps, and transcripts are not.
import type { CodexRequest } from './codex-history.js';
import type { TaskObservation } from './task-registry.js';

const DEFAULT_PAGE_SIZE = 100;
const DEFAULT_MAX_PAGES = 20;
const SUBAGENT_SOURCE_KINDS = ['subAgent', 'subAgentReview', 'subAgentCompact', 'subAgentThreadSpawn', 'subAgentOther'] as const;

type Json = Record<string, unknown>;

export interface CodexTaskDiscoveryOptions {
  pageSize?: number;
  maxPages?: number;
  /** Both retained and archived threads are searched by default.  Setting this
   * false is intentionally incomplete because an archived ancestor can still
   * have a relevant descendant. */
  includeArchived?: boolean;
}

export interface CodexTaskDiscovery { observations: TaskObservation[]; discoveryComplete: boolean; }

interface Evidence {
  id: string;
  thread: Json;
  parents: string[];
  conflicting: boolean;
  housekeeping: boolean;
  ordinaryFork: boolean;
}

/** Discover provider-backed child threads without starting, reading, or
 * resuming any of them. */
export async function discoverCodexTasks(
  rootThreadId: string,
  request: CodexRequest,
  options: CodexTaskDiscoveryOptions = {},
): Promise<CodexTaskDiscovery> {
  const pageSize = bounded(options.pageSize, DEFAULT_PAGE_SIZE, 1, 1_000);
  const maxPages = bounded(options.maxPages, DEFAULT_MAX_PAGES, 1, 100);
  let complete = true;
  const evidence = new Map<string, Evidence>();
  const archivedPolicies = options.includeArchived === false ? [false] : [false, true];

  for (const archived of archivedPolicies) {
    let cursor: string | undefined;
    const seenCursors = new Set<string>();
    for (let pageNumber = 0; pageNumber < maxPages; pageNumber++) {
      let rawPage: Json | undefined;
      try {
        rawPage = object(await request('thread/list', {
          limit: pageSize, ...(cursor === undefined ? {} : { cursor }), archived,
          sourceKinds: [...SUBAGENT_SOURCE_KINDS],
        }));
      } catch { complete = false; break; }
      if (!rawPage) { complete = false; break; }
      const page = rawPage;
      const data = page.data;
      if (!Array.isArray(data)) { complete = false; break; }
      for (const entry of data) {
        const thread = threadFromEntry(entry);
        if (!thread) { complete = false; continue; }
        const parsed = parseEvidence(thread);
        if (!parsed) { complete = false; continue; }
        const prior = evidence.get(parsed.id);
        if (!prior) evidence.set(parsed.id, parsed);
        else mergeEvidence(prior, parsed, () => { complete = false; });
      }
      const next = page.nextCursor;
      if (next === null || next === undefined || next === '') break;
      if (typeof next !== 'string' || seenCursors.has(next)) { complete = false; break; }
      seenCursors.add(next);
      cursor = next;
      if (pageNumber === maxPages - 1) complete = false;
    }
  }
  if (options.includeArchived === false) complete = false;

  // Mark all records with a possible explicit path to the root.  A conflicting
  // edge is useful only for deciding relevance; it is never emitted as fact.
  const relevant = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of evidence.values()) {
      if (node.housekeeping || node.ordinaryFork || relevant.has(node.id)) continue;
      // sessionId is app-server metadata for a thread tree, so it is explicit
      // association evidence when a parent page has not arrived yet.  It does
      // not prove an immediate edge and is consequently emitted unresolved.
      if (string(node.thread.sessionId) === rootThreadId || node.parents.includes(rootThreadId) || node.parents.some(parent => relevant.has(parent))) {
        relevant.add(node.id); changed = true;
      }
    }
  }

  const observations: TaskObservation[] = [];
  for (const node of evidence.values()) {
    if (!relevant.has(node.id) || node.housekeeping || node.ordinaryFork) continue;
    const parent = node.conflicting || node.parents.length !== 1 ? undefined : parentObservation(rootThreadId, node.parents[0]!);
    if (node.conflicting || node.parents.length !== 1) complete = false;
    observations.push(codexThreadToTaskObservation(rootThreadId, node.thread, parent));
  }
  observations.sort((a, b) => a.providerTaskId.localeCompare(b.providerTaskId));
  return { observations, discoveryComplete: complete };
}

/** Pure metadata projection, exported for focused adapter tests. */
export function codexThreadToTaskObservation(rootThreadId: string, thread: Json, parent?: TaskObservation['parent']): TaskObservation {
  const id = string(thread.id)!;
  const status = statusOf(thread.status);
  const name = string(thread.name) ?? string(thread.preview)?.split('\n')[0]?.trim();
  const agentType = string(thread.agentRole);
  const model = string(thread.model);
  return {
    rootSessionId: rootThreadId, provider: 'codex', ownerSessionId: rootThreadId,
    providerTaskId: id, executionId: null,
    summary: { taskId: id, kind: 'subagent', label: name || `Codex subagent ${id.slice(0, 8)}`,
      state: status.state, origin: 'transcript', ...(agentType ? { agentType } : {}), ...(model ? { model } : {}) },
    ...(parent === undefined ? {} : { parent }), lifetime: 'unknown', relationToOwnerTurn: 'unknown', observation: status.observation,
    control: { canStop: false, canOpenTranscript: true, stopScope: 'unknown' }, transcript: { sessionId: id, threadId: id },
  };
}

function parentObservation(root: string, parentId: string): TaskObservation['parent'] {
  return parentId === root ? { kind: 'session', sessionId: root } : {
    kind: 'task', rootSessionId: root,
    identity: { provider: 'codex', ownerSessionId: root, providerTaskId: parentId, executionId: null },
  };
}

function parseEvidence(thread: Json): Evidence | undefined {
  const id = string(thread.id); if (!id) return undefined;
  const current = nullableString(thread.parentThreadId);
  const legacy = legacyParent(thread.source);
  const parents = [...new Set([current, legacy].filter((value): value is string => value !== undefined))];
  return { id, thread, parents, conflicting: parents.length > 1, housekeeping: isHousekeeping(thread), ordinaryFork: !!string(thread.forkedFromId) && parents.length === 0 };
}

function mergeEvidence(target: Evidence, incoming: Evidence, incomplete: () => void): void {
  const parents = new Set([...target.parents, ...incoming.parents]);
  if (parents.size > 1 || target.housekeeping !== incoming.housekeeping || target.ordinaryFork !== incoming.ordinaryFork) { target.conflicting = true; incomplete(); }
  target.parents = [...parents];
  target.housekeeping ||= incoming.housekeeping;
  target.ordinaryFork &&= incoming.ordinaryFork;
  // Prefer metadata that actually names a parent; this lets a later page
  // complete a previously sparse listing without changing provider identity.
  if (target.parents.length === 0 && incoming.parents.length > 0) target.thread = incoming.thread;
}

function isHousekeeping(thread: Json): boolean {
  const kind = string(thread.threadSource);
  if (kind === 'subAgentReview' || kind === 'subAgentCompact') return true;
  const source = object(thread.source);
  if (source?.subAgent === 'review' || source?.subAgent === 'compact' || source?.subAgent === 'memory_consolidation') return true;
  const sub = source && object(source.subAgent);
  if (!sub) return false;
  return sub.review !== undefined || sub.compact !== undefined || sub.memory_consolidation !== undefined;
}
function legacyParent(source: unknown): string | undefined {
  const sub = object(object(source)?.subAgent); const spawn = sub && object(sub.thread_spawn);
  return spawn ? string(spawn.parent_thread_id) : undefined;
}
function statusOf(raw: unknown): { state: 'running' | 'error' | 'closed'; observation: 'live' | 'historical' | 'unknown' } {
  const kind = string(object(raw)?.type) ?? string(raw);
  if (kind === 'active') return { state: 'running', observation: 'live' };
  if (kind === 'systemError') return { state: 'error', observation: 'historical' };
  return { state: 'closed', observation: kind === 'notLoaded' ? 'historical' : 'unknown' };
}
function threadFromEntry(value: unknown): Json | undefined { const entry = object(value); return entry && object(entry.thread) || entry; }
function object(value: unknown): Json | undefined { return value && typeof value === 'object' && !Array.isArray(value) ? value as Json : undefined; }
function string(value: unknown): string | undefined { return typeof value === 'string' && value.length > 0 ? value : undefined; }
function nullableString(value: unknown): string | undefined { return value === null ? undefined : string(value); }
function bounded(value: number | undefined, fallback: number, min: number, max: number): number { return value !== undefined && Number.isSafeInteger(value) && value >= min && value <= max ? value : fallback; }
