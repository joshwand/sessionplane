// Text helpers shared by the transcript cards, the folds, and the status
// line: the one argument worth showing for a tool call, and the truncation
// every one-line row uses.

import type { ChatItem, ToolFileView } from '@sessionplane/protocol';

type ToolItem = Extract<ChatItem, { kind: 'tool' }>;
export function isFileEdit(item: ChatItem): boolean {
  return item.kind === 'tool' && (['Edit', 'Write', 'fileChange'].includes(item.name)
    || toolFiles(item).some(file => (file.structuredPatch?.length ?? 0) > 0));
}

/** Both providers use the same edit presentation, even for a multi-file call. */
export function toolFiles(item: ToolItem): ToolFileView[] {
  return item.files ?? (item.file === undefined ? [] : [item.file]);
}

export function toolLabel(item: ToolItem): string {
  return item.name === 'fileChange' ? 'Edit' : item.name;
}

export function toolArgument(item: ToolItem): string {
  if (item.name === 'fileChange') {
    const paths = toolFiles(item).flatMap(file => file.filePath === undefined ? [] : [file.filePath]);
    return [...new Set(paths)].join(', ');
  }
  return primaryArg(item.name, item.input);
}

/** Longest single-line argument a summary row shows before it is elided. */
export const SUMMARY_ARG_MAX = 90;

const ARG_KEYS_BY_TOOL: Record<string, string[]> = {
  Bash: ['command'],
  Read: ['file_path'],
  Write: ['file_path'],
  Edit: ['file_path'],
  Glob: ['pattern'],
  Grep: ['pattern'],
  WebFetch: ['url'],
  WebSearch: ['query'],
  Task: ['description'],
  Agent: ['description'],
  Skill: ['skill'],
};

const FALLBACK_ARG_KEYS = ['file_path', 'command', 'pattern', 'description', 'query'];

/** The single input field that identifies what a tool call was about. */
export function primaryArg(name: string, input: unknown): string {
  if (typeof input !== 'object' || input === null) return '';
  const obj = input as Record<string, unknown>;
  for (const key of ARG_KEYS_BY_TOOL[name] ?? FALLBACK_ARG_KEYS) {
    const value = obj[key];
    if (typeof value === 'string') return value;
  }
  return '';
}

/** Elide the middle of an over-long string, keeping both of its ends legible. */
export function truncateMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 20)} … ${text.slice(-15)}`;
}

/** First line of a block of text, elided to fit a summary row. */
export function firstLine(text: string, max = 100): string {
  return truncateMiddle(text.split('\n', 1)[0] ?? '', max);
}
