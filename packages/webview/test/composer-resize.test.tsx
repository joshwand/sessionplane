// The drag handle on the composer's top edge lets a user set its height by
// hand; the height persists across renders so it survives a panel reload.
// jsdom has no layout, so offsetHeight is always 0 — these tests seed the
// starting height either through localStorage (userHeight already applied,
// so offsetHeight reads it back via the inline style) or accept the drag's
// own MIN fallback and assert on the resulting delta instead of an absolute
// figure.

import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { Composer } from '../src/Composer.js';
import type { CommandInfo, FileSuggestionState } from '../src/bridge.js';

const HEIGHT_KEY = 'sessionplane.composerHeight';

const commands: CommandInfo[] = [{ name: 'plan', description: 'Plan the work', source: 'builtin' }];
const suggestions: FileSuggestionState = { query: '', files: [], truncated: false, limit: 20 };

/**
 * A working web storage for the composer to persist into. This runner's
 * window has a `localStorage` that is an empty object with no methods
 * (node's own experimental global, shadowing jsdom's), so the real storage
 * path would never be exercised without standing one up — see the same
 * pattern in composer-history.test.tsx.
 */
function installStorage(behaviour: 'works' | 'refuses' = 'works'): void {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string): string | null => values.get(key) ?? null,
    setItem: (key: string, value: string): void => {
      if (behaviour !== 'works') throw new Error('storage disabled');
      values.set(key, value);
    },
    removeItem: (key: string): void => void values.delete(key),
    clear: (): void => values.clear(),
  };
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
}

afterEach(cleanup);

function renderComposer() {
  const result = render(
    <Composer
      running={false}
      busy={false}
      disabled={false}
      placeholder="Message"
      commands={commands}
      suggestions={suggestions}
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
  const container = result.container;
  const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
  const handle = container.querySelector('.composer-resize-handle') as HTMLDivElement;
  return { ...result, textarea, handle };
}

/** offsetHeight is always 0 under jsdom; a drag's start height falls back to
 *  the current userHeight, or COMPOSER_MIN_HEIGHT_PX (24) with neither. */
const NO_LAYOUT_START_HEIGHT = 24;

beforeEach(() => {
  installStorage();
});

describe('composer resize', () => {
  it('has no inline height by default', () => {
    const { textarea } = renderComposer();
    expect(textarea.style.height).toBe('');
  });

  it('clamps a restored height against the current window on mount', () => {
    Object.defineProperty(window, 'innerHeight', { value: 400, configurable: true });
    const max = Math.floor(400 * 0.5);
    window.localStorage.setItem(HEIGHT_KEY, String(max + 500));
    const { textarea } = renderComposer();
    expect(textarea.style.height).toBe(`${max}px`);
  });

  it('drags from the fallback start height by the pointer delta', () => {
    const { textarea, handle } = renderComposer();
    fireEvent.pointerDown(handle, { clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientY: 200, pointerId: 1 });
    // Up is bigger: clientY dropped by 100, so height grows by 100 over the
    // fallback start.
    expect(textarea.style.height).toBe(`${NO_LAYOUT_START_HEIGHT + 100}px`);
  });

  it('clamps a drag past the max to a fraction of the window height', () => {
    Object.defineProperty(window, 'innerHeight', { value: 400, configurable: true });
    const { textarea, handle } = renderComposer();
    fireEvent.pointerDown(handle, { clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientY: -10000, pointerId: 1 });
    expect(textarea.style.height).toBe(`${Math.floor(400 * 0.5)}px`);
  });

  it('clamps a drag below the min to the min height', () => {
    const { textarea, handle } = renderComposer();
    fireEvent.pointerDown(handle, { clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientY: 10000, pointerId: 1 });
    expect(textarea.style.height).toBe('24px');
  });

  it('persists the dragged height on pointerup, and a fresh render restores it', () => {
    const { textarea, handle } = renderComposer();
    fireEvent.pointerDown(handle, { clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientY: 200, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientY: 200, pointerId: 1 });
    const expected = NO_LAYOUT_START_HEIGHT + 100;
    expect(window.localStorage.getItem(HEIGHT_KEY)).toBe(String(expected));

    cleanup();
    const again = renderComposer();
    expect(again.textarea.style.height).toBe(`${expected}px`);
  });

  it('double-click clears the inline height and the stored value', () => {
    const { textarea, handle } = renderComposer();
    fireEvent.pointerDown(handle, { clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientY: 200, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientY: 200, pointerId: 1 });
    expect(window.localStorage.getItem(HEIGHT_KEY)).not.toBeNull();

    fireEvent.doubleClick(handle);
    expect(textarea.style.height).toBe('');
    expect(window.localStorage.getItem(HEIGHT_KEY)).toBeNull();
  });

  it('does not crash when storage throws', () => {
    installStorage('refuses');
    const { textarea, handle } = renderComposer();
    fireEvent.pointerDown(handle, { clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientY: 200, pointerId: 1 });
    expect(() => fireEvent.pointerUp(handle, { clientY: 200, pointerId: 1 })).not.toThrow();
    expect(textarea.style.height).toBe(`${NO_LAYOUT_START_HEIGHT + 100}px`);
  });
});
