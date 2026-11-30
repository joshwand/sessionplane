// B43 increment 4: the pure decision logic behind jump-to-hit — finding a
// search hit's record among the rows already loaded, and deciding whether to
// keep paging backward for one that is not loaded yet.

import { describe, expect, it } from 'vitest';

import type { ChatItem } from '@sessionplane/protocol';

import type { TranscriptRow } from '../src/folds.js';
import {
  JUMP_BYTE_BUDGET,
  findJumpRowIndex,
  itemMatchesUuid,
  pageBytesSpent,
  shouldKeepPaging,
} from '../src/jump.js';

function itemRow(item: ChatItem): TranscriptRow {
  return { kind: 'item', id: item.id, item };
}

describe('itemMatchesUuid', () => {
  it('matches a record whose whole item id is the uuid', () => {
    expect(itemMatchesUuid('uuid-1', 'uuid-1')).toBe(true);
  });

  it('matches a compound assistant-block id by prefix', () => {
    expect(itemMatchesUuid('uuid-1:0', 'uuid-1')).toBe(true);
    expect(itemMatchesUuid('uuid-1:3', 'uuid-1')).toBe(true);
  });

  it('does not match an unrelated id, including one merely starting the same', () => {
    expect(itemMatchesUuid('uuid-12', 'uuid-1')).toBe(false);
    expect(itemMatchesUuid('uuid-2', 'uuid-1')).toBe(false);
  });
});

describe('findJumpRowIndex', () => {
  it('finds the row holding the matched record, the core jump path', () => {
    const rows: TranscriptRow[] = [
      itemRow({ kind: 'user', id: 'u1', text: 'hi' }),
      itemRow({ kind: 'assistant-text', id: 'a1:0', text: 'hello' }),
    ];
    expect(findJumpRowIndex(rows, 'a1')).toBe(1);
  });

  it('finds a record folded inside a tool-chain row', () => {
    const rows: TranscriptRow[] = [
      {
        kind: 'tool-chain',
        id: 'chain:t1',
        items: [
          { kind: 'tool', id: 't1', name: 'Bash', input: {}, status: 'ok' },
          { kind: 'tool', id: 't2', name: 'Bash', input: {}, status: 'ok' },
          { kind: 'tool', id: 't3', name: 'Bash', input: {}, status: 'ok' },
        ],
      },
    ];
    expect(findJumpRowIndex(rows, 't2')).toBe(0);
  });

  it('reports -1 for a uuid not among the loaded rows', () => {
    const rows: TranscriptRow[] = [itemRow({ kind: 'user', id: 'u1', text: 'hi' })];
    expect(findJumpRowIndex(rows, 'nowhere')).toBe(-1);
  });
});

describe('shouldKeepPaging', () => {
  it('pages on while a cursor remains and the budget is not spent', () => {
    expect(shouldKeepPaging('1024', 0)).toBe(true);
    expect(shouldKeepPaging('1024', JUMP_BYTE_BUDGET - 1)).toBe(true);
  });

  it('stops when there is no earlier cursor left', () => {
    expect(shouldKeepPaging(undefined, 0)).toBe(false);
  });

  it('stops once the byte budget is spent', () => {
    expect(shouldKeepPaging('1024', JUMP_BYTE_BUDGET)).toBe(false);
  });
});

describe('pageBytesSpent', () => {
  it('is the byte distance the page covered', () => {
    expect(pageBytesSpent('10000', '4000')).toBe(6000);
  });

  it('treats a page that reached the start of the transcript as covering the rest', () => {
    expect(pageBytesSpent('10000', undefined)).toBe(10000);
  });

  it('charges the whole budget for a cursor that fails to parse, failing closed', () => {
    // An unparsable cursor is exactly the case JUMP_BYTE_BUDGET exists to
    // cap: a byte offset this build cannot read is treated as the worst case
    // rather than silently exempted from the budget.
    expect(pageBytesSpent('not-a-number', '0')).toBe(JUMP_BYTE_BUDGET);
    expect(pageBytesSpent('10000', 'also-not-a-number')).toBe(JUMP_BYTE_BUDGET);
  });
});
