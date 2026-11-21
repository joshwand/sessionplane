import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { ModelCombobox, type ModelComboboxItem } from '../src/ModelCombobox.js';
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
