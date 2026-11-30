// Browser fixture for mock 13a. Uses the production renderer and stylesheet.
import { createRoot } from 'react-dom/client';
import type { ChatItem, ToolFileView } from '@sessionplane/protocol';
import { ChatItemView } from '../src/blocks.js';
import { SessionProvider, SessionRoot } from '../src/provider.js';
import '../src/style.css';

document.documentElement.style.cssText = '--vscode-editor-background:#181818;--vscode-editor-foreground:#ccc;--vscode-panel-border:#383838;--vscode-textLink-foreground:#8ba8c4;--vscode-editor-font-family:monospace;--vscode-font-size:14px;--vscode-font-family:Arial;--vscode-gitDecoration-addedResourceForeground:#8fae8c;--vscode-gitDecoration-deletedResourceForeground:#d16969;--vscode-descriptionForeground:#999;--vscode-sideBar-background:#222;--vscode-widget-border:#383838;--vscode-diffEditor-insertedLineBackground:#203020;--vscode-diffEditor-removedLineBackground:#352222';
document.body.style.cssText = 'margin:24px;background:#181818;color:#ccc;--vscode-editorWidget-background:#222;--vscode-textCodeBlock-background:#1c1c1c';
const patch = [{ oldStart: 214, oldLines: 4, newStart: 214, newLines: 6, lines: [
  ' const backups = snapshot.trackedFileBackups;', '- if (!backups) return null;',
  '+ if (!backups) await hydrate(session);', '+ this.emit("file-history-delta", sessionId);', ' return mapToolUseIds(backups);',
] }];
const files: ToolFileView[] = [
  { filePath: '/repo/packages/webview/src/ResultCards.tsx', structuredPatch: patch },
  { filePath: '/repo/packages/daemon/src/server.ts', structuredPatch: patch },
  { filePath: '/repo/packages/webview/src/EditCards.tsx', changeKind: 'add', structuredPatch: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 1, lines: ['+new file content'] }] },
  { filePath: '/repo/packages/webview/src/legacy-diff.tsx', changeKind: 'delete', structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 0, newLines: 0, lines: ['-deleted file content'] }] },
  { filePath: '/repo/src/cards/Result.tsx', previousPath: '/repo/src/ResultCards.tsx', structuredPatch: patch },
  { structuredPatch: patch },
  { filePath: '/repo/a/very/long/path/to/a/nested/package/that/must/preserve/the/filename/ImportantFilename.tsx', structuredPatch: patch },
];
const item: ChatItem = { kind: 'tool', id: 'edit', name: 'fileChange', input: {}, status: 'ok', files };
createRoot(document.getElementById('root')!).render(<SessionProvider value="codex"><SessionRoot value="/repo">
  <ChatItemView item={item} />
  <ChatItemView item={{ ...item, id: 'failure', files: [{ filePath: '/repo/packages/protocol/src/index.ts' }], status: 'error', result: { text: 'Old string not found — nothing was written' } }} />
</SessionRoot></SessionProvider>);
