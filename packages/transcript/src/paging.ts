// Turn-aware paging: page boundaries snapped to turn starts so a window never
// begins mid-turn. A window that starts between a tool_use and its tool_result
// would render the tool as pending forever (the reducer drops orphan
// tool_results), so pages always begin at a real user prompt.

import type { TailWindow } from './jsonl-tail.js';
import { parseLine, type ParsedLine } from './parser.js';

/** Byte length of one stored JSONL line including its trailing newline. */
function lineByteLength(line: string): number {
  return Buffer.byteLength(line, 'utf8') + 1;
}

/**
 * A turn starts at a real user prompt (kind 'user' with string message
 * content) or a compaction summary. Tool-result user records carry array
 * content and are not turn starts; tool pairs never cross a user prompt.
 *
 * A prompt that carried attachments is array content too, so the array case is
 * read rather than dismissed: an image or document block is the user speaking,
 * and such a record has no tool_result in it. That covers the attachment-only
 * turn, which has no text block at all because the API refuses an empty one.
 */
export function isTurnStart(parsed: ParsedLine): boolean {
  if (parsed.kind !== 'user') return false;
  if (parsed.line.isCompactSummary === true) return true;
  if (parsed.line.isMeta === true) return false;
  const content = parsed.line.message?.content;
  if (typeof content === 'string') return true;
  if (!Array.isArray(content)) return false;
  return (
    content.some((block) => block.type === 'image' || block.type === 'document') &&
    !content.some((block) => block.type === 'tool_result')
  );
}

/**
 * Advance a window's start to its first turn start, adjusting startOffset by
 * the bytes of the dropped lines. A window containing no turn start is
 * returned unchanged rather than emptied, so callers still make progress
 * through pathological stretches with no user prompt.
 */
export function snapWindowToTurnStart(window: TailWindow): TailWindow {
  let index = -1;
  for (let i = 0; i < window.lines.length; i++) {
    const line = window.lines[i];
    if (line === undefined) continue;
    const parsed = parseLine(line);
    if (parsed !== null && isTurnStart(parsed)) {
      index = i;
      break;
    }
  }
  if (index <= 0) return window;

  let droppedBytes = 0;
  for (let i = 0; i < index; i++) {
    const line = window.lines[i];
    if (line !== undefined) droppedBytes += lineByteLength(line);
  }
  return {
    lines: window.lines.slice(index),
    startOffset: window.startOffset + droppedBytes,
    endOffset: window.endOffset,
    fileSize: window.fileSize,
  };
}
