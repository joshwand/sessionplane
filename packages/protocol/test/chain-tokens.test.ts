// B46: what a delegated chain came to, counted from the items reduced out of
// its transcript. The counting rules are the whole of it.
//
// The arithmetic mirrors the substrate's own: the context the newest response
// read, plus every token the chain generated. That is not a sum over
// responses, and the difference is not small — successive responses in one
// conversation each read the whole context again, so adding the context in
// per turn inflated a measured sidecar 12.6x above what the running task had
// been reporting for the same work moments earlier. A row's figure must not
// change meaning the moment the run settles.

import { describe, expect, it } from 'vitest';

import { chainTokens, type ChatItem, type ItemUsage } from '../src/types.js';

function usage(responseId: string, contextTokens: number, outputTokens: number): ItemUsage {
  return { responseId, contextTokens, outputTokens };
}

function tool(id: string, itemUsage?: ItemUsage): ChatItem {
  const item: ChatItem = { kind: 'tool', id, name: 'Bash', input: {}, status: 'ok' };
  if (itemUsage !== undefined) (item as { usage?: ItemUsage }).usage = itemUsage;
  return item;
}

describe('chainTokens', () => {
  it('counts one response once however many items came out of it', () => {
    // The shape a real response takes on disk: text, then each tool call, all
    // repeating the same usage.
    const items: ChatItem[] = [
      { kind: 'assistant-text', id: 'a:0', text: 'looking', usage: usage('msg_1', 10_400, 13) },
      tool('t1', usage('msg_1', 10_400, 13)),
      tool('t2', usage('msg_1', 10_400, 13)),
    ];
    expect(chainTokens(items)).toBe(10_413);
  });

  it('takes the largest reading of a response, not the first', () => {
    // A streaming response writes its usage as it stands at each record, so
    // the early records are partial.
    const items: ChatItem[] = [
      { kind: 'assistant-text', id: 'a:0', text: 'looking', usage: usage('msg_1', 10_400, 4) },
      tool('t1', usage('msg_1', 10_400, 4)),
      tool('t2', usage('msg_1', 10_400, 275)),
    ];
    expect(chainTokens(items)).toBe(10_675);
  });

  it('adds the outputs up but keeps only the newest context', () => {
    // The crux. Three turns of one conversation: each reads a bigger context
    // that already contains the last, so only the newest counts, while every
    // turn's output is work nothing else repeats.
    const items: ChatItem[] = [
      tool('t1', usage('msg_1', 10_000, 100)),
      tool('t2', usage('msg_2', 15_000, 200)),
      tool('t3', usage('msg_3', 20_000, 300)),
    ];
    expect(chainTokens(items)).toBe(20_000 + 600);
    // Summing whole responses instead would report 45,600 — more than double
    // it, and growing with the length of the conversation.
    expect(chainTokens(items)).toBeLessThan(45_600);
  });

  it('reads the newest context off the last response in the chain', () => {
    // Items arrive in conversation order, so the last usage-carrying item is
    // the newest response. A context that shrank (after a compaction) must
    // still be the one reported.
    const items: ChatItem[] = [
      tool('t1', usage('msg_1', 90_000, 100)),
      tool('t2', usage('msg_2', 12_000, 200)),
    ];
    expect(chainTokens(items)).toBe(12_000 + 300);
  });

  it('reports nothing rather than zero when no item carried usage', () => {
    // An older transcript, or a window that opens after the responses it is
    // measuring. "Absent" and "cost nothing" are different claims, and no real
    // run costs nothing.
    expect(chainTokens([tool('t1'), tool('t2')])).toBeUndefined();
    expect(chainTokens([])).toBeUndefined();
  });

  it('leaves a nested subagent to report its own cost', () => {
    // A nested subagent counts as one step here rather than as all the steps
    // it took, and its tokens are its own summary's for the same reason.
    const nested: ChatItem = {
      kind: 'subagent',
      id: 'toolu_a',
      agentType: 'Explore',
      description: 'inner',
      status: 'ok',
      usage: usage('msg_spawn', 4_000, 50),
      items: [tool('n1', usage('msg_inner', 900_000, 4_000))],
    };
    expect(chainTokens([tool('t1', usage('msg_1', 1_000, 10)), nested])).toBe(4_000 + 60);
    expect(chainTokens(nested.items)).toBe(904_000);
  });

  it('ignores items whose kind carries no usage at all', () => {
    const items: ChatItem[] = [
      { kind: 'user', id: 'u1', text: 'go' },
      { kind: 'system', id: 's1', text: 'note' },
      tool('t1', usage('msg_1', 700, 20)),
    ];
    expect(chainTokens(items)).toBe(720);
  });
});
