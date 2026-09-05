import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { ChatItem, ToolFileView } from '@vsagent/protocol';
import { ChatItemView, ToolChainView } from '../src/blocks.js';
import { SessionProvider } from '../src/provider.js';
import { summarizeItems } from '../src/folds.js';

afterEach(cleanup);
const file: ToolFileView = { filePath: '/repo/file.ts', structuredPatch: [
  { oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: ['-before', '+after', '+more'] },
] };
type Tool = Extract<ChatItem, { kind: 'tool' }>;
const codex: Tool = { kind: 'tool', id: 'edit', name: 'fileChange', input: { changes: [] }, status: 'ok', files: [file] };
const claude: Tool = { kind: 'tool', id: 'edit', name: 'Edit', input: { file_path: file.filePath }, status: 'ok', file };

it.each(['pending', 'ok', 'error'] as const)('matches the Claude collapsed edit summary for %s', status => {
  const a = render(<SessionProvider value="claude"><ChatItemView item={{ ...claude, status }} /></SessionProvider>);
  const b = render(<SessionProvider value="codex"><ChatItemView item={{ ...codex, status }} /></SessionProvider>);
  expect(b.container.querySelector('summary')?.innerHTML).toBe(a.container.querySelector('summary')?.innerHTML);
  expect(b.container.querySelector('summary')?.textContent).toContain('Edit/repo/file.ts+2 −1');
  expect(b.container.querySelector('details')?.open).toBe(false);
});

it('summarizes every file and aggregates hunks before expanding a multi-file edit', () => {
  const item: Tool = { ...codex, files: [file, { ...file, filePath: '/repo/second.ts' }] };
  const view = render(<ChatItemView item={item} />);
  const summary = view.container.querySelector('summary')!;
  expect(summary.textContent).toContain('/repo/file.ts, /repo/second.ts');
  expect(summary.textContent).toContain('+4 −2');
  expect(summary.textContent).not.toContain('fileChange');
  expect(summarizeItems([item])).toMatchObject({ toolNames: ['Edit'], filesTouched: 2 });
});

it('uses the same provider-neutral lead and file counts in folded tool groups', () => {
  const view = render(<ToolChainView items={[codex, { ...codex, id: 'two' }, { ...codex, id: 'three' }]} />);
  expect(view.container.querySelector('summary')?.textContent).toContain('Edit /repo/file.ts');
  expect(view.container.querySelector('summary')?.textContent).not.toContain('fileChange');
  expect(summarizeItems([codex, claude])).toMatchObject({ toolNames: ['Edit'], filesTouched: 1 });
});

it('does not invent counts for a patch without parsed hunks', () => {
  const view = render(<ChatItemView item={{ ...codex, files: [{ filePath: '/repo/new.ts', diffText: 'raw patch' }] }} />);
  expect(view.container.querySelector('summary')?.textContent).toContain('Edit/repo/new.ts');
  expect(view.container.querySelector('summary .diff-stat')).toBeNull();
});
