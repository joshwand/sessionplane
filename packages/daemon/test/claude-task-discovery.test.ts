import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TaskRegistry, taskRegistryPath } from '../src/task-registry.js';
import { discoverClaudeTasks } from '../src/claude-task-discovery.js';

const root = 'root-session';
const ids = ['a111111', 'b222222', 'c333333'];
const tool = ['tool-a', 'tool-b', 'tool-c'];
function record(type: string, content: unknown, extra: Record<string, unknown> = {}) { return JSON.stringify({ type, message: { role: type === 'assistant' ? 'assistant' : 'user', content }, ...extra }); }
function spawn(id: string, background = false) { return record('assistant', [{ type: 'tool_use', id, name: 'Agent', input: { description: `work ${id}`, ...(background ? { run_in_background: true } : {}) } }]); }
function result(id: string, agent: string) { return record('user', [{ type: 'tool_result', tool_use_id: id, content: `agentId: ${agent}` }]); }
function asyncResult(id: string, agent: string) { return record('user', [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: `Async agent launched successfully.\nagentId: ${agent}` }] }], { toolUseResult: { isAsync: true, status: 'async_launched', agentId: agent, description: `work ${id}`, outputFile: `/tmp/${agent}.output`, canReadOutputFile: true, canContinueAgent: true } }); }
function fixture() { const dir = mkdtempSync(join(tmpdir(), 'sessionplane-claude-discovery-')); const transcript = join(dir, `${root}.jsonl`); const sub = join(dir, root, 'subagents'); mkdirSync(sub, { recursive: true }); writeFileSync(transcript, [spawn(tool[0]), result(tool[0], ids[0])].join('\n') + '\n'); writeFileSync(join(sub, `agent-${ids[0]}.jsonl`), [spawn(tool[1], true), result(tool[1], ids[1])].join('\n') + '\n'); writeFileSync(join(sub, `agent-${ids[1]}.jsonl`), [spawn(tool[2]), result(tool[2], ids[2])].join('\n') + '\n'); writeFileSync(join(sub, `agent-${ids[2]}.jsonl`), '{}\n'); writeFileSync(join(sub, `agent-${ids[0]}.meta.json`), JSON.stringify({ toolUseId: tool[0], description: 'A', model: 'sonnet' })); writeFileSync(join(sub, `agent-${ids[1]}.meta.json`), JSON.stringify({ toolUseId: tool[1], description: 'B', spawnDepth: 2 })); return { dir, transcript, sub }; }

describe('discoverClaudeTasks', () => {
  it('recovers root → A → B → C, including an unmetadataed result-named child', async () => { const fx = fixture(); const found = await discoverClaudeTasks(root, fx.transcript); expect(found.discoveryComplete).toBe(true); expect(found.observations.map((o) => o.summary.taskId)).toEqual(ids); expect(found.observations.map((o) => o.parent?.kind)).toEqual(['session', 'task', 'task']); expect(found.observations[1]!.lifetime).toBe('background'); expect(found.observations[2]!.transcript).toEqual({ sessionId: root, agentId: ids[2] }); });
  it('keeps truncated or ambiguous ownership unresolved and truthfully incomplete', async () => { const fx = fixture(); writeFileSync(fx.transcript, [spawn(tool[0]), spawn(tool[0]), result(tool[0], ids[0])].join('\n') + '\n'); const ambiguous = await discoverClaudeTasks(root, fx.transcript); expect(ambiguous.observations[0]!.parent).toBeUndefined(); expect(ambiguous.discoveryComplete).toBe(false); const limited = await discoverClaudeTasks(root, fx.transcript, { totalBytes: 2 }); expect(limited.discoveryComplete).toBe(false); expect(limited.observations).toHaveLength(3); });
  it('keeps registry identity stable when an unresolved parent arrives later', async () => { const fx = fixture(); writeFileSync(fx.transcript, ''); const first = await discoverClaudeTasks(root, fx.transcript); const registry = new TaskRegistry(taskRegistryPath(fx.dir)); await registry.load(); const before = await registry.observe(first.observations[1]!); writeFileSync(fx.transcript, [spawn(tool[0]), result(tool[0], ids[0])].join('\n') + '\n'); const later = await discoverClaudeTasks(root, fx.transcript); await Promise.all(later.observations.map((o) => registry.observe(o))); expect(registry.get(before.ref)?.ref).toEqual(before.ref); expect(registry.get(before.ref)?.parentage).toBe('verified'); });
  it('does not attach a result in one source to the same tool id in another', async () => { const fx = fixture(); writeFileSync(fx.transcript, [spawn(tool[0]), result(tool[0], ids[0]), result(tool[1], ids[1])].join('\n') + '\n'); writeFileSync(join(fx.sub, `agent-${ids[0]}.jsonl`), spawn(tool[1]) + '\n'); writeFileSync(join(fx.sub, `agent-${ids[1]}.meta.json`), '{}'); const found = await discoverClaudeTasks(root, fx.transcript); expect(found.observations[1]!.parent).toBeUndefined(); expect(found.discoveryComplete).toBe(false); });
  it('keeps discovery bounded on an oversized unterminated source', async () => { const fx = fixture(); writeFileSync(fx.transcript, 'x'.repeat(1024 * 1024)); const found = await discoverClaudeTasks(root, fx.transcript, { totalBytes: 2, perTranscriptBytes: 2 }); expect(found.discoveryComplete).toBe(false); expect(found.observations.map((o) => o.summary.taskId)).toEqual(ids); });
  it('reports incomplete coverage when the subagent store is unreadable', async () => { const dir = mkdtempSync(join(tmpdir(), 'sessionplane-claude-discovery-')); const transcript = join(dir, `${root}.jsonl`); writeFileSync(transcript, record('user', 'plain') + '\n'); const badStore = join(dir, root, 'subagents'); mkdirSync(join(dir, root), { recursive: true }); writeFileSync(badStore, 'not a directory'); await expect(discoverClaudeTasks(root, transcript)).resolves.toEqual({ observations: [], discoveryComplete: false }); });
  it.each([
    ['flag only', true, false, 'background', 'non-blocking'],
    ['async result only', false, true, 'background', 'non-blocking'],
    ['flag and async result', true, true, 'background', 'non-blocking'],
    ['neither', false, false, 'unknown', 'unknown'],
  ] as const)('classifies lifetime for %s', async (_name, flag, asyncLaunch, lifetime, relation) => {
    const fx = fixture();
    writeFileSync(fx.transcript, [spawn(tool[0], flag), asyncLaunch ? asyncResult(tool[0], ids[0]) : result(tool[0], ids[0])].join('\n') + '\n');
    const found = await discoverClaudeTasks(root, fx.transcript);
    expect(found.observations[0]!.lifetime).toBe(lifetime);
    expect(found.observations[0]!.relationToOwnerTurn).toBe(relation);
  });
  it('ignores async-looking text without structured toolUseResult evidence', async () => {
    const fx = fixture();
    writeFileSync(fx.transcript, [spawn(tool[0]), record('user', [{ type: 'tool_result', tool_use_id: tool[0], content: `Async agent launched successfully.\nagentId: ${ids[0]}` }])].join('\n') + '\n');
    expect((await discoverClaudeTasks(root, fx.transcript)).observations[0]!.lifetime).toBe('unknown');
  });
});
