// The composer textarea's height follows its content (scrollHeight, so soft
// wraps count) between a floor and a ceiling of half the window. jsdom has no
// layout, so scrollHeight is stubbed per test.

import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { Composer } from '../src/Composer.js';

const WINDOW_HEIGHT = 800;
const CEILING = WINDOW_HEIGHT / 2;
const HEIGHT_KEY = 'sessionplane.composerHeight';
const LINE_HEIGHT = 20;

let contentHeight = 0;
/** When set, the rendered height the textarea is flexed down to, regardless of its inline height. */
let flexedHeight: number | undefined;
let observerCallbacks: Array<() => void> = [];
const originalInnerHeight = window.innerHeight;

function installStorage(initial?: string): void {
  const values = new Map<string, string>();
  if (initial !== undefined) values.set(HEIGHT_KEY, initial);
  Object.defineProperty(window, 'localStorage', {
    value: {
      getItem: (key: string): string | null => values.get(key) ?? null,
      setItem: (key: string, value: string): void => void values.set(key, value),
      removeItem: (key: string): void => void values.delete(key),
      clear: (): void => values.clear(),
    },
    configurable: true,
  });
}

beforeEach(() => {
  contentHeight = LINE_HEIGHT;
  Object.defineProperty(window, 'innerHeight', { value: WINDOW_HEIGHT, configurable: true });
  Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', {
    configurable: true,
    get: () => contentHeight,
  });
  // The rendered height is the inline height unless the dock flexes it lower.
  const rendered = (el: HTMLElement): number => flexedHeight ?? (parseFloat(el.style.height) || 0);
  Object.defineProperty(HTMLTextAreaElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return rendered(this);
    },
  });
  Object.defineProperty(HTMLTextAreaElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return rendered(this);
    },
  });
  flexedHeight = undefined;
  observerCallbacks = [];
  (globalThis as Record<string, unknown>).ResizeObserver = class {
    constructor(callback: () => void) {
      observerCallbacks.push(callback);
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  installStorage();
});

afterEach(() => {
  cleanup();
  Object.defineProperty(window, 'innerHeight', { value: originalInnerHeight, configurable: true });
  const proto = HTMLTextAreaElement.prototype as unknown as Record<string, unknown>;
  delete proto.scrollHeight;
  delete proto.clientHeight;
  delete proto.offsetHeight;
  delete (globalThis as Record<string, unknown>).ResizeObserver;
});

function renderComposer() {
  const result = render(
    <Composer
      running={false}
      busy={false}
      disabled={false}
      placeholder="Message"
      commands={[]}
      suggestions={{ query: '', files: [], truncated: false, limit: 20 }}
      attachments={[]}
      sentTokens={undefined}
      onQueryFiles={() => undefined}
      onAttachFiles={() => undefined}
      onCaptureSelection={() => undefined}
      canCaptureSelection
      onRemoveAttachment={() => undefined}
      onSend={() => undefined}
      onInterrupt={() => undefined}
    />,
  );
  const textarea = result.container.querySelector('textarea') as HTMLTextAreaElement;
  const handle = result.container.querySelector('.composer-resize-handle') as HTMLDivElement;
  return { ...result, textarea, handle };
}

function type(textarea: HTMLTextAreaElement, value: string, content: number): void {
  contentHeight = content;
  fireEvent.change(textarea, { target: { value } });
}

describe('composer auto-size', () => {
  it('starts at one line of content', () => {
    const { textarea } = renderComposer();
    expect(textarea.style.height).toBe(`${LINE_HEIGHT}px`);
  });

  it('grows with wrapped content that has no newline, then shrinks back', () => {
    const { textarea } = renderComposer();
    type(textarea, 'a long line that wraps', 3 * LINE_HEIGHT);
    expect(textarea.style.height).toBe(`${3 * LINE_HEIGHT}px`);
    type(textarea, '', LINE_HEIGHT);
    expect(textarea.style.height).toBe(`${LINE_HEIGHT}px`);
  });

  it('never grows past half the window and scrolls beyond it', () => {
    const { textarea } = renderComposer();
    type(textarea, 'tall', CEILING + 100);
    expect(textarea.style.height).toBe(`${CEILING}px`);
    expect(textarea.style.overflowY).toBe('auto');
    type(textarea, 'short', LINE_HEIGHT);
    expect(textarea.style.overflowY).toBe('hidden');
  });

  it('treats a dragged height as a floor that content can exceed', () => {
    installStorage('120');
    const { textarea } = renderComposer();
    expect(textarea.style.height).toBe('120px');
    type(textarea, 'x', LINE_HEIGHT);
    expect(textarea.style.height).toBe('120px');
    type(textarea, 'x\ny\nz', 200);
    expect(textarea.style.height).toBe('200px');
    type(textarea, '', LINE_HEIGHT);
    expect(textarea.style.height).toBe('120px');
  });

  it('follows a drag as the floor and returns to one line on double-click', () => {
    const { textarea, handle } = renderComposer();
    fireEvent.pointerDown(handle, { clientY: 500, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientY: 400, pointerId: 1 });
    expect(textarea.style.height).toBe(`${LINE_HEIGHT + 100}px`);
    fireEvent.pointerUp(handle, { clientY: 400, pointerId: 1 });
    fireEvent.doubleClick(handle);
    expect(textarea.style.height).toBe(`${LINE_HEIGHT}px`);
  });

  it('re-measures when the window is resized', () => {
    const { textarea } = renderComposer();
    type(textarea, 'tall', 300);
    expect(textarea.style.height).toBe('300px');
    Object.defineProperty(window, 'innerHeight', { value: 400, configurable: true });
    fireEvent(window, new Event('resize'));
    expect(textarea.style.height).toBe('200px');
  });

  it('measures with a hidden copy and leaves the live textarea unchanged', () => {
    const { textarea, container } = renderComposer();
    type(textarea, 'wrapped', 3 * LINE_HEIGHT);
    expect(container.querySelectorAll('textarea')).toHaveLength(1);
    expect(textarea.style.height).toBe(`${3 * LINE_HEIGHT}px`);
  });

  it('scrolls when the dock flexes the textarea below its content, even under the ceiling', () => {
    const { textarea } = renderComposer();
    type(textarea, 'wrapped', 100);
    expect(textarea.style.overflowY).toBe('hidden');
    flexedHeight = 60;
    type(textarea, 'wrapped!', 100);
    expect(textarea.style.overflowY).toBe('auto');
  });

  it('re-measures when the observed size changes and ignores its own writes', () => {
    const { textarea } = renderComposer();
    type(textarea, 'wrapped', 100);
    expect(textarea.style.overflowY).toBe('hidden');
    // The effect's own size is already recorded, so this must not re-measure.
    act(() => observerCallbacks.forEach((cb) => cb()));
    expect(textarea.style.overflowY).toBe('hidden');
    // A permission card takes dock space and flexes the textarea down.
    flexedHeight = 60;
    act(() => observerCallbacks.forEach((cb) => cb()));
    expect(textarea.style.overflowY).toBe('auto');
    // The same size observed again does nothing further.
    act(() => observerCallbacks.forEach((cb) => cb()));
    expect(textarea.style.overflowY).toBe('auto');
  });
});
