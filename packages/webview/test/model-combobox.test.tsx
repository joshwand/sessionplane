import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { ModelCombobox, ROW_HEIGHT_DOUBLE, ROW_HEIGHT_FOOTER, ROW_HEIGHT_SINGLE, type ModelComboboxItem } from '../src/ModelCombobox.js';
import {
  buildRows,
  dedupeItems,
  formatContextLength,
  formatPricing,
  matchesQuery,
} from '../src/model-combobox/filter.js';

beforeAll(() => {
  (globalThis as Record<string, unknown>)['ResizeObserver'] ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  // jsdom reports zero sizes; the virtualizer needs a viewport to window rows.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 280 });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 400 });
});
afterEach(cleanup);

const items: ModelComboboxItem[] = [
  { id: 'anthropic/claude-sonnet', displayName: 'Sonnet' },
  { id: 'openai/gpt-5', displayName: 'GPT Five' },
  { id: 'misc/other' },
];

function setup(props: Partial<React.ComponentProps<typeof ModelCombobox>> = {}) {
  const onSelect = vi.fn();
  const utils = render(<ModelCombobox items={items} value="misc/other" onSelect={onSelect} label="Model" {...props} />);
  const open = (): HTMLInputElement => {
    fireEvent.click(screen.getByRole('button', { name: 'Model' }));
    return screen.getByRole('combobox') as HTMLInputElement;
  };
  return { onSelect, open, ...utils };
}
const optionTexts = (): string[] => screen.queryAllByRole('option').map(o => o.textContent ?? '');

