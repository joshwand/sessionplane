import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { ChatItem } from '@sessionplane/protocol';

import { ChatItemView, elisionText } from '../src/blocks.js';
import { vscodeApi } from '../src/bridge.js';

describe('ChatItemView', () => {
  it('renders user markdown', () => {
    const item: ChatItem = { kind: 'user', id: 'u1', text: 'fix the **widget**' };
    render(<ChatItemView item={item} />);
    expect(screen.getByText('widget')).toBeTruthy();
  });

  it('renders an attached image as a data URI with its caption', () => {
    const item: ChatItem = {
      kind: 'user',
      id: 'u2',
      text: 'see this',
      attachments: [{ kind: 'image', mediaType: 'image/png', byteSize: 2048, data: 'AAAA' }],
    };
    const { container } = render(<ChatItemView item={item} />);
    const img = container.querySelector('img.chat-attachment-image');
    expect(img?.getAttribute('src')).toBe('data:image/png;base64,AAAA');
    expect(container.querySelector('.chat-attachment-caption')?.textContent).toBe('image/png · 2 KB');
  });

  it('expands and shrinks an attached image on click', () => {
    const item: ChatItem = {
      kind: 'user',
      id: 'u3',
      text: '',
      attachments: [{ kind: 'image', mediaType: 'image/png', byteSize: 2048, data: 'AAAA' }],
    };
    const { container } = render(<ChatItemView item={item} />);
    const button = container.querySelector('button.chat-attachment-button');
    expect(button?.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button!);
    expect(
      container.querySelector('button.chat-attachment-button')?.getAttribute('aria-expanded'),
    ).toBe('true');
    fireEvent.click(container.querySelector('button.chat-attachment-button')!);
    expect(
      container.querySelector('button.chat-attachment-button')?.getAttribute('aria-expanded'),
    ).toBe('false');
  });

  it('says why an elided attachment has no image, and draws none', () => {
    const item: ChatItem = {
      kind: 'user',
      id: 'u4',
      text: 'big one',
      attachments: [
        { kind: 'image', mediaType: 'image/png', byteSize: 6 * 1024 * 1024, elided: 'too-large' },
        { kind: 'document', mediaType: 'application/pdf', byteSize: 1024, elided: 'no-inline-view' },
      ],
    };
    const { container } = render(<ChatItemView item={item} />);
    expect(container.querySelector('img.chat-attachment-image')).toBeNull();
    const rows = [...container.querySelectorAll('.chat-attachment-elided')].map(
      (n) => n.textContent ?? '',
    );
    expect(rows[0]).toContain('too large to show inline');
    expect(rows[0]).toContain('6.0 MB');
    expect(rows[1]).toContain('application/pdf');
    expect(rows[1]).toContain('no preview in the panel');
  });

  it('renders no attachment list when a user turn has none', () => {
    const item: ChatItem = { kind: 'user', id: 'u5', text: 'plain' };
    const { container } = render(<ChatItemView item={item} />);
    expect(container.querySelector('.chat-attachments')).toBeNull();
  });

  it('describes the over-budget elision as a limit on the load', () => {
    expect(
      elisionText({ kind: 'image', mediaType: 'image/png', byteSize: 1, elided: 'over-budget' }),
    ).toContain('already carried its limit');
  });

  it('renders assistant text with sanitized markdown', () => {
    const item: ChatItem = {
      kind: 'assistant-text',
      id: 'a1',
      text: 'done `x` <script>alert(1)</script>',
    };
    const { container } = render(<ChatItemView item={item} />);
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('code')?.textContent).toBe('x');
  });

  it('renders a Bash tool with command and stdout', () => {
    const item: ChatItem = {
      kind: 'tool',
      id: 't1',
      name: 'Bash',
      input: { command: 'ls -la' },
      status: 'ok',
      result: { stdout: 'total 0' },
    };
    const { container } = render(<ChatItemView item={item} />);
    expect(container.querySelector('.tool-name')?.textContent).toBe('Bash');
    expect(container.querySelector('pre.command')?.textContent).toContain('ls -la');
    expect(container.querySelector('pre.stdout')?.textContent).toBe('total 0');
  });

  it('renders an Edit tool with a diff', () => {
    const item: ChatItem = {
      kind: 'tool',
      id: 't2',
      name: 'Edit',
      input: { file_path: '/x/y.ts' },
      status: 'ok',
      file: {
        filePath: '/x/y.ts',
        structuredPatch: [
          { oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-old line', '+new line'] },
        ],
      },
    };
    const { container } = render(<ChatItemView item={item} />);
    expect(container.querySelector('.line.add')?.textContent).toBe('+new line');
    expect(container.querySelector('.line.del')?.textContent).toBe('-old line');
    expect(container.querySelector('.edit-path')?.textContent).toBe('/x/y.ts');
  });

  it('posts openDiff with path, toolUseId, and timestamp from the open diff link', () => {
    const posted: unknown[] = [];
    (globalThis as { acquireVsCodeApi?: unknown }).acquireVsCodeApi = () => ({
      postMessage: (m: unknown) => posted.push(m),
    });
    const item: ChatItem = {
      kind: 'tool',
      id: 'toolu_diff',
      name: 'Edit',
      input: { file_path: '/x/y.ts' },
      status: 'ok',
      timestamp: '2026-08-01T00:00:05.000Z',
      file: {
        filePath: '/x/y.ts',
        structuredPatch: [
          { oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+b'] },
        ],
      },
    };
    const { container } = render(<ChatItemView item={item} />);
    const link = container.querySelector<HTMLAnchorElement>('.edit-header .open-diff');
    expect(link?.textContent).toBe('open diff');
    link?.click();
    expect(posted).toContainEqual({
      type: 'openDiff',
      path: '/x/y.ts',
      toolUseId: 'toolu_diff',
      timestamp: '2026-08-01T00:00:05.000Z',
    });
  });

  it('renders thinking collapsed with first line in summary', () => {
    const item: ChatItem = { kind: 'thinking', id: 'th1', text: 'first line\nsecond line' };
    const { container } = render(<ChatItemView item={item} />);
    const details = container.querySelector('details');
    expect(details?.open).toBe(false);
    expect(details?.querySelector('summary')?.textContent).toContain('first line');
  });

  it('renders nested subagent items', () => {
    const item: ChatItem = {
      kind: 'subagent',
      id: 's1',
      agentType: 'Explore',
      description: 'map the code',
      status: 'ok',
      items: [
        { kind: 'assistant-text', id: 's1a', text: 'inner result' },
        {
          kind: 'tool',
          id: 's1t',
          name: 'Grep',
          input: { pattern: 'foo' },
          status: 'ok',
          result: { text: '3 matches' },
        },
      ],
    };
    const { container } = render(<ChatItemView item={item} />);
    expect(container.textContent).toContain('Explore');
    expect(container.textContent).toContain('inner result');
    expect(container.textContent).toContain('3 matches');
  });

  it('posts forkFrom with the message uuid from turn-boundary items only', () => {
    // The bridge caches one api object for the module's lifetime, so capture
    // through that object rather than through a second acquireVsCodeApi stub.
    const posted: unknown[] = [];
    const api = vscodeApi();
    const originalPost = api.postMessage;
    api.postMessage = (m) => posted.push(m);
    try {
      const uuid = '11111111-2222-3333-4444-555555555555';

      const user: ChatItem = { kind: 'user', id: uuid, text: 'do the thing' };
      const userView = render(<ChatItemView item={user} />);
      userView.container.querySelector<HTMLButtonElement>('.fork-from')?.click();

      // Assistant items are keyed <uuid>:<blockIndex>; the fork uses the uuid.
      const assistant: ChatItem = { kind: 'assistant-text', id: `${uuid}:0`, text: 'done' };
      const assistantView = render(<ChatItemView item={assistant} />);
      assistantView.container.querySelector<HTMLButtonElement>('.fork-from')?.click();

      expect(posted).toEqual([
        { type: 'forkFrom', atUuid: uuid },
        { type: 'forkFrom', atUuid: uuid },
      ]);

      // Tool cards carry a toolUseId, never a transcript uuid: no affordance.
      const tool: ChatItem = {
        kind: 'tool',
        id: 'toolu_abc',
        name: 'Bash',
        input: { command: 'ls' },
        status: 'ok',
      };
      const toolView = render(<ChatItemView item={tool} />);
      expect(toolView.container.querySelector('.fork-from')).toBeNull();
    } finally {
      api.postMessage = originalPost;
    }
  });

  it('disables the fork button after the first click', () => {
    const posted: unknown[] = [];
    const api = vscodeApi();
    const originalPost = api.postMessage;
    api.postMessage = (m) => posted.push(m);
    try {
      const uuid = '11111111-2222-3333-4444-666666666666';
      const user: ChatItem = { kind: 'user', id: uuid, text: 'fork me once' };
      const { container } = render(<ChatItemView item={user} />);
      const button = container.querySelector<HTMLButtonElement>('.fork-from');
      if (button === null) throw new Error('fork button not rendered');
      fireEvent.click(button);
      fireEvent.click(button);
      expect(posted).toEqual([{ type: 'forkFrom', atUuid: uuid }]);
      expect(container.querySelector<HTMLButtonElement>('.fork-from')?.disabled).toBe(true);
    } finally {
      api.postMessage = originalPost;
    }
  });

  it('offers no fork button on items nested inside a subagent card', () => {
    // Nested user/assistant items come from subagent sidecar transcripts;
    // their uuids are absent from the main transcript.
    const uuid = '11111111-2222-3333-4444-777777777777';
    const item: ChatItem = {
      kind: 'subagent',
      id: 'sub1',
      agentType: 'Explore',
      description: 'look around',
      status: 'ok',
      items: [
        { kind: 'user', id: uuid, text: 'nested prompt' },
        { kind: 'assistant-text', id: `${uuid}:0`, text: 'nested answer' },
      ],
    };
    const { container } = render(<ChatItemView item={item} />);
    expect(container.querySelector('.fork-from')).toBeNull();
  });

  it('renders every kind without throwing', () => {
    const items: ChatItem[] = [
      { kind: 'compaction', id: 'c1', summary: 'earlier stuff' },
      { kind: 'system', id: 'sys1', subtype: 'local_command', text: 'out' },
      { kind: 'permission-request', id: 'p1', toolName: 'Bash', input: {} },
      { kind: 'tool', id: 't3', name: 'Mystery', input: null, status: 'error', result: { isError: true } },
    ];
    for (const item of items) {
      expect(() => render(<ChatItemView item={item} />)).not.toThrow();
    }
  });

  it('renders the Codex authoritative compaction boundary readably', () => {
    const { container } = render(
      <ChatItemView item={{ kind: 'system', id: 'compact', subtype: 'contextCompaction', text: '{}' }} />,
    );
    expect(container.querySelector('.item.compaction')?.textContent).toBe('— context compacted —');
  });

  describe('status marks', () => {
    const tool = (status: 'ok' | 'pending' | 'error'): ChatItem => ({
      kind: 'tool',
      id: `t-${status}`,
      name: 'Bash',
      input: { command: 'ls' },
      status,
    });

    it('draws a succeeded tool call as a check with a text alternative', () => {
      const { container } = render(<ChatItemView item={tool('ok')} />);
      const mark = container.querySelector('.glyph.status-ok');
      expect(mark?.textContent).toBe('✓');
      expect(mark?.getAttribute('aria-label')).toBe('Succeeded');
      expect(container.querySelector('.status-spinner')).toBeNull();
    });

    it('draws a pending tool call as the turning mark', () => {
      const { container } = render(<ChatItemView item={tool('pending')} />);
      const mark = container.querySelector('.glyph.status-pending');
      expect(mark?.querySelector('svg.status-spinner')).not.toBeNull();
      expect(mark?.querySelectorAll('.status-spinner-head')).toHaveLength(2);
      expect(mark?.getAttribute('aria-label')).toBe('Running');
      expect(mark?.textContent).toBe('');
    });

    it('draws a failed tool call as a cross', () => {
      const { container } = render(<ChatItemView item={tool('error')} />);
      const mark = container.querySelector('.glyph.status-error');
      expect(mark?.textContent).toBe('✕');
      expect(mark?.getAttribute('aria-label')).toBe('Failed');
    });
  });
});
