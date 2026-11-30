import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { ChatItem, ToolFileView } from '@sessionplane/protocol';
import { ChatItemView, ToolChainView } from '../src/blocks.js';
import { SessionProvider, SessionRoot } from '../src/provider.js';
import { groupRows, summarizeItems } from '../src/folds.js';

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
  const summaryA = a.container.querySelector('summary')!.cloneNode(true) as HTMLElement;
  const summaryB = b.container.querySelector('summary')!.cloneNode(true) as HTMLElement;
  summaryA.querySelector('a')?.remove(); summaryB.querySelector('a')?.remove();
  expect(summaryB.innerHTML).toBe(summaryA.innerHTML);
  expect(summaryB.textContent).toContain('/repo/file.ts');
  expect(summaryB.textContent).toContain(status === 'error' ? 'Edit failed' : '+2 −1');
  expect(b.container.querySelector('details')?.open).toBe(false);
});

it('renders one directly expandable header per file', () => {
  const item: Tool = { ...codex, files: [file, { ...file, filePath: '/repo/second.ts' }] };
  const view = render(<ChatItemView item={item} />);
  const summaries = view.container.querySelectorAll('summary');
  expect(summaries).toHaveLength(2);
  expect(summaries[0]?.textContent).toContain('/repo/file.ts');
  expect(summaries[1]?.textContent).toContain('/repo/second.ts');
  expect([...summaries].every(summary => summary.textContent?.includes('+2 −1'))).toBe(true);
  expect(view.container.querySelector('.tool')).toBeNull();
  expect(summarizeItems([item])).toMatchObject({ toolNames: ['Edit'], filesTouched: 2 });
});

it('uses the same provider-neutral lead and file counts in folded tool groups', () => {
  const view = render(<ToolChainView items={[codex, { ...codex, id: 'two' }, { ...codex, id: 'three' }]} />);
  expect(view.container.querySelector('summary')?.textContent).toContain('Edit /repo/file.ts');
  expect(view.container.querySelector('summary')?.textContent).not.toContain('fileChange');
  expect(summarizeItems([codex, claude])).toMatchObject({ toolNames: ['Edit'], filesTouched: 1 });
  expect(groupRows([codex, { ...codex, id: 'two' }, { ...claude, id: 'three' }]).every(row => row.kind === 'item')).toBe(true);
});

it('does not invent counts for a patch without parsed hunks', () => {
  const view = render(<ChatItemView item={{ ...codex, files: [{ filePath: '/repo/new.ts', diffText: 'raw patch' }] }} />);
  expect(view.container.querySelector('summary')?.textContent).toContain('/repo/new.ts');
  expect(view.container.querySelector('summary .diff-stat')).toBeNull();
});

it('uses relative paths, marks file operations, and preserves failed diagnostics', () => {
  const item: Tool = { ...codex, files: [
    { ...file, changeKind: 'add' }, { ...file, filePath: '/repo/deleted.ts', changeKind: 'delete' },
    { ...file, filePath: '/repo/new.ts', previousPath: '/repo/old.ts' }, { structuredPatch: file.structuredPatch },
  ] };
  const view = render(<SessionProvider value="codex"><SessionRoot value="/repo"><ChatItemView item={item} /></SessionRoot></SessionProvider>);
  expect(view.getByText('file.ts')).toBeDefined();
  expect(view.getByText('new')).toBeDefined();
  expect(view.getByText('deleted')).toBeDefined();
  expect(view.getByText('old.ts → new.ts')).toBeDefined();
  expect(view.getByText('Patch with no file path recorded')).toBeDefined();
  expect(view.container.querySelector('.edit-delete a')).toBeNull();
  view.rerender(<ChatItemView item={{ ...claude, status: 'error', result: { text: 'Old string not found — nothing was written' } }} />);
  expect(view.container.querySelector('summary')?.textContent).toContain('Old string not found');
  expect(view.container.querySelector('summary .diff-stat')).toBeNull();
  expect(view.container.querySelector('summary a')).toBeNull();
  expect(view.container.querySelector('.edit-error-detail')?.textContent).toContain('nothing was written');
});
