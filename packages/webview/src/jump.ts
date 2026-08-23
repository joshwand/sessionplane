// Jump-to-hit (B43 increment 4): locating the transcript row a search hit
// named, inside whatever window of the session is currently loaded, and
// deciding whether to keep paging backward for it when it is not.
//
// Pure decision logic only — the paging itself rides the same loadEarlier
// round trip the "Load earlier messages" button already uses (App.tsx), so
// this module has no I/O of its own.

import type { TranscriptRow } from './folds.js';

/**
 * How far a jump is willing to page backward chasing a hit, in bytes of
 * transcript read. Matches the design doc's budget: p50/p90 sessions land in
 * one or two pages well inside this, and the pathological multi-hundred-MB
 * tail stops here and gives up rather than reading the whole file.
 */
export const JUMP_BYTE_BUDGET = 16 * 1024 * 1024;

/**
 * Whether a chat item's id names the record a search hit's uuid points at.
 *
 * A record that reduced to one item (user turn, tool call, ...) has an id
 * equal to its own uuid. A record that reduced to an assistant text or
 * thinking block carries a compound id, `${uuid}:${blockIndex}`, because one
 * record can hold several blocks and each becomes its own item — so a hit on
 * such a record is matched by prefix, landing on its first block when the
 * match itself is inside a later one. That is close enough for a jump: the
 * blocks are one record's worth of adjacent reading, not separate turns.
 */
export function itemMatchesUuid(itemId: string, uuid: string): boolean {
  return itemId === uuid || itemId.startsWith(`${uuid}:`);
}

/**
 * The row index a hit's uuid resolves to within the currently loaded rows, or
 * -1 when the record has not been paged in yet. Searches a folded tool-chain
 * row's members too, since folding does not change which records are loaded.
 */
export function findJumpRowIndex(rows: readonly TranscriptRow[], uuid: string): number {
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (row === undefined) continue;
    const items = row.kind === 'item' ? [row.item] : row.items;
    if (items.some((item) => itemMatchesUuid(item.id, uuid))) return index;
  }
  return -1;
}

/**
 * Whether a jump chase should fire another backward page: there is a cursor
 * to page to, and the bytes already spent looking have not reached the
 * budget. `cursor` mirrors `earlierCursor` — undefined means the loaded
 * window already reaches the start of the transcript, so paging further would
 * not find anything paging could not already have found.
 */
export function shouldKeepPaging(cursor: string | undefined, bytesSpent: number): boolean {
  return cursor !== undefined && bytesSpent < JUMP_BYTE_BUDGET;
}

/**
 * Bytes a just-finished backward page cost, from the cursor sent (the window's
 * far edge before the read) to the cursor the response returned (the window's
 * far edge after it, or the start of the transcript when there is no further
 * page). Cursors are byte offsets read as decimal strings.
 *
 * A cursor that fails to parse charges the whole budget rather than nothing:
 * this is the guard the byte budget exists to enforce, so an accounting
 * failure has to fail closed. A cursor this function cannot read is a byte
 * offset from a daemon this build does not understand, and the safe reading
 * of that is "assume the worst" — charging nothing would let a session whose
 * cursors this build cannot parse page unboundedly, which is exactly the
 * pathological-file case JUMP_BYTE_BUDGET exists to cap.
 */
export function pageBytesSpent(sentCursor: string, nextCursor: string | undefined): number {
  const before = Number(sentCursor);
  const after = Number(nextCursor ?? '0');
  if (!Number.isFinite(before) || !Number.isFinite(after)) return JUMP_BYTE_BUDGET;
  return Math.max(0, before - after);
}
