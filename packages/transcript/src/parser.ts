// Tolerant line classifier for ~/.claude transcript JSONL.
// Guarantee: parseLine never throws, whatever the input. Unknown or malformed
// lines are preserved so callers can render them as raw JSON instead of crashing.

import {
  MARKER_TYPES,
  type RawAssistantLine,
  type RawAttachmentLine,
  type RawMarkerLine,
  type RawProgressLine,
  type RawSystemLine,
  type RawUserLine,
} from './raw.js';

export type ParsedLine =
  | { kind: 'assistant'; line: RawAssistantLine }
  | { kind: 'user'; line: RawUserLine }
  | { kind: 'attachment'; line: RawAttachmentLine }
  | { kind: 'progress'; line: RawProgressLine }
  | { kind: 'system'; line: RawSystemLine }
  | { kind: 'marker'; line: RawMarkerLine }
  | { kind: 'unknown'; type: string | undefined; raw: Record<string, unknown> }
  | { kind: 'malformed'; text: string };

export function parseLine(text: string): ParsedLine | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;

  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return { kind: 'malformed', text: trimmed };
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { kind: 'unknown', type: undefined, raw: { value } };
  }

  const obj = value as Record<string, unknown>;
  const type = typeof obj['type'] === 'string' ? (obj['type'] as string) : undefined;

  switch (type) {
    case 'assistant':
      return { kind: 'assistant', line: obj as unknown as RawAssistantLine };
    case 'user':
      return { kind: 'user', line: obj as unknown as RawUserLine };
    case 'attachment':
      return { kind: 'attachment', line: obj as unknown as RawAttachmentLine };
    case 'progress':
      return { kind: 'progress', line: obj as unknown as RawProgressLine };
    case 'system':
      return { kind: 'system', line: obj as unknown as RawSystemLine };
    default:
      if (type !== undefined && MARKER_TYPES.has(type)) {
        return { kind: 'marker', line: obj as unknown as RawMarkerLine };
      }
      return { kind: 'unknown', type, raw: obj };
  }
}

/** Parse a whole buffer of newline-delimited JSON. Skips blank lines. */
export function parseLines(text: string): ParsedLine[] {
  const out: ParsedLine[] = [];
  for (const line of text.split('\n')) {
    const parsed = parseLine(line);
    if (parsed !== null) out.push(parsed);
  }
  return out;
}
