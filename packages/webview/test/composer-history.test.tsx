// Up-arrow recall of earlier prompts (B39). The prompt is written to history
// before it is handed to the host, so a send that never lands is still in the
// walk; the draft the user was in the middle of is kept while they walk past
// it, and given back when they arrow forward again.

import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { Composer, clearPromptHistory, readPromptHistory, withPrompt } from '../src/Composer.js';
import type { CommandInfo } from '../src/bridge.js';

const commands: CommandInfo[] = [{ name: 'plan', source: 'builtin' }];

/**
 * A working web storage for the composer to persist into. This runner's window
 * has a `localStorage` that is an empty object with no methods (node's own
 * experimental global, shadowing jsdom's), so the real storage path would
 * never be exercised without standing one up.
 */
function installStorage(behaviour: 'works' | 'refuses' | 'full' = 'works'): void {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string): string | null => {
      // A full store still answers reads; only writes fail.
      if (behaviour === 'refuses') throw new Error('storage disabled');
      return values.get(key) ?? null;
    },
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
beforeEach(() => {
  installStorage();
  // The in-memory fallback outlives a test, so clearing both stores is what
  // keeps these independent of the order they run in.
  clearPromptHistory();
});

function renderComposer(onSend: (text: string) => void = () => undefined, onFirstEdit?: () => void): HTMLElement {
  const { container } = render(
    <Composer
      onFirstEdit={onFirstEdit}
      running={false}
      busy={false}
      disabled={false}
      placeholder="Message"
      commands={commands}
      suggestions={undefined}
      attachments={[]}
      sentTokens={undefined}
      onQueryFiles={() => undefined}
      onAttachFiles={() => undefined}
      onCaptureSelection={() => undefined}
      canCaptureSelection
      onRemoveAttachment={() => undefined}
      onSend={onSend}
      onInterrupt={() => undefined}
    />,
  );
  return container;
}

function textarea(container: HTMLElement): HTMLTextAreaElement {
  return container.querySelector('textarea') as HTMLTextAreaElement;
}

it('notifies the host once on the first edit, not on focus or further typing', () => {
  let edits = 0;
  const container = renderComposer(undefined, () => { edits += 1; });
  textarea(container).focus();
  expect(edits).toBe(0);
  type(container, 'h');
  type(container, 'hello');
  type(container, '');
  expect(edits).toBe(1);
});

function type(container: HTMLElement, value: string): void {
  fireEvent.change(textarea(container), { target: { value } });
}

/** Press a key with the caret where the user would have left it. */
function press(container: HTMLElement, key: string, caret?: number): void {
  const el = textarea(container);
  const at = caret ?? el.value.length;
  el.setSelectionRange(at, at);
  fireEvent.keyDown(el, { key });
}

function send(container: HTMLElement, text: string): void {
  type(container, text);
  press(container, 'Enter');
}

describe('the history list itself', () => {
  it('puts the newest prompt at the front', () => {
    expect(withPrompt(['older'], 'newer')).toEqual(['newer', 'older']);
  });

  it('drops an earlier copy rather than repeating it', () => {
    // Twenty sends of the same prompt would otherwise bury the walk.
    expect(withPrompt(['b', 'a', 'c'], 'a')).toEqual(['a', 'b', 'c']);
  });

  it('keeps at most a hundred prompts', () => {
    let history: string[] = [];
    for (let i = 0; i < 120; i += 1) history = withPrompt(history, `prompt ${String(i)}`);
    expect(history.length).toBe(100);
    expect(history[0]).toBe('prompt 119');
    expect(history[99]).toBe('prompt 20');
  });

  it('ignores stored junk instead of failing the composer', () => {
    window.localStorage.setItem('sessionplane.promptHistory', '{not json');
    expect(readPromptHistory()).toEqual([]);
    window.localStorage.setItem('sessionplane.promptHistory', '["ok", 7, null]');
    expect(readPromptHistory()).toEqual(['ok']);
  });
});

