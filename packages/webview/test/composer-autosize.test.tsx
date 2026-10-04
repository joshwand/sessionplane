// The composer textarea's height follows its content (scrollHeight, so soft
// wraps count) between a floor and a ceiling of half the window. jsdom has no
// layout, so scrollHeight is stubbed per test.

import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { Composer } from '../src/Composer.js';

const WINDOW_HEIGHT = 800;
const CEILING = WINDOW_HEIGHT / 2;
const HEIGHT_KEY = 'vsagent.composerHeight';
const LINE_HEIGHT = 20;

let contentHeight = 0;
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
  installStorage();
});

afterEach(() => {
  cleanup();
  Object.defineProperty(window, 'innerHeight', { value: originalInnerHeight, configurable: true });
  delete (HTMLTextAreaElement.prototype as unknown as Record<string, unknown>).scrollHeight;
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
    expect(textarea.style.height).toBe('124px');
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
});
