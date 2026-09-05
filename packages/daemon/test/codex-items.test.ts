import { describe, expect, it } from 'vitest';

import { codexItemToChatItem, codexThreadToChatItems, codexItemTypes } from '../src/codex-items.js';

describe('Codex history normalization', () => {
  it.each([
    ['warning', 'Codex warning'],
    ['error', 'Codex error'],
    ['deprecationNotice', 'Codex deprecation notice'],
    ['configWarning', 'Codex configuration warning'],
  ])('renders %s as readable system text without dropping its details', (type, label) => {
    expect(codexItemToChatItem({ type, id: 'notice', message: 'Use the current API.', details: 'Set excludeTurns to true.' })).toEqual({
      kind: 'system', id: 'notice', subtype: label, text: 'Use the current API.\n\nSet excludeTurns to true.',
    });
  });

  it('preserves nested errors, summary notices, and unrecognized diagnostic payloads', () => {
    expect(codexItemToChatItem({ type: 'error', id: 'e', error: { message: 'Connection failed' } })).toMatchObject({ text: 'Connection failed' });
    expect(codexItemToChatItem({ type: 'deprecationNotice', id: 'n', summary: 'Deprecated', details: 'Deprecated' })).toMatchObject({ text: 'Deprecated' });
    const raw = { type: 'error', id: 'bad', error: { code: 42 } };
    expect(codexItemToChatItem(raw)).toMatchObject({ subtype: 'Codex error', text: JSON.stringify(raw, null, 2) });
  });

  it('maps message, reasoning, plan, and tool items in turn order', () => {
    const items = codexThreadToChatItems({ turns: [{ startedAt: 1_700_000_000, items: [
      { type: 'userMessage', id: 'u', content: [{ type: 'text', text: 'hello', text_elements: [] }] },
      { type: 'agentMessage', id: 'a', text: 'hi' },
      { type: 'reasoning', id: 'r', summary: ['Checking'], content: ['details'] },
      { type: 'plan', id: 'p', text: '1. Test' },
      { type: 'commandExecution', id: 'c', command: 'pnpm test', cwd: '/repo', status: 'completed', aggregatedOutput: 'ok' },
      { type: 'fileChange', id: 'f', changes: [{ path: 'a.ts' }], status: 'completed' },
      { type: 'mcpToolCall', id: 'm', server: 'github', tool: 'read', arguments: { id: 1 }, status: 'failed', error: { message: 'nope' } },
    ] }] });

    expect(items.map((item) => item.kind)).toEqual([
      'user', 'assistant-text', 'thinking', 'system', 'tool', 'tool', 'tool',
    ]);
    expect(items[0]).toMatchObject({ id: 'u', text: 'hello', timestamp: '2023-11-14T22:13:20.000Z' });
    expect(items[2]).toMatchObject({ text: 'Checking\ndetails' });
    expect(items[3]).toMatchObject({ subtype: 'plan', text: '1. Test' });
    expect(items[4]).toMatchObject({ name: 'commandExecution', input: { command: 'pnpm test', cwd: '/repo' }, status: 'ok', result: { text: 'ok' } });
    expect(items[5]).toMatchObject({ name: 'fileChange', input: { changes: [{ path: 'a.ts' }] }, status: 'ok' });
    expect(items[6]).toMatchObject({ name: 'github.read', input: { id: 1 }, status: 'error', result: { isError: true } });
  });

  it('uses a system fallback and never throws for unknown or malformed shapes', () => {
    expect(codexItemToChatItem({ type: 'futureItem', id: 'x', payload: 1 })).toMatchObject({
      kind: 'system', id: 'x', subtype: 'codex-futureItem',
    });
    expect(codexItemToChatItem(null)).toMatchObject({ kind: 'system', subtype: 'codex-unknown' });
    expect(codexThreadToChatItems(null)).toEqual([]);
    expect(() => codexItemToChatItem({ type: 'userMessage', content: [{ type: { toString: 42 } }] })).not.toThrow();
    const circular: Record<string, unknown> = { toString: 42 };
    circular['self'] = circular;
    expect(() => codexItemToChatItem(circular)).not.toThrow();
    expect(codexThreadToChatItems({ turns: [null, { items: 'bad' }] })).toEqual([]);
  });

  it.each(Object.keys(codexItemTypes))('renders the generated %s item, including incomplete payloads', type => {
    const item = codexItemToChatItem({ type, id: 'typed' });
    expect(item.id).toBe('typed');
    if (item.kind === 'system') expect(item.subtype).not.toBe(`codex-${type}`);
  });

  it('tolerates incomplete known items', () => {
    expect(() => codexThreadToChatItems({ turns: [{ items: [
      { type: 'userMessage' }, { type: 'reasoning' }, { type: 'commandExecution' },
      { type: 'fileChange' }, { type: 'mcpToolCall' }, {}, 42,
    ] }] })).not.toThrow();
  });
});