describe('recalling an earlier prompt', () => {
  it('saves the prompt before the message is dispatched', () => {
    // The send is the risky part: if it fails or the panel dies with the
    // message in flight, the prompt has to already be recorded.
    const seen: string[][] = [];
    const container = renderComposer(() => seen.push(readPromptHistory()));
    send(container, 'the prompt');
    expect(seen).toEqual([['the prompt']]);
  });

  it('walks back with up arrow and forward with down arrow', () => {
    const container = renderComposer();
    send(container, 'first');
    send(container, 'second');
    press(container, 'ArrowUp', 0);
    expect(textarea(container).value).toBe('second');
    press(container, 'ArrowUp');
    expect(textarea(container).value).toBe('first');
    press(container, 'ArrowDown');
    expect(textarea(container).value).toBe('second');
  });

  it('stops at the oldest prompt rather than emptying the composer', () => {
    const container = renderComposer();
    send(container, 'only one');
    press(container, 'ArrowUp', 0);
    press(container, 'ArrowUp');
    press(container, 'ArrowUp');
    expect(textarea(container).value).toBe('only one');
  });

  it('gives the half-typed draft back when the walk comes forward again', () => {
    const container = renderComposer();
    send(container, 'sent earlier');
    type(container, 'half a thought');
    press(container, 'ArrowUp', 0);
    expect(textarea(container).value).toBe('sent earlier');
    press(container, 'ArrowDown');
    expect(textarea(container).value).toBe('half a thought');
  });

  it('leaves the arrows to the caret while the user is editing a draft', () => {
    // Up arrow from the middle of a multi-line draft moves between its lines;
    // only a caret at the very start starts a walk.
    const container = renderComposer();
    send(container, 'sent earlier');
    type(container, 'line one\nline two');
    press(container, 'ArrowUp', 12);
    expect(textarea(container).value).toBe('line one\nline two');
  });

  it('sends the recalled prompt as it stands', () => {
    const sent: string[] = [];
    const container = renderComposer((text) => sent.push(text));
    send(container, 'run the tests');
    press(container, 'ArrowUp', 0);
    press(container, 'Enter');
    expect(sent).toEqual(['run the tests', 'run the tests']);
  });

  it('ends the walk once the user types, so the arrows move the caret again', () => {
    const container = renderComposer();
    send(container, 'older');
    send(container, 'newer');
    press(container, 'ArrowUp', 0);
    expect(textarea(container).value).toBe('newer');
    type(container, 'newer, edited');
    press(container, 'ArrowDown');
    expect(textarea(container).value).toBe('newer, edited');
  });

  it('survives the composer being torn down and built again', () => {
    // Standing in for a panel closed and reopened: the history is in storage,
    // not in the component.
    const first = renderComposer();
    send(first, 'from the last panel');
    // In storage, not merely in a module the next render would share.
    expect(window.localStorage.getItem('sessionplane.promptHistory')).toBe('["from the last panel"]');
    cleanup();
    const second = renderComposer();
    press(second, 'ArrowUp', 0);
    expect(textarea(second).value).toBe('from the last panel');
  });

  it('recalls a prompt sent from another session', () => {
    // One history for every session, so the prompt worth recalling is there
    // whichever panel it was typed in.
    const other = renderComposer();
    send(other, 'the shared prompt');
    cleanup();
    const container = renderComposer();
    press(container, 'ArrowUp', 0);
    expect(textarea(container).value).toBe('the shared prompt');
  });

  it('leaves the arrows to the suggestion popover while it is open', () => {
    const container = renderComposer();
    send(container, 'earlier prompt');
    type(container, '/');
    press(container, 'ArrowUp', 0);
    // The popover took the key to move its selection; the composer still holds
    // what was typed.
    expect(textarea(container).value).toBe('/');
  });

  it('keeps the newest prompts when the store is full and only writes fail', () => {
    // The dangerous shape: reads keep answering with a list that no longer has
    // the prompt just sent, which is the one at risk.
    const container = renderComposer();
    send(container, 'before the store filled up');
    installStorage('full');
    send(container, 'written while full');
    press(container, 'ArrowUp', 0);
    expect(textarea(container).value).toBe('written while full');
  });

  it('holds a draft aside through a walk that was interrupted by an edit', () => {
    const container = renderComposer();
    send(container, 'an older prompt');
    type(container, 'the draft I care about');
    press(container, 'ArrowUp', 0);
    type(container, 'an older prompt, edited');
    // The edit ended the walk; walking again must not put the edited text in
    // the slot where the draft is being kept.
    press(container, 'ArrowUp', 0);
    press(container, 'ArrowDown');
    expect(textarea(container).value).toBe('the draft I care about');
  });

  it('ends the walk when a suggestion is composed on top of a recalled prompt', () => {
    const container = renderComposer();
    send(container, 'older prompt');
    send(container, 'newer prompt');
    press(container, 'ArrowUp', 0);
    expect(textarea(container).value).toBe('newer prompt');
    fireEvent.click(container.querySelector('.mention-trigger') as Element);
    expect(textarea(container).value).toBe('newer prompt @');
    // Nothing is offered for the empty query, so this key reaches the history
    // branch. With the walk properly ended it is an ordinary caret key from
    // the end of the text and leaves what was composed alone; with the walk
    // still armed it would step to the next entry and throw it away.
    press(container, 'ArrowUp');
    expect(textarea(container).value).toBe('newer prompt @');
  });

  it('keeps working when storage refuses to answer', () => {
    // A webview with storage disabled loses the walk when the panel closes,
    // but must not lose the feature while the panel is open.
    installStorage('refuses');
    const container = renderComposer();
    send(container, 'no storage here');
    press(container, 'ArrowUp', 0);
    expect(textarea(container).value).toBe('no storage here');
  });
});
