import { describe, expect, it } from 'vitest';

import type { TailWindow } from '../src/jsonl-tail.js';
import { isTurnStart, snapWindowToTurnStart } from '../src/paging.js';
import { parseLine } from '../src/parser.js';

function parsed(obj: object) {
  const result = parseLine(JSON.stringify(obj));
  expect(result).not.toBeNull();
  return result!;
}

const userPrompt = { type: 'user', uuid: 'u1', message: { role: 'user', content: 'do a thing' } };
const compaction = {
  type: 'user',
  uuid: 'c1',
  isCompactSummary: true,
  message: { role: 'user', content: 'summary of prior conversation' },
};
const toolResult = {
  type: 'user',
  uuid: 'r1',
  message: {
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }],
  },
};
const assistant = {
  type: 'assistant',
  uuid: 'a1',
  message: { role: 'assistant', content: [{ type: 'text', text: 'hi' }] },
};

describe('isTurnStart', () => {
  it('accepts a real user prompt (string content)', () => {
    expect(isTurnStart(parsed(userPrompt))).toBe(true);
  });

  it('accepts a compaction summary', () => {
    expect(isTurnStart(parsed(compaction))).toBe(true);
  });

  it('rejects tool-result user records and assistant records', () => {
    expect(isTurnStart(parsed(toolResult))).toBe(false);
    expect(isTurnStart(parsed(assistant))).toBe(false);
  });

  it('accepts a prompt that carried an attachment, which is array content', () => {
    const withImage = {
      type: 'user',
      uuid: 'u2',
      message: {
        role: 'user',
        content: [
          { type: 'text', text: 'what is this' },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
        ],
      },
    };
    expect(isTurnStart(parsed(withImage))).toBe(true);
  });

  it('accepts an attachment-only prompt, which has no text block at all', () => {
    const imageOnly = {
      type: 'user',
      uuid: 'u3',
      message: {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
        ],
      },
    };
    expect(isTurnStart(parsed(imageOnly))).toBe(true);
  });

  it('still rejects a tool result that returned an image', () => {
    const imageResult = {
      type: 'user',
      uuid: 'r2',
      message: {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 't1',
            content: [
              { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
            ],
          },
        ],
      },
    };
    expect(isTurnStart(parsed(imageResult))).toBe(false);
  });
});

function windowOf(objs: object[], startOffset = 1000): TailWindow {
  const lines = objs.map((o) => JSON.stringify(o));
  const bytes = lines.reduce((n, l) => n + Buffer.byteLength(l, 'utf8') + 1, 0);
  return { lines, startOffset, endOffset: startOffset + bytes, fileSize: startOffset + bytes };
}

describe('snapWindowToTurnStart', () => {
  it('drops leading mid-turn lines and advances startOffset by their bytes', () => {
    const window = windowOf([toolResult, assistant, userPrompt, assistant]);
    const droppedBytes =
      Buffer.byteLength(JSON.stringify(toolResult), 'utf8') +
      1 +
      Buffer.byteLength(JSON.stringify(assistant), 'utf8') +
      1;
    const snapped = snapWindowToTurnStart(window);
    expect(snapped.lines).toEqual([JSON.stringify(userPrompt), JSON.stringify(assistant)]);
    expect(snapped.startOffset).toBe(window.startOffset + droppedBytes);
    expect(snapped.endOffset).toBe(window.endOffset);
  });

  it('returns a window already at a turn start unchanged', () => {
    const window = windowOf([userPrompt, assistant]);
    expect(snapWindowToTurnStart(window)).toBe(window);
  });

  it('returns a window with no turn start unchanged rather than empty', () => {
    const window = windowOf([toolResult, assistant, toolResult]);
    expect(snapWindowToTurnStart(window)).toBe(window);
  });
});
