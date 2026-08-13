import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { ChatItem, DiffHunk, ToolResultView } from '@vsagent/protocol';

import { ChatItemView, toolOutputText } from '../src/blocks.js';
import { DiffCard, diffStatText, diffTotals, hunkCountText, showLinesText } from '../src/ResultCards.js';

afterEach(cleanup);

const hunks: DiffHunk[] = [
  {
    oldStart: 10,
    oldLines: 3,
    newStart: 10,
    newLines: 4,
    lines: [' context', '-gone', '+added one', '+added two'],
  },
  {
    oldStart: 40,
    oldLines: 2,
    newStart: 41,
    newLines: 1,
    lines: ['-also gone', ' context'],
  },
];

describe('diff card', () => {
  it('totals added and removed lines across hunks', () => {
    expect(diffTotals(hunks)).toEqual({ added: 2, removed: 2 });
    expect(diffStatText({ added: 12, removed: 3 })).toBe('+12 −3');
    expect(hunkCountText(hunks)).toBe('2 hunks');
    expect(hunkCountText([hunks[0]!])).toBe('1 hunk');
  });

  it('folds the hunks behind a closed summary carrying the stat', () => {
    const { container } = render(
      <DiffCard filePath="/x/y.ts" hunks={hunks} toolUseId="toolu_1" timestamp={undefined} />,
    );
    const fold = container.querySelector<HTMLDetailsElement>('details.diff-fold');
    expect(fold?.open).toBe(false);
    expect(container.querySelector('.diff-stat')?.textContent).toBe('+2 −2');
    expect(container.querySelector('.diff-hunk-count')?.textContent).toBe('2 hunks');
  });

  it('expands to the hunk lines when opened', () => {
    const { container } = render(
      <DiffCard filePath="/x/y.ts" hunks={hunks} toolUseId="toolu_1" timestamp={undefined} />,
    );
    const fold = container.querySelector<HTMLDetailsElement>('details.diff-fold');
    expect(fold).not.toBeNull();
    fold!.open = true;
    expect(container.querySelectorAll('.line.add').length).toBe(2);
    expect(container.querySelectorAll('.line.del').length).toBe(2);
    expect(container.querySelector('.hunk-header')?.textContent).toContain('@@ -10,3 +10,4 @@');
  });

  it('posts openDiff from the card', () => {
    const posted: unknown[] = [];
    (globalThis as { acquireVsCodeApi?: unknown }).acquireVsCodeApi = () => ({
      postMessage: (m: unknown) => posted.push(m),
    });
    const { container } = render(
      <DiffCard
        filePath="/x/y.ts"
        hunks={hunks}
        toolUseId="toolu_1"
        timestamp="2026-08-01T00:00:05.000Z"
      />,
    );
    container.querySelector<HTMLAnchorElement>('.open-diff')?.click();
    expect(posted).toContainEqual({
      type: 'openDiff',
      path: '/x/y.ts',
      toolUseId: 'toolu_1',
      timestamp: '2026-08-01T00:00:05.000Z',
    });
  });

  it('shows the stat on the collapsed tool row', () => {
    const item: ChatItem = {
      kind: 'tool',
      id: 'toolu_2',
      name: 'Edit',
      input: { file_path: '/x/y.ts' },
      status: 'ok',
      file: { filePath: '/x/y.ts', structuredPatch: hunks },
    };
    const { container } = render(<ChatItemView item={item} />);
    expect(container.querySelector('summary .diff-stat')?.textContent).toBe('+2 −2');
  });
});

describe('test result card', () => {
  const vitestOutput = [
    ' FAIL  test/queue.test.ts > queue > releases in order',
    'AssertionError: expected 2 to be 3',
    '      Tests  1 failed | 127 passed (128)',
  ].join('\n');

  function bashItem(result: ToolResultView): ChatItem {
    return {
      kind: 'tool',
      id: 'toolu_bash',
      name: 'Bash',
      input: { command: 'pnpm -r test' },
      status: 'ok',
      result,
    };
  }

  it('replaces the raw output with a card when a run is recognized', () => {
    const { container } = render(<ChatItemView item={bashItem({ stdout: vitestOutput })} />);
    expect(container.querySelector('.test-counts')?.textContent).toBe('127 passed · 1 failed');
    expect(container.querySelector('.test-framework')?.textContent).toBe('vitest');
    expect(container.querySelector('.test-failures li')?.textContent).toBe(
      'FAIL  test/queue.test.ts > queue > releases in order',
    );
    // The full output moves inside the fold rather than being printed twice.
    expect(container.querySelectorAll('pre.stdout').length).toBe(1);
    expect(container.querySelector('.test-output-fold > summary')?.textContent).toBe('Show 3 lines');
    expect(container.querySelector('summary .test-badge')?.textContent).toBe(
      '127 passed · 1 failed',
    );
  });

  it('shows the exit code the failed result opened with', () => {
    const item = bashItem({ text: `Exit code 1\n${vitestOutput}`, isError: true });
    const { container } = render(<ChatItemView item={item} />);
    expect(container.querySelector('.test-exit-code')?.textContent).toBe('exit 1');
  });

  it('leaves unrecognized Bash output rendering as plain output', () => {
    const { container } = render(<ChatItemView item={bashItem({ stdout: 'total 0\n.' })} />);
    expect(container.querySelector('.test-card')).toBeNull();
    expect(container.querySelector('pre.stdout')?.textContent).toBe('total 0\n.');
  });

  it('does not read non-Bash tool output as a test run', () => {
    const item: ChatItem = {
      kind: 'tool',
      id: 'toolu_read',
      name: 'Read',
      input: { file_path: '/x/notes.txt' },
      status: 'ok',
      result: { text: '      Tests  1 failed | 127 passed (128)' },
    };
    const { container } = render(<ChatItemView item={item} />);
    expect(container.querySelector('.test-card')).toBeNull();
  });

  it('joins the streams the runner may have written to', () => {
    expect(toolOutputText({ stdout: 'out', stderr: 'err' })).toBe('out\nerr');
    expect(toolOutputText(undefined)).toBe('');
    expect(toolOutputText({})).toBe('');
  });

  it('counts lines in the expansion label', () => {
    expect(showLinesText(1)).toBe('Show 1 line');
    expect(showLinesText(240)).toBe('Show 240 lines');
  });
});
