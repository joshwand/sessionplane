// The footer's / and @ buttons stand in for typing the trigger character, so
// what they insert has to be text the composer's own trigger detection reads
// back. Every case here checks the inserted string and then re-runs the real
// regexes from Composer.tsx over it, because a helper the pickers disagree
// with would insert a character that opens nothing.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Composer, appendTrigger } from '../src/Composer.js';
import type { CommandInfo, FileSuggestionState } from '../src/bridge.js';

afterEach(cleanup);

// Copied verbatim from updatePopover in Composer.tsx. A divergence between the
// two is exactly the failure these tests exist to catch, so the assertion that
// they still match the source is below.
const SLASH_RE = /(?:^|\n)\/([\w-]*)$/;
const AT_RE = /(?:^|\s)@([\w./-]*)$/;

const commands: CommandInfo[] = [
  { name: 'plan', description: 'Plan the work', source: 'builtin' },
  { name: 'review', source: 'builtin' },
];

const suggestions: FileSuggestionState = {
  query: '',
  files: [{ path: '/w/src/app.ts', relative: 'src/app.ts', name: 'app.ts' }],
  truncated: false,
  limit: 20,
};

function renderComposer(
  overrides: {
    disabled?: boolean;
    suggestions?: FileSuggestionState | undefined;
    onQueryFiles?: (query: string) => void;
  } = {},
) {
  const result = render(
    <Composer
      running={false}
      busy={false}
      disabled={overrides.disabled ?? false}
      placeholder="Message"
      commands={commands}
      suggestions={'suggestions' in overrides ? overrides.suggestions : suggestions}
      attachments={[]}
      sentTokens={undefined}
      onQueryFiles={overrides.onQueryFiles ?? (() => undefined)}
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
  const button = (kind: 'command' | 'mention'): HTMLButtonElement =>
    container.querySelector(`.composer-affordance.${kind}-trigger`) as HTMLButtonElement;
  /** Types `value` as the user would, cursor at the end. */
  const type = (value: string): void => {
    fireEvent.change(textarea, { target: { value, selectionStart: value.length } });
  };
  const popover = (): HTMLElement | null => container.querySelector('.suggest-popover');
  const optionLabels = (): string[] =>
    [...container.querySelectorAll('.suggest-label')].map((e) => e.textContent ?? '');
  return { ...result, container, textarea, button, type, popover, optionLabels };
}

describe('appendTrigger', () => {
  const cases: { name: string; text: string; trigger: '/' | '@'; expected: string }[] = [
    { name: 'empty field takes the bare trigger', text: '', trigger: '/', expected: '/' },
    { name: 'empty field takes the bare mention', text: '', trigger: '@', expected: '@' },
    {
      name: 'a trailing space is not a line start, so the command gets a newline',
      text: 'do this ',
      trigger: '/',
      expected: 'do this \n/',
    },
    {
      name: 'a trailing space already separates a mention',
      text: 'look at ',
      trigger: '@',
      expected: 'look at @',
    },
    {
      name: 'a trailing newline is already a line start',
      text: 'do this\n',
      trigger: '/',
      expected: 'do this\n/',
    },
    {
      name: 'a trailing newline also separates a mention',
      text: 'look at\n',
      trigger: '@',
      expected: 'look at\n@',
    },
    {
      name: 'mid-word text gets the newline the command needs',
      text: 'word',
      trigger: '/',
      expected: 'word\n/',
    },
    {
      name: 'mid-word text gets the space the mention needs',
      text: 'word',
      trigger: '@',
      expected: 'word @',
    },
    {
      name: 'multiple trailing spaces still get a newline before a command',
      text: 'do this   ',
      trigger: '/',
      expected: 'do this   \n/',
    },
  ];

  for (const c of cases) {
    it(c.name, () => {
      const next = appendTrigger(c.text, c.trigger);
      expect(next).toBe(c.expected);
      // And the picker reads it: the empty query is what opens an unfiltered list.
      const match = (c.trigger === '/' ? SLASH_RE : AT_RE).exec(next);
      expect(match, `${JSON.stringify(next)} does not match the ${c.trigger} trigger`).not.toBeNull();
      expect(match?.[1]).toBe('');
    });
  }

  it('uses the same regexes the composer detects triggers with', () => {
    // The two above are copies; when updatePopover's own patterns change,
    // these fail rather than quietly testing a fossil.
    const source = readFileSync(resolve(process.cwd(), 'src/Composer.tsx'), 'utf8');
    expect(source).toContain(SLASH_RE.source);
    expect(source).toContain(AT_RE.source);
  });
});

describe('Composer trigger buttons', () => {
  it('the command button inserts / and opens the command popover', () => {
    const view = renderComposer();
    fireEvent.click(view.button('command'));
    expect(view.textarea.value).toBe('/');
    expect(view.popover()).not.toBeNull();
    expect(view.optionLabels()).toEqual(['/plan', '/review']);
  });

  it('the mention button inserts @ and asks the host for files', () => {
    const onQueryFiles = vi.fn();
    const view = renderComposer({ onQueryFiles });
    fireEvent.click(view.button('mention'));
    expect(view.textarea.value).toBe('@');
    expect(onQueryFiles).toHaveBeenCalledWith('');
    expect(view.optionLabels()).toEqual(['app.ts']);
  });

  it('appends to text that already ends in a space', () => {
    const view = renderComposer();
    view.type('look at ');
    fireEvent.click(view.button('mention'));
    expect(view.textarea.value).toBe('look at @');
    expect(view.optionLabels()).toEqual(['app.ts']);
  });

  it('puts a command on its own line after a trailing space', () => {
    const view = renderComposer();
    view.type('do this ');
    fireEvent.click(view.button('command'));
    expect(view.textarea.value).toBe('do this \n/');
    expect(view.optionLabels()).toEqual(['/plan', '/review']);
  });

  it('reuses a trailing newline rather than adding another', () => {
    const view = renderComposer();
    view.type('do this\n');
    fireEvent.click(view.button('command'));
    expect(view.textarea.value).toBe('do this\n/');
    expect(view.optionLabels()).toEqual(['/plan', '/review']);
  });

  it('separates the trigger from mid-word text', () => {
    const view = renderComposer();
    view.type('word');
    fireEvent.click(view.button('mention'));
    expect(view.textarea.value).toBe('word @');
    expect(view.optionLabels()).toEqual(['app.ts']);
  });

  it('switches an open command popover to the file picker', () => {
    const view = renderComposer();
    view.type('/');
    expect(view.optionLabels()).toEqual(['/plan', '/review']);
    fireEvent.click(view.button('mention'));
    expect(view.textarea.value).toBe('/ @');
    expect(view.optionLabels()).toEqual(['app.ts']);
  });

  it('a second command click leaves the popover on the new trigger', () => {
    const view = renderComposer();
    fireEvent.click(view.button('command'));
    fireEvent.click(view.button('command'));
    expect(view.textarea.value).toBe('/\n/');
    expect(view.optionLabels()).toEqual(['/plan', '/review']);
  });

  it('both buttons are disabled with the composer', () => {
    const view = renderComposer({ disabled: true });
    expect(view.button('command').disabled).toBe(true);
    expect(view.button('mention').disabled).toBe(true);
    fireEvent.click(view.button('command'));
    fireEvent.click(view.button('mention'));
    expect(view.textarea.value).toBe('');
    expect(view.popover()).toBeNull();
  });
});
