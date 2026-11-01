import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mermaidRender = vi.fn();
const mermaidInitialize = vi.fn();
vi.mock('mermaid', () => ({ default: { initialize: mermaidInitialize, render: mermaidRender } }));

import { Markdown } from '../src/markdown.js';
import { isClosedFence, resetMermaidCache } from '../src/markdown-mermaid.js';

const FLOWCHART_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" id="mermaid-1"><style>#mermaid-1 .node rect{fill:#333}</style>' +
  '<g class="node"><rect width="40" height="20"></rect>' +
  '<foreignObject width="40" height="20"><div xmlns="http://www.w3.org/1999/xhtml"><span class="nodeLabel">Start</span></div></foreignObject></g>' +
  '<script>alert(1)</script></svg>';
const FENCED = '```mermaid\ngraph TD; A-->B\n```';

beforeAll(() => {
  (globalThis as Record<string, unknown>)['acquireVsCodeApi'] = () => ({ postMessage: vi.fn() });
});
beforeEach(() => {
  mermaidRender.mockReset();
  mermaidInitialize.mockReset();
  mermaidRender.mockResolvedValue({ svg: FLOWCHART_SVG });
  resetMermaidCache();
  document.body.className = 'vscode-dark';
});
afterEach(cleanup);

describe('mermaid fence detection', () => {
  it('distinguishes closed from unclosed fences', () => {
    expect(isClosedFence('```mermaid\ngraph TD\n```')).toBe(true);
    expect(isClosedFence('```mermaid\ngraph TD\n```\n')).toBe(true);
    expect(isClosedFence('~~~mermaid\ngraph TD\n~~~')).toBe(true);
    expect(isClosedFence('```mermaid\ngraph TD')).toBe(false);
    expect(isClosedFence('```mermaid\n')).toBe(false);
    expect(isClosedFence('````mermaid\ngraph TD\n```')).toBe(false);
  });
});

describe('markdown mermaid', () => {
  it('renders a closed mermaid fence as an SVG, keeping labels and dropping scripts', async () => {
    const view = render(<Markdown text={FENCED} />);
    expect(view.container.querySelector('pre code')).not.toBeNull();
    await waitFor(() => expect(view.container.querySelector('.mermaid-diagram svg')).not.toBeNull());
    expect(view.container.querySelector('.nodeLabel')?.textContent).toBe('Start');
    expect(view.container.querySelector('svg style')).not.toBeNull();
    expect(view.container.querySelector('script')).toBeNull();
    expect(mermaidInitialize).toHaveBeenCalledWith(expect.objectContaining({ securityLevel: 'strict', theme: 'dark', startOnLoad: false }));
  });

  it('shows an unclosed streaming fence as a code block and never loads mermaid', async () => {
    const view = render(<Markdown text={'```mermaid\ngraph TD; A-->B'} />);
    await act(async () => { await Promise.resolve(); });
    expect(view.container.querySelector('pre code.language-mermaid')?.textContent).toContain('graph TD');
    expect(view.container.querySelector('.mermaid-diagram')).toBeNull();
    expect(mermaidRender).not.toHaveBeenCalled();
  });

  it('renders once the fence closes, and keeps the diagram synchronously through later deltas', async () => {
    const view = render(<Markdown text={'```mermaid\ngraph TD; A-->B'} />);
    view.rerender(<Markdown text={FENCED} />);
    await waitFor(() => expect(view.container.querySelector('.mermaid-diagram svg')).not.toBeNull());
    view.rerender(<Markdown text={`${FENCED}\n\nmore text`} />);
    expect(view.container.querySelector('.mermaid-diagram svg')).not.toBeNull();
    view.rerender(<Markdown text={`${FENCED}\n\nmore text, and more`} />);
    expect(view.container.querySelector('.mermaid-diagram svg')).not.toBeNull();
    await act(async () => { await Promise.resolve(); });
    expect(mermaidRender).toHaveBeenCalledTimes(1);
  });

  it('shares one render between identical sources', async () => {
    const view = render(<Markdown text={`${FENCED}\n\n${FENCED}`} />);
    await waitFor(() => expect(view.container.querySelectorAll('.mermaid-diagram svg')).toHaveLength(2));
    expect(mermaidRender).toHaveBeenCalledTimes(1);
  });

  it('shows the source and the parse error for invalid mermaid', async () => {
    mermaidRender.mockRejectedValue(new Error('Parse error on line 2'));
    const view = render(<Markdown text={'```mermaid\nnot a diagram\n```'} />);
    await waitFor(() => expect(view.container.querySelector('.mermaid-error')).not.toBeNull());
    expect(view.container.querySelector('.mermaid-error')?.textContent).toBe('Parse error on line 2');
    expect(view.container.querySelector('pre code')?.textContent).toContain('not a diagram');
  });

  it('leaves other languages as ordinary code blocks', async () => {
    const view = render(<Markdown text={'```ts\nconst a = 1;\n```'} />);
    expect(view.container.querySelector('pre code')?.textContent).toContain('const a');
    expect(mermaidRender).not.toHaveBeenCalled();
  });

  it('uses the default theme under a light VS Code theme and re-renders on theme change', async () => {
    document.body.className = 'vscode-light';
    const view = render(<Markdown text={FENCED} />);
    await waitFor(() => expect(view.container.querySelector('.mermaid-diagram svg')).not.toBeNull());
    expect(mermaidInitialize).toHaveBeenLastCalledWith(expect.objectContaining({ theme: 'default' }));
    act(() => { document.body.className = 'vscode-dark'; });
    await waitFor(() => expect(mermaidInitialize).toHaveBeenLastCalledWith(expect.objectContaining({ theme: 'dark' })));
    expect(mermaidRender).toHaveBeenCalledTimes(2);
  });
});