describe('credits pricing and unavailable models', () => {
  const blocked: ModelComboboxItem = { id: 'copilot/blocked', displayName: 'Blocked Model', unavailable: { code: 'policy_disabled', message: 'Disabled by your organization' } };
  const codeOnly: ModelComboboxItem = { id: 'copilot/code-only', displayName: 'Code Only', unavailable: { code: 'not_entitled' } };
  const withUnavailable: ModelComboboxItem[] = [blocked, codeOnly, { id: 'a/one', displayName: 'One' }, { id: 'a/two', displayName: 'Two' }];

  it('shows credits beside USD prices only when credits are present', () => {
    expect(formatPricing({ inputPerMillionTokens: 1, outputPerMillionTokens: 5, credits: { inputPerMillionTokens: 100, outputPerMillionTokens: 500 } }))
      .toBe('$1 / $5 per M (100 / 500 credits)');
    expect(formatPricing({ inputPerMillionTokens: 1, outputPerMillionTokens: 5 })).toBe('$1 / $5 per M tokens');
  });

  it('sorts unavailable rows after available ones, keeping relative order', () => {
    const { rows } = buildRows({ items: withUnavailable, value: '', query: '' });
    expect(rows.map(r => r.id)).toEqual(['a/one', 'a/two', 'copilot/blocked', 'copilot/code-only']);
  });

  it('renders the reason, greys the row and marks it aria-disabled', () => {
    const { open } = setup({ items: withUnavailable, value: '' });
    open();
    const options = screen.getAllByRole('option');
    const row = options.find(o => o.textContent?.includes('Blocked Model'))!;
    expect(row.getAttribute('aria-disabled')).toBe('true');
    expect(row.classList.contains('unavailable')).toBe(true);
    expect(row.textContent).toContain('Disabled by your organization');
    expect(row.getAttribute('title')).toBe('Disabled by your organization');
    const codeRow = options.find(o => o.textContent?.includes('Code Only'))!;
    expect(codeRow.textContent).toContain('not_entitled');
    expect(options.find(o => o.textContent?.includes('One'))!.getAttribute('aria-disabled')).toBeNull();
  });

  it('does not select an unavailable row by click', () => {
    const { open, onSelect } = setup({ items: withUnavailable, value: '' });
    open();
    fireEvent.click(screen.getAllByRole('option').find(o => o.textContent?.includes('Blocked Model'))!);
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).not.toBeNull();
  });

  it('skips unavailable rows with the arrow keys and ignores Enter on them', () => {
    const { open, onSelect } = setup({ items: withUnavailable, value: '' });
    const input = open();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]![0]).not.toMatch(/^copilot\//);
  });

  it('ignores Enter when only unavailable rows match', () => {
    const { open, onSelect } = setup({ items: withUnavailable, value: '' });
    const input = open();
    fireEvent.change(input, { target: { value: 'blocked' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('pure helpers', () => {
  it('formats context length compactly', () => {
    expect(formatContextLength(200_000)).toBe('200K');
    expect(formatContextLength(1_000_000)).toBe('1M');
    expect(formatContextLength(1_500_000)).toBe('1.5M');
    expect(formatContextLength(512)).toBe('512');
  });
  it('formats pricing and zero as free', () => {
    expect(formatPricing({ inputPerMillionTokens: 3, outputPerMillionTokens: 15 })).toBe('$3 / $15 per M tokens');
    expect(formatPricing({ inputPerMillionTokens: 0, outputPerMillionTokens: 0 })).toBe('free / free per M tokens');
    expect(formatPricing({ inputPerMillionTokens: 0.25, outputPerMillionTokens: 1.5 })).toBe('$0.25 / $1.5 per M tokens');
  });
  it('matches case-insensitively on id and display name with a trimmed query', () => {
    expect(matchesQuery(items[1]!, '  GPT ')).toBe(true);
    expect(matchesQuery(items[1]!, 'OPENAI/')).toBe(true);
    expect(matchesQuery(items[1]!, 'claude')).toBe(false);
    expect(matchesQuery(items[1]!, '   ')).toBe(true);
  });
  it('collapses duplicate ids, first wins', () => {
    const out = dedupeItems([{ id: 'a', displayName: 'First' }, { id: 'b' }, { id: 'a', displayName: 'Second' }]);
    expect(out.map(i => i.displayName)).toEqual(['First', undefined]);
  });
  it('buildRows keeps the current value and flags a missing one', () => {
    const built = buildRows({ items, value: 'gone', query: 'zzz' });
    expect(built.rows.map(r => r.id)).toEqual(['gone']);
    expect(built.rows[0]?.missing).toBe(true);
    expect(built.noOtherMatches).toBe(true);
  });
});

describe('ModelCombobox', () => {
  it('shows the current display name or id when closed', () => {
    setup({ value: 'openai/gpt-5' });
    expect(screen.getByRole('button', { name: 'Model' }).textContent).toBe('GPT Five');
    cleanup();
    setup({ value: 'misc/other' });
    expect(screen.getByRole('button', { name: 'Model' }).textContent).toBe('misc/other');
  });

  it('has combobox and listbox ARIA wiring', () => {
    const { open } = setup();
    const input = open();
    expect(input.getAttribute('aria-expanded')).toBe('true');
    const list = screen.getByRole('listbox');
    expect(input.getAttribute('aria-controls')).toBe(list.id);
    const selected = screen.getAllByRole('option').filter(o => o.getAttribute('aria-selected') === 'true');
    expect(selected).toHaveLength(1);
    expect(input.getAttribute('aria-activedescendant')).toBe(selected[0]?.id);
  });

  it('filters by id and by display name', () => {
    const { open } = setup({ value: '' });
    const input = open();
    fireEvent.change(input, { target: { value: 'OPENAI' } });
    expect(optionTexts()).toHaveLength(1);
    expect(optionTexts()[0]).toContain('GPT Five');
    fireEvent.change(input, { target: { value: 'sonn' } });
    expect(optionTexts()[0]).toContain('Sonnet');
  });

  it('retains the current selection under a non-matching query and says so', () => {
    const { open } = setup({ value: 'misc/other' });
    fireEvent.change(open(), { target: { value: 'zzzz' } });
    expect(optionTexts()).toHaveLength(1);
    expect(optionTexts()[0]).toContain('misc/other');
    expect(screen.getByText(/No other matching models/)).toBeTruthy();
  });

  it('shows a missing id as a selectable synthetic first row', () => {
    const { open, onSelect } = setup({ value: 'saved-id', missingLabel: 'saved/manual ID' });
    open();
    expect(optionTexts()[0]).toContain('saved-id (saved/manual ID)');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'sonn' } });
    expect(optionTexts()[0]).toContain('saved-id');
    fireEvent.click(screen.getAllByRole('option')[1]!);
    expect(onSelect).toHaveBeenCalledWith('anthropic/claude-sonnet');
  });

  it('marks an item flagged saved with the saved label and muted style', () => {
    const { open, onSelect } = setup({ items: [...items, { id: 'gone/model', saved: true }], savedLabel: 'saved ID' });
    open();
    const row = screen.getAllByRole('option').find(o => o.textContent?.includes('gone/model'))!;
    expect(row.textContent).toContain('gone/model (saved ID)');
    expect(row.className).toContain('missing');
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledWith('gone/model');
  });

  it('selects the missing row without error and closes', () => {
    const { open, onSelect } = setup({ value: 'saved-id' });
    open();
    fireEvent.click(screen.getAllByRole('option')[0]!);
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('moves with arrow keys and selects with Enter', () => {
    const { open, onSelect } = setup({ value: '' });
    const input = open();
    expect(input.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[0]?.id);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('openai/gpt-5');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('opens on ArrowDown from the closed button', () => {
    setup();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Model' }), { key: 'ArrowDown' });
    expect(screen.getByRole('listbox')).toBeTruthy();
  });

  it('closes on Escape without selecting and restores focus', async () => {
    const { open, onSelect } = setup();
    const input = open();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Model' })));
  });

  it('closes on an outside click', () => {
    const { open, onSelect } = setup();
    open();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('selects an empty option as the empty string', () => {
    const { open, onSelect } = setup({ emptyOption: { label: 'Use default model', selectable: true } });
    open();
    expect(optionTexts()[0]).toBe('Use default model');
    fireEvent.click(screen.getAllByRole('option')[0]!);
    expect(onSelect).toHaveBeenCalledWith('');
  });

  it('does not select a non-selectable empty option', () => {
    const { open, onSelect } = setup({ emptyOption: { label: 'Choose a model', selectable: false } });
    open();
    fireEvent.click(screen.getAllByRole('option')[0]!);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('renders metadata when present and omits it when absent', () => {
    const rich: ModelComboboxItem[] = [
      { id: 'p/paid', displayName: 'Paid', contextLength: 200_000, pricing: { inputPerMillionTokens: 3, outputPerMillionTokens: 15 } },
      { id: 'p/free', displayName: 'Free', contextLength: 1_000_000, pricing: { inputPerMillionTokens: 0, outputPerMillionTokens: 0 } },
      { id: 'p/bare' },
    ];
    const { open } = setup({ items: rich, value: '' });
    open();
    const [paid, free, bare] = screen.getAllByRole('option');
    expect(paid?.textContent).toContain('200K tokens');
    expect(paid?.textContent).toContain('$3 / $15 per M tokens');
    expect(paid?.textContent).toContain('p/paid');
    expect(free?.textContent).toContain('1M tokens');
    expect(free?.textContent).toContain('free / free per M tokens');
    expect(bare?.textContent).toBe('p/bare');
  });

  it('collapses duplicate ids', () => {
    const { open } = setup({ items: [{ id: 'a', displayName: 'First' }, { id: 'a', displayName: 'Second' }], value: '' });
    open();
    expect(optionTexts()).toHaveLength(1);
    expect(optionTexts()[0]).toContain('First');
  });

  it('does not open when disabled', () => {
    setup({ disabled: true });
    const button = screen.getByRole('button', { name: 'Model' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.keyDown(button, { key: 'ArrowDown' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  describe('virtualization', () => {
    const many: ModelComboboxItem[] = Array.from({ length: 500 }, (_, i) => ({ id: `vendor/model-${i}`, displayName: `Model ${i}` }));

    it('renders only a window of 500 items', () => {
      const { open } = setup({ items: many, value: '' });
      open();
      const count = screen.getAllByRole('option').length;
      expect(count).toBeGreaterThan(0);
      expect(count).toBeLessThan(60);
      expect(screen.queryByText('Model 437')).toBeNull();
    });

    it('makes a deep item rendered and selectable by typing', () => {
      const { open, onSelect } = setup({ items: many, value: '' });
      const input = open();
      fireEvent.change(input, { target: { value: 'model-437' } });
      expect(optionTexts()).toHaveLength(1);
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onSelect).toHaveBeenCalledWith('vendor/model-437');
    });
  });
});

describe('review fixes', () => {
  it('formats small prices without losing significant digits', () => {
    const f = (n: number): string => formatPricing({ inputPerMillionTokens: n, outputPerMillionTokens: 15 });
    expect(f(0.15)).toBe('$0.15 / $15 per M tokens');
    expect(f(0.125)).toBe('$0.125 / $15 per M tokens');
    expect(f(0.001)).toBe('$0.001 / $15 per M tokens');
    expect(f(3)).toBe('$3 / $15 per M tokens');
  });

  it('promotes a near-million context length to M', () => {
    expect(formatContextLength(999_999)).toBe('1M');
    expect(formatContextLength(999_000)).toBe('999K');
  });

  it('activates the first match after a query, skipping the current row', () => {
    const { open, onSelect } = setup({ value: 'misc/other' });
    const input = open();
    fireEvent.change(input, { target: { value: 'o' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('anthropic/claude-sonnet');
  });

  it('skips a missing row and the empty option when activating a match', () => {
    const { open, onSelect } = setup({ value: 'saved-id', emptyOption: { label: 'Default', selectable: true } });
    const input = open();
    fireEvent.change(input, { target: { value: 'gpt' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('openai/gpt-5');
  });

  it('ignores keys while IME composing', () => {
    const { open, onSelect } = setup({ value: '' });
    const input = open();
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole('listbox')).toBeTruthy();
  });

  it('closes when disabled becomes true while open', () => {
    const onSelect = vi.fn();
    const { rerender } = render(<ModelCombobox items={items} value="" onSelect={onSelect} label="Model" />);
    fireEvent.click(screen.getByRole('button', { name: 'Model' }));
    expect(screen.getByRole('listbox')).toBeTruthy();
    rerender(<ModelCombobox items={items} value="" onSelect={onSelect} label="Model" disabled />);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('keeps the active option rendered and referenced on End in a 500-row list', () => {
    const many: ModelComboboxItem[] = Array.from({ length: 500 }, (_, i) => ({ id: `v/m-${i}` }));
    const { open } = setup({ items: many, value: '' });
    const input = open();
    fireEvent.keyDown(input, { key: 'End' });
    const last = screen.getAllByRole('option').at(-1)!;
    expect(last.textContent).toBe('v/m-499');
    expect(last.getAttribute('aria-posinset')).toBe('500');
    expect(last.getAttribute('aria-setsize')).toBe('500');
    expect(input.getAttribute('aria-activedescendant')).toBe(last.id);
  });

  it('stops Escape from reaching document listeners only while open', () => {
    const seen = vi.fn();
    document.addEventListener('keydown', seen);
    const { open } = setup();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Model' }), { key: 'Escape' });
    expect(seen).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(open(), { key: 'Escape' });
    expect(seen).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', seen);
  });

  it('renders description as a title and applies aria-describedby', () => {
    const { open } = setup({ items: [{ id: 'a', description: 'fast one' }], value: '', ariaDescribedBy: 'hint' });
    expect(screen.getByRole('button', { name: 'Model' }).getAttribute('aria-describedby')).toBe('hint');
    const input = open();
    expect(input.getAttribute('aria-describedby')).toBe('hint');
    expect(screen.getAllByRole('option')[0]?.getAttribute('title')).toBe('fast one');
  });

  it('opens upward when requested', () => {
    const { open, container } = setup({ placement: 'above' });
    open();
    expect(container.querySelector('.model-combobox-popup.above')).not.toBeNull();
  });

  it('closes on blur', () => {
    const { open } = setup();
    const input = open();
    fireEvent.blur(input, { relatedTarget: document.body });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('reflects value changes while closed and open', () => {
    const onSelect = vi.fn();
    const { rerender } = render(<ModelCombobox items={items} value="openai/gpt-5" onSelect={onSelect} label="Model" />);
    rerender(<ModelCombobox items={items} value="anthropic/claude-sonnet" onSelect={onSelect} label="Model" />);
    expect(screen.getByRole('button', { name: 'Model' }).textContent).toBe('Sonnet');
    fireEvent.click(screen.getByRole('button', { name: 'Model' }));
    rerender(<ModelCombobox items={items} value="openai/gpt-5" onSelect={onSelect} label="Model" />);
    const selected = screen.getAllByRole('option').filter(o => o.getAttribute('aria-selected') === 'true');
    expect(selected[0]?.textContent).toContain('GPT Five');
  });

  it('clamps the active index when the list shrinks', () => {
    const { open, onSelect } = setup({ value: '' });
    const input = open();
    fireEvent.keyDown(input, { key: 'End' });
    fireEvent.change(input, { target: { value: 'sonn' } });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('anthropic/claude-sonnet');
  });

  it('skips a non-selectable empty row for initial focus, arrows, Home and End', () => {
    const { open, onSelect } = setup({ value: '', emptyOption: { label: 'Choose a model', selectable: false } });
    const input = open();
    const active = (): string => screen.getAllByRole('option').find(o => o.className.includes('active'))?.textContent ?? '';
    expect(active()).toContain('Sonnet');
    expect(screen.getAllByRole('option')[0]?.getAttribute('aria-selected')).toBe('false');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(active()).toContain('misc/other');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(active()).toContain('Sonnet');
    fireEvent.keyDown(input, { key: 'End' });
    expect(active()).toContain('misc/other');
    fireEvent.keyDown(input, { key: 'Home' });
    expect(active()).toContain('Sonnet');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('anthropic/claude-sonnet');
  });

  it('titles the closed trigger with the ID only when it differs from the display name', () => {
    setup({ value: 'openai/gpt-5' });
    expect(screen.getByRole('button', { name: 'Model' }).getAttribute('title')).toBe('openai/gpt-5');
    cleanup();
    setup({ value: 'misc/other' });
    expect(screen.getByRole('button', { name: 'Model' }).getAttribute('title')).toBeNull();
    cleanup();
    setup({ value: 'openai/gpt-5', title: 'Pick a model' });
    expect(screen.getByRole('button', { name: 'Model' }).getAttribute('title')).toBe('Pick a model');
  });
});

describe('persistent trigger, checkmark, and variant', () => {
  it('keeps the trigger rendered, expanded, and labelled while open', () => {
    const { open } = setup({ id: 'picker' });
    const input = open();
    const trigger = screen.getByRole('button', { name: 'Model' });
    expect(trigger.id).toBe('picker');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(input.id).toBe('picker-search');
    expect(input.getAttribute('aria-expanded')).toBe('true');
  });

  it('marks only the current row with a checkmark', () => {
    const { open } = setup({ value: 'openai/gpt-5' });
    open();
    const options = screen.getAllByRole('option');
    const checked = options.filter(o => o.querySelector('.model-combobox-check svg') !== null);
    expect(checked).toHaveLength(1);
    expect(checked[0]?.getAttribute('aria-selected')).toBe('true');
    expect(checked[0]?.textContent).toContain('GPT Five');
  });

  it('applies the variant class, defaulting to field', () => {
    const { container } = setup({ variant: 'toolbar' });
    expect(container.querySelector('.model-combobox.toolbar')).not.toBeNull();
    cleanup();
    const second = setup();
    expect(second.container.querySelector('.model-combobox.field')).not.toBeNull();
  });
});

describe('row heights, trigger toggling, names, and Shift+Tab', () => {
  const heightItems: ModelComboboxItem[] = [
    { id: 'two-line', displayName: 'Alpha' },
    { id: 'one-line' },
  ];
  const expectHeightsMatchContent = (): void => {
    const options = screen.getAllByRole('option');
    for (const option of options) {
      const expected = option.querySelector('.model-combobox-id') !== null ? ROW_HEIGHT_DOUBLE : ROW_HEIGHT_SINGLE;
      expect((option as HTMLElement).style.height).toBe(`${expected}px`);
    }
  };

  it('resizes rows when a same-length filter swaps a two-line row for a one-line row', () => {
    const { open } = setup({ items: heightItems, value: '' });
    const input = open();
    fireEvent.change(input, { target: { value: 'two-line' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expectHeightsMatchContent();
    expect(screen.getAllByRole('option')[0]?.querySelector('.model-combobox-id')).not.toBeNull();
    fireEvent.change(input, { target: { value: 'one-line' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expectHeightsMatchContent();
    expect(screen.getAllByRole('option')[0]?.querySelector('.model-combobox-id')).toBeNull();
  });

  it('closes on a trigger click that follows a mousedown made while open', () => {
    const { open } = setup();
    open();
    const trigger = screen.getByRole('button', { name: 'Model' });
    fireEvent.mouseDown(trigger);
    fireEvent.click(trigger);
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('closes on Shift+Tab from the input', () => {
    const { open } = setup();
    const input = open();
    fireEvent.keyDown(input, { key: 'Tab', shiftKey: true });
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('names the search input and listbox distinctly from the trigger', () => {
    const { open } = setup();
    const input = open();
    expect(input.getAttribute('aria-label')).toBe('Search models');
    expect(screen.getByRole('listbox').getAttribute('aria-label')).toBe('Model options');
    expect(screen.getByRole('button', { name: 'Model' })).toBeTruthy();
  });
});

describe('stars', () => {
  const starButtons = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('.model-combobox-star'));

  it('shows no star control without onToggleStar', () => {
    const { open } = setup({ starred: ['openai/gpt-5'] });
    open();
    expect(starButtons()).toHaveLength(0);
    expect(screen.getByRole('combobox').getAttribute('aria-keyshortcuts')).toBeNull();
  });

  it('clicking a star toggles without selecting or closing', () => {
    const onToggleStar = vi.fn();
    const { open, onSelect } = setup({ starred: ['openai/gpt-5'], onToggleStar });
    open();
    const buttons = starButtons();
    expect(buttons).toHaveLength(items.length);
    const gpt = buttons.find(b => b.closest('[role="option"]')?.textContent?.includes('GPT Five'))!;
    expect(gpt.title).toBe('Unstar (Alt+S)');
    expect(gpt.classList.contains('starred')).toBe(true);
    expect(fireEvent.mouseDown(gpt)).toBe(false);
    fireEvent.click(gpt);
    expect(onToggleStar).toHaveBeenCalledWith('openai/gpt-5', false);
    const sonnet = buttons.find(b => b.closest('[role="option"]')?.textContent?.includes('Sonnet'))!;
    expect(sonnet.title).toBe('Star (Alt+S)');
    fireEvent.click(sonnet);
    expect(onToggleStar).toHaveBeenCalledWith('anthropic/claude-sonnet', true);
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).not.toBeNull();
  });

  it('Alt+S toggles the active row by key code, and advertises the shortcut', () => {
    const onToggleStar = vi.fn();
    const { open } = setup({ onToggleStar, starred: [] });
    const input = open();
    expect(input.getAttribute('aria-keyshortcuts')).toBe('Alt+S');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(fireEvent.keyDown(input, { key: 'ß', code: 'KeyS', altKey: true })).toBe(false);
    expect(onToggleStar).toHaveBeenCalledTimes(1);
    expect(onToggleStar).toHaveBeenCalledWith('anthropic/claude-sonnet', true);
    fireEvent.keyDown(input, { key: 's', code: 'KeyS' });
    expect(onToggleStar).toHaveBeenCalledTimes(1);
  });

  it('describes starred rows to assistive tech', () => {
    const { open } = setup({ onToggleStar: vi.fn(), starred: ['openai/gpt-5'] });
    open();
    const options = screen.getAllByRole('option');
    const gpt = options.find(o => o.textContent?.includes('GPT Five'))!;
    expect(gpt.getAttribute('aria-description')).toBe('starred');
    expect(options.filter(o => o.getAttribute('aria-description') === 'starred')).toHaveLength(1);
  });

  it('never offers a star on the empty option', () => {
    const { open } = setup({ onToggleStar: vi.fn(), emptyOption: { label: 'Default', selectable: true } });
    open();
    const first = screen.getAllByRole('option')[0]!;
    expect(first.querySelector('.model-combobox-star')).toBeNull();
  });
});

describe('shortlist view', () => {
  const catalog: ModelComboboxItem[] = Array.from({ length: 30 }, (_, i) => ({ id: `m/${i}`, displayName: `Model ${i}` }));

  it('lists only the shortlist in order with a footer, then searches the full catalog', () => {
    const onSelect = vi.fn();
    render(<ModelCombobox items={catalog} value="m/3" onSelect={onSelect} label="Model" shortlistIds={['m/3', 'm/9', 'm/1', 'm/9']} />);
    fireEvent.click(screen.getByRole('button', { name: 'Model' }));
    expect(optionTexts()).toEqual(['Model 3m/3', 'Model 9m/9', 'Model 1m/1', 'Type to search all 30 models']);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'model 2' } });
    expect(optionTexts().some(t => t.startsWith('Model 20'))).toBe(true);
    expect(optionTexts().some(t => t.startsWith('Type to search'))).toBe(false);
  });

  it('skips the footer for keyboard navigation and refuses to select it', () => {
    const onSelect = vi.fn();
    render(<ModelCombobox items={catalog} value="m/3" onSelect={onSelect} label="Model" shortlistIds={['m/3', 'm/9']} />);
    fireEvent.click(screen.getByRole('button', { name: 'Model' }));
    const input = screen.getByRole('combobox');
    fireEvent.keyDown(input, { key: 'End' });
    expect(input.getAttribute('aria-activedescendant')).toMatch(/-opt-1$/);
    fireEvent.click(screen.getByText('Type to search all 30 models'));
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).not.toBeNull();
  });

  it('shows a shortlisted ID absent from the catalog as selectable and saved', () => {
    const onSelect = vi.fn();
    render(<ModelCombobox items={catalog} value="m/3" onSelect={onSelect} label="Model" shortlistIds={['m/3', 'gone/x']} />);
    fireEvent.click(screen.getByRole('button', { name: 'Model' }));
    const row = screen.getByRole('option', { name: /gone\/x/ });
    expect(row.textContent).toContain('(saved ID)');
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledWith('gone/x');
  });

  it('uses savedLabel and sizes the footer row', () => {
    render(<ModelCombobox items={catalog} value="m/3" onSelect={vi.fn()} label="Model" savedLabel="stale" shortlistIds={['gone/x']} />);
    fireEvent.click(screen.getByRole('button', { name: 'Model' }));
    expect(screen.getByRole('option', { name: /gone\/x/ }).textContent).toContain('(stale)');
    const footer = screen.getByText('Type to search all 30 models').closest<HTMLElement>('[role="option"]')!;
    expect(footer.style.height).toBe(`${ROW_HEIGHT_FOOTER}px`);
    expect(footer.getAttribute('aria-disabled')).toBe('true');
  });
});

describe('review follow-ups', () => {
  const catalog: ModelComboboxItem[] = Array.from({ length: 30 }, (_, i) => ({ id: `m/${i}`, displayName: `Model ${i}` }));

  it('has no active row when nothing is selectable', () => {
    render(<ModelCombobox items={catalog} value="" onSelect={vi.fn()} label="Model" shortlistIds={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Model' }));
    expect(optionTexts()).toEqual(['Type to search all 30 models']);
    expect(document.querySelector('.model-combobox-option.active')).toBeNull();
    expect(screen.getByRole('combobox').hasAttribute('aria-activedescendant')).toBe(false);
  });

  it('counts only selectable rows in aria-setsize and omits it on the footer', () => {
    render(<ModelCombobox items={catalog} value="m/3" onSelect={vi.fn()} label="Model" shortlistIds={['m/3', 'm/9']} />);
    fireEvent.click(screen.getByRole('button', { name: 'Model' }));
    const options = screen.getAllByRole('option');
    expect(options[0]!.getAttribute('aria-setsize')).toBe('2');
    expect(options[2]!.hasAttribute('aria-setsize')).toBe(false);
    expect(options[2]!.hasAttribute('aria-posinset')).toBe(false);
  });

  it('does not toggle on Ctrl+Alt+S (AltGr), Meta or Shift variants', () => {
    const onToggleStar = vi.fn();
    const { open } = setup({ onToggleStar });
    const input = open();
    fireEvent.keyDown(input, { code: 'KeyS', altKey: true, ctrlKey: true });
    fireEvent.keyDown(input, { code: 'KeyS', altKey: true, metaKey: true });
    fireEvent.keyDown(input, { code: 'KeyS', altKey: true, shiftKey: true });
    expect(onToggleStar).not.toHaveBeenCalled();
  });

  it('keeps a row unstarred while open and drops it after reopening', () => {
    const ids = ['m/3', 'm/9', 'm/1'];
    const view = render(<ModelCombobox items={catalog} value="m/3" onSelect={vi.fn()} label="Model" shortlistIds={ids} />);
    fireEvent.click(screen.getByRole('button', { name: 'Model' }));
    view.rerender(<ModelCombobox items={catalog} value="m/3" onSelect={vi.fn()} label="Model" shortlistIds={['m/3', 'm/1', 'm/20']} />);
    expect(optionTexts().map(t => t.replace(/m\/\d+$/, ''))).toEqual(['Model 3', 'Model 9', 'Model 1', 'Model 20', 'Type to search all 30 models']);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Model' }));
    expect(optionTexts().map(t => t.replace(/m\/\d+$/, ''))).toEqual(['Model 3', 'Model 1', 'Model 20', 'Type to search all 30 models']);
  });
});
