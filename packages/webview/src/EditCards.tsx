import type { ChatItem, ToolFileView } from '@sessionplane/protocol';
import { DiffCard } from './ResultCards.js';
import { toolFiles } from './toolText.js';

/** One provider-neutral renderer, one directly expandable row per file. */
export function EditCards({ item }: { item: Extract<ChatItem, { kind: 'tool' }> }): JSX.Element {
  const recorded = toolFiles(item);
  const input = item.input !== null && typeof item.input === 'object' ? item.input as Record<string, unknown> : {};
  const files: ToolFileView[] = recorded.length > 0 ? recorded : [typeof input.file_path === 'string' ? { filePath: input.file_path } : {}];
  const diagnostic = [item.result?.text, item.result?.stderr, item.result?.stdout].filter(Boolean).join('\n');
  return <div className="item edit-group">
    {files.map((file, index) => <DiffCard key={`${file.filePath ?? 'pathless'}:${index}`} filePath={file.filePath}
      previousPath={file.previousPath} changeKind={file.changeKind} status={item.status}
      hunks={file.structuredPatch ?? []} diffText={file.diffText} toolUseId={item.id} timestamp={item.timestamp}
      diagnostic={diagnostic} />)}
  </div>;
}
