import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mermaidRender = vi.fn();
const mermaidInitialize = vi.fn();
vi.mock('mermaid', () => ({ default: { initialize: mermaidInitialize, render: mermaidRender } }));

import { Markdown } from '../src/markdown.js';
import { MERMAID_MAX_DIAGRAMS_PER_VIEW, MERMAID_RENDER_TIMEOUT_MS, isClosedFence, resetMermaidCache, setMermaidCacheMaxChars, setMermaidLoader } from '../src/markdown-mermaid.js';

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

  it('applies the CommonMark rules to the closing line', () => {
    expect(isClosedFence('```mermaid\ngraph TD\n    ```')).toBe(false);
    expect(isClosedFence('```mermaid\ngraph TD\n   ```')).toBe(true);
    expect(isClosedFence('~~~mermaid\ngraph TD\n~~~')).toBe(true);
    expect(isClosedFence('```mermaid\ngraph TD\n~~~')).toBe(false);
    expect(isClosedFence('```mermaid\ngraph TD\n`````')).toBe(true);
    expect(isClosedFence('````mermaid\ngraph TD\n```')).toBe(false);
    expect(isClosedFence('```mermaid\ngraph TD\n```   ')).toBe(true);
    expect(isClosedFence('```mermaid\r\ngraph TD\r\n```\r\n')).toBe(true);
    expect(isClosedFence('```mermaid\r\ngraph TD\r\n    ```\r\n')).toBe(false);
    expect(isClosedFence('```mermaid\ngraph TD\n``` x')).toBe(false);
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

describe('forged placeholders', () => {
  const FORGED_DIV = '<div class="mermaid-diagram" data-mermaid-key="dark:anything"></div>';

  it('does not inject SVG for agent-written placeholder markup', async () => {
    const first = render(<Markdown text={FENCED} />);
    await waitFor(() => expect(first.container.querySelector('.mermaid-diagram svg')).not.toBeNull());
    first.unmount();
    const forged = [
      FORGED_DIV,
      `<style>${FORGED_DIV}</style>`,
      `<a href="https://example.com" title='${FORGED_DIV}'>x</a>`,
      `<a href="https://example.com">${FORGED_DIV}</a>`,
    ];
    for (const html of forged) {
      const view = render(<Markdown text={html} />);
      expect(view.container.querySelector('svg'), html).toBeNull();
      expect(view.container.innerHTML, html).not.toContain('<svg');
      view.unmount();
    }
  });

  it('does not inject SVG when the forger guesses the key of a cached diagram', async () => {
    const first = render(<Markdown text={FENCED} />);
    await waitFor(() => expect(first.container.querySelector('.mermaid-diagram svg')).not.toBeNull());
    const key = first.container.querySelector('.mermaid-diagram')?.getAttribute('data-mermaid-key');
    expect(key).toBeNull();
    first.unmount();
    const view = render(<Markdown text={'<div class="mermaid-diagram" data-mermaid-key="dark:x"></div>'} />);
    expect(view.container.querySelector('svg')).toBeNull();
    expect(view.container.querySelector('[data-mermaid-key]')).toBeNull();
  });
});

describe('mermaid svg sanitizing', () => {
  it('strips remote image sources from htmlLabels and svg image elements, keeping data: images', async () => {
    mermaidRender.mockResolvedValue({
      svg:
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><g>' +
        '<foreignObject width="40" height="20"><div xmlns="http://www.w3.org/1999/xhtml"><img id="remote" src="https://evil.example/a.png"></div></foreignObject>' +
        '<image id="r1" href="https://evil.example/b.png"></image>' +
        '<image id="r2" xlink:href="https://evil.example/c.png"></image>' +
        '<image id="ok" href="data:image/png;base64,iVBORw0KGgo="></image></g></svg>',
    });
    const view = render(<Markdown text={FENCED} />);
    await waitFor(() => expect(view.container.querySelector('.mermaid-diagram svg')).not.toBeNull());
    expect(view.container.querySelector('#remote')?.hasAttribute('src')).toBe(false);
    expect(view.container.querySelector('#r1')?.getAttribute('href')).toBeNull();
    expect(view.container.querySelector('#r2')?.getAttribute('xlink:href')).toBeNull();
    expect(view.container.querySelector('#ok')?.getAttribute('href')).toContain('data:image/png');
    expect(view.container.innerHTML).not.toContain('evil.example');
  });
});

describe('mermaid configuration', () => {
  it('locks the options that could inject CSS', async () => {
    const view = render(<Markdown text={FENCED} />);
    await waitFor(() => expect(view.container.querySelector('.mermaid-diagram svg')).not.toBeNull());
    const config = mermaidInitialize.mock.calls[0]?.[0] as { secure: string[] };
    expect(config.secure).toEqual(
      expect.arrayContaining(['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering', 'maxEdges', 'themeCSS', 'themeVariables', 'fontFamily']),
    );
  });
});

describe('mermaid robustness', () => {
  it('records a timeout error and frees the queue', async () => {
    vi.useFakeTimers();
    try {
      mermaidRender.mockImplementationOnce(() => new Promise(() => {}));
      const view = render(<Markdown text={'```mermaid\ngraph TD; X-->Y\n```\n\n' + FENCED} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(MERMAID_RENDER_TIMEOUT_MS + 1); });
      expect(view.container.querySelector('.mermaid-error')?.textContent).toBe('diagram took too long to render');
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      expect(view.container.querySelector('.mermaid-diagram svg')).not.toBeNull();
      expect(mermaidRender).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders at most the per-view cap of diagrams and notes the rest', async () => {
    const total = MERMAID_MAX_DIAGRAMS_PER_VIEW + 2;
    const text = Array.from({ length: total }, (_, i) => `\`\`\`mermaid\ngraph TD; A${i}-->B\n\`\`\``).join('\n\n');
    const view = render(<Markdown text={text} />);
    await waitFor(() => expect(view.container.querySelectorAll('.mermaid-diagram svg')).toHaveLength(MERMAID_MAX_DIAGRAMS_PER_VIEW));
    expect(mermaidRender).toHaveBeenCalledTimes(MERMAID_MAX_DIAGRAMS_PER_VIEW);
    expect(view.container.querySelectorAll('.mermaid-error')).toHaveLength(2);
    expect(view.container.querySelectorAll('pre code.language-mermaid')).toHaveLength(2);
  });

  it('retries after the mermaid module fails to load instead of caching an error', async () => {
    const loader = vi.fn().mockRejectedValueOnce(new Error('chunk failed')).mockResolvedValue({ initialize: mermaidInitialize, render: mermaidRender });
    setMermaidLoader(loader);
    const view = render(<Markdown text={FENCED} />);
    await waitFor(() => expect(loader).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(view.container.querySelector('.mermaid-error')).toBeNull();
    expect(view.container.querySelector('pre code')).not.toBeNull();
    view.rerender(<Markdown text={`${FENCED}\n\nmore`} />);
    await waitFor(() => expect(view.container.querySelector('.mermaid-diagram svg')).not.toBeNull());
    expect(loader).toHaveBeenCalledTimes(2);
  });
});

describe('mermaid cache pinning', () => {
  it('keeps diagrams shown by mounted views even when they exceed the cap', async () => {
    setMermaidCacheMaxChars(300);
    const other = '```mermaid\ngraph TD; P-->Q\n```';
    const view = render(<><Markdown text={FENCED} /><Markdown text={other} /></>);
    await waitFor(() => expect(view.container.querySelectorAll('.mermaid-diagram svg')).toHaveLength(2));
    await act(async () => { await Promise.resolve(); });
    expect(mermaidRender).toHaveBeenCalledTimes(2);
    view.rerender(<><Markdown text={`${FENCED} `} /><Markdown text={`${other} `} /></>);
    expect(view.container.querySelectorAll('.mermaid-diagram svg')).toHaveLength(2);
    expect(mermaidRender).toHaveBeenCalledTimes(2);
  });
});

