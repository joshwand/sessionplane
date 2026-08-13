import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { ChatItem, DiffHunk, ToolResultView } from '@vsagent/protocol';

import { ChatItemView, toolOutputSegments, toolOutputText } from '../src/blocks.js';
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

  it('opens the hunks by default, under a summary carrying the stat', () => {
    // Before D12 the hunks appeared as soon as the tool row was opened; the
    // card must not have pushed them behind a second fold.
    const { container } = render(
      <DiffCard filePath="/x/y.ts" hunks={hunks} toolUseId="toolu_1" timestamp={undefined} />,
    );
    const fold = container.querySelector<HTMLDetailsElement>('details.diff-fold');
    expect(fold?.open).toBe(true);
    expect(container.querySelector('.diff-stat')?.textContent).toBe('+2 −2');
    expect(container.querySelector('.diff-hunk-count')?.textContent).toBe('2 hunks');
  });

  it('collapses to hide a long diff, and expands back to the hunk lines', () => {
    const { container } = render(
      <DiffCard filePath="/x/y.ts" hunks={hunks} toolUseId="toolu_1" timestamp={undefined} />,
    );
    const fold = container.querySelector<HTMLDetailsElement>('details.diff-fold');
    expect(fold).not.toBeNull();
    fold!.open = false;
    expect(fold!.open).toBe(false);
    fold!.open = true;
    expect(container.querySelectorAll('.line.add').length).toBe(2);
    expect(container.querySelectorAll('.line.del').length).toBe(2);
    expect(container.querySelector('.hunk-header')?.textContent).toContain('@@ -10,3 +10,4 @@');
  });

  it('still renders the hunks when the patch carries no file path', () => {
    const { container } = render(
      <DiffCard hunks={hunks} toolUseId="toolu_1" timestamp={undefined} />,
    );
    expect(container.querySelector('.file-link-row')).toBeNull();
    expect(container.querySelector('.diff-stat')?.textContent).toBe('+2 −2');
    expect(container.querySelectorAll('.line.add').length).toBe(2);
  });

  it('renders a pathless patch from the tool row too', () => {
    const item: ChatItem = {
      kind: 'tool',
      id: 'toolu_nopath',
      name: 'Edit',
      input: {},
      status: 'ok',
      file: { structuredPatch: hunks },
    };
    const { container } = render(<ChatItemView item={item} />);
    expect(container.querySelector('.diff-card')).not.toBeNull();
    expect(container.querySelectorAll('.line.add').length).toBe(2);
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
    expect(container.querySelector('.test-counts')?.textContent).toBe('1 failed · 127 passed');
    expect(container.querySelector('.test-framework')?.textContent).toBe('vitest');
    expect(container.querySelector('.test-failures li')?.textContent).toBe(
      'FAIL  test/queue.test.ts > queue > releases in order',
    );
    // The full output moves inside the fold rather than being printed twice.
    expect(container.querySelectorAll('pre.stdout').length).toBe(1);
    expect(container.querySelector('.test-output-fold > summary')?.textContent).toBe('Show 3 lines');
  });

  it('marks a failure on the collapsed row, in colour and in a glyph', () => {
    const { container } = render(<ChatItemView item={bashItem({ stdout: vitestOutput })} />);
    const badge = container.querySelector('summary .test-badge');
    expect(badge?.className).toContain('test-failed');
    expect(badge?.className).not.toContain('test-passed');
    expect(badge?.querySelector('.test-badge-glyph')?.textContent).toBe('✕');
    expect(badge?.textContent).toContain('1 failed');
  });

  it('marks a pass on the collapsed row without a glyph', () => {
    const item = bashItem({ stdout: '      Tests  128 passed (128)' });
    const { container } = render(<ChatItemView item={item} />);
    const badge = container.querySelector('summary .test-badge');
    expect(badge?.className).toContain('test-passed');
    expect(badge?.querySelector('.test-badge-glyph')).toBeNull();
  });

  it('shows the exit code the failed result opened with', () => {
    const item = bashItem({ text: `Exit code 1\n${vitestOutput}`, isError: true });
    const { container } = render(<ChatItemView item={item} />);
    expect(container.querySelector('.test-exit-code')?.textContent).toBe('exit 1');
  });

  it('reads red when every test passed but the command exited non-zero', () => {
    const item = bashItem({ text: 'Exit code 1\n===== 561 passed, 4 warnings in 30.00s =====' });
    const { container } = render(<ChatItemView item={item} />);
    expect(container.querySelector('.test-card')?.className).toContain('test-failed');
    expect(container.querySelector('.test-exit-code')?.className).toContain('test-exit-failed');
    expect(container.querySelector('.test-exit-note')?.textContent).toContain('exited 1');
    // The collapsed row cannot read as a plain pass either.
    const badge = container.querySelector('summary .test-badge');
    expect(badge?.className).toContain('test-failed');
    expect(badge?.textContent).toContain('exit 1');
  });

  it('says how many runs it summed when a command ran several suites', () => {
    const item = bashItem({
      stdout: ['      Tests  3 passed (3)', '      Tests  68 passed (68)'].join('\n'),
    });
    const { container } = render(<ChatItemView item={item} />);
    expect(container.querySelector('.test-counts')?.textContent).toContain('71 passed');
    expect(container.querySelector('.test-runs')?.textContent).toBe('2 runs');
  });

  it('keeps stderr in its own styled block inside the fold', () => {
    const item = bashItem({ stdout: 'ran the suite', stderr: '      Tests  8 passed (8)' });
    const { container } = render(<ChatItemView item={item} />);
    expect(container.querySelector('.test-card')).not.toBeNull();
    expect(container.querySelector('.test-output-fold pre.stdout')?.textContent).toBe(
      'ran the suite',
    );
    expect(container.querySelector('.test-output-fold pre.stderr')?.textContent).toBe(
      '      Tests  8 passed (8)',
    );
  });

  it('recognizes a saved log the command merely printed — known and accepted', () => {
    // `cat`/`tail` of a stored test log gets a card. The card is accurate about
    // the text in front of it; it just is not a run this command performed.
    // Deciding otherwise would mean sniffing the command line, which is the
    // guesswork this parser exists to avoid. Recorded so a change is deliberate.
    const item: ChatItem = {
      kind: 'tool',
      id: 'toolu_cat',
      name: 'Bash',
      input: { command: 'cat /tmp/last-test-run.log' },
      status: 'ok',
      result: { stdout: '      Tests  8 passed (8)' },
    };
    const { container } = render(<ChatItemView item={item} />);
    expect(container.querySelector('.test-counts')?.textContent).toBe('8 passed');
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

  it('keeps the streams apart when it splits them into segments', () => {
    expect(toolOutputSegments({ stdout: 'out', stderr: 'err' })).toEqual([
      { stream: 'stdout', text: 'out' },
      { stream: 'stderr', text: 'err' },
    ]);
    expect(toolOutputSegments({ text: 'Exit code 1' })).toEqual([
      { stream: 'stdout', text: 'Exit code 1' },
    ]);
    expect(toolOutputSegments(undefined)).toEqual([]);
  });

  it('counts lines in the expansion label', () => {
    expect(showLinesText(1)).toBe('Show 1 line');
    expect(showLinesText(240)).toBe('Show 240 lines');
  });
});
