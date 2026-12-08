import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { optionIds, pick, shown, stubElementSizes } from './model-picker-helpers.js';
import { ModelPicker, type ModelPickerProps } from '../src/settings/ModelPicker.js';

const catalog = [
  { id: 'vendor/alpha', canonical: 'canonical-alpha', displayName: 'Alpha' },
  { id: 'vendor/beta', canonical: 'canonical-beta', displayName: 'Beta', contextLength: 200_000, pricing: { inputPerMillionTokens: 3, outputPerMillionTokens: 15 } },
];
function props(overrides: Partial<ModelPickerProps> = {}): ModelPickerProps {
  return { label: 'Primary model', value: 'vendor/alpha', catalog, onChange: vi.fn(), onRefresh: vi.fn(), ...overrides };
}
const LABEL = 'Primary model';
const open = (): HTMLInputElement => {
  fireEvent.click(screen.getByRole('button', { name: LABEL }));
  return screen.getByRole('combobox', { name: 'Search models' }) as HTMLInputElement;
};
const optionTexts = (): string[] => screen.queryAllByRole('option').map(option => option.textContent ?? '');
stubElementSizes();
afterEach(cleanup);

describe('ModelPicker', () => {
  it('filters by ID and display name while retaining the selected row', () => {
    const p = props(); render(<ModelPicker {...p} />);
    const input = open();
    fireEvent.change(input, { target: { value: 'BETA' } });
    expect(optionTexts().some(text => text.includes('vendor/beta'))).toBe(true);
    expect(optionTexts().some(text => text.includes('Alpha'))).toBe(true);
    fireEvent.change(input, { target: { value: 'vendor/b' } });
    expect(optionTexts().filter(text => text.includes('Beta'))).toHaveLength(1);
    fireEvent.change(input, { target: { value: 'no-match' } });
    expect(optionTexts()).toHaveLength(2);
    expect(screen.getAllByText(/No other matching models/)).toHaveLength(1);
    expect(p.onChange).not.toHaveBeenCalled();
  });

  it('selects by keyboard and returns the catalog entry including its canonical', () => {
    const p = props(); render(<ModelPicker {...p} />);
    const input = open();
    fireEvent.change(input, { target: { value: 'beta' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(p.onChange).toHaveBeenCalledOnce();
    expect(p.onChange).toHaveBeenCalledWith('vendor/beta', catalog[1]);
  });

  it('selects by click', () => {
    const p = props(); render(<ModelPicker {...p} />);
    pick(LABEL, 'vendor/beta');
    expect(p.onChange).toHaveBeenCalledWith('vendor/beta', catalog[1]);
  });

  it('lists every model with an empty query and shows row metadata', () => {
    const many = Array.from({ length: 300 }, (_, index) => ({ id: `m/${index}`, canonical: `c${index}` }));
    const { unmount } = render(<ModelPicker {...props({ catalog: many, value: 'm/0' })} />);
    open();
    // 300 models plus the non-selectable placeholder row.
    expect(screen.getAllByRole('option')[0]?.getAttribute('aria-setsize')).toBe('301');
    unmount();
    render(<ModelPicker {...props()} />);
    open();
    const beta = optionTexts().find(text => text.includes('vendor/beta'));
    expect(beta).toContain('200K tokens');
    expect(beta).toContain('$3 / $15 per M tokens');
  });

  it('keeps a missing saved ID present and current across catalog changes without callbacks', () => {
    const p = props({ value: 'vendor/gone' }); const { rerender } = render(<ModelPicker {...p} />);
    rerender(<ModelPicker {...p} catalog={[]} source="fallback" error="auth" />);
    expect(shown(LABEL)).toBe('vendor/gone');
    open();
    expect(optionTexts()).toEqual(['Choose a model', 'vendor/gone (saved/manual ID)']);
    expect(screen.getAllByRole('option')[1]?.getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getAllByRole('option')[1]!);
    expect(p.onChange).not.toHaveBeenCalled();
    expect(shown(LABEL)).toBe('vendor/gone');
  });

  it('offers a selectable empty option only when allowed', () => {
    const p = props({ value: 'vendor/alpha', allowEmpty: true, emptyLabel: 'CLI default' });
    const { rerender } = render(<ModelPicker {...p} />);
    open();
    expect(optionTexts()[0]).toBe('CLI default');
    fireEvent.click(screen.getAllByRole('option')[0]!);
    expect(p.onChange).toHaveBeenCalledWith('', undefined);
    rerender(<ModelPicker {...p} value="" allowEmpty={false} emptyLabel={undefined} />);
    expect(shown(LABEL)).toBe('Choose a model');
    open();
    fireEvent.click(screen.getAllByRole('option')[0]!);
    expect(p.onChange).toHaveBeenCalledOnce();
  });

  it('describes the combobox with the status line', () => {
    render(<ModelPicker {...props({ source: 'live' })} />);
    const status = screen.getByRole('status');
    expect(screen.getByRole('button', { name: LABEL }).getAttribute('aria-describedby')).toBe(status.id);
    expect(open().getAttribute('aria-describedby')).toBe(status.id);
  });

  it('refreshes without changing selection or publishing catalog metadata', () => {
    const p = props(); render(<ModelPicker {...p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh primary model catalog' }));
    expect(p.onRefresh).toHaveBeenCalledOnce();
    expect(p.onChange).not.toHaveBeenCalled();
    expect(shown(LABEL)).toBe('Alpha');
  });

  it.each(['auth', 'timeout', 'unsupported', 'unavailable'] as const)('retains manual entry during %s errors', error => {
    const p = props({ error, source: 'fallback', catalog: [] }); render(<ModelPicker {...p} />);
    fireEvent.change(screen.getByLabelText('Manual primary model ID'), { target: { value: '  manual/model  ' } });
    expect(p.onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Use primary model ID' }));
    expect(p.onChange).toHaveBeenCalledOnce();
    expect(p.onChange).toHaveBeenCalledWith('manual/model', undefined);
  });

  it('applies a known manual ID with canonical metadata using Enter', () => {
    const p = props(); render(<ModelPicker {...p} />);
    const manual = screen.getByLabelText('Manual primary model ID');
    fireEvent.change(manual, { target: { value: 'vendor/beta' } });
    fireEvent.keyDown(manual, { key: 'Enter' });
    expect(p.onChange).toHaveBeenCalledOnce();
    expect(p.onChange).toHaveBeenCalledWith('vendor/beta', catalog[1]);
  });

  it.each([
    ['live', 'Live model catalog.'], ['cached', 'Cached model catalog.'],
    ['stale', 'Stale cached model catalog. Models remain selectable.'], ['fallback', 'Using saved or shipped models.'],
  ] as const)('shows %s source while keeping choices usable', (source, message) => {
    render(<ModelPicker {...props({ source })} />);
    expect(screen.getByRole('status').textContent).toContain(message);
    expect((screen.getByRole('button', { name: LABEL }) as HTMLButtonElement).disabled).toBe(false);
  });

  it.each([
    ['auth', 'authentication failed'], ['timeout', 'timed out'], ['unsupported', 'unsupported'], ['unavailable', 'unavailable'],
  ] as const)('shows safe %s status', (error, message) => {
    render(<ModelPicker {...props({ error })} />);
    expect(screen.getByRole('status').textContent).toContain(message);
  });

  it('shows loading, blocks repeated refresh, and retains stale selection/manual editing', () => {
    render(<ModelPicker {...props({ loading: true, source: 'stale' })} />);
    expect(screen.getByRole('status').textContent).toContain('Loading models.');
    expect((screen.getByRole('button', { name: 'Refresh primary model catalog' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: LABEL }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByLabelText('Manual primary model ID') as HTMLInputElement).disabled).toBe(false);
  });

  it('allows an explicit empty default only when configured', () => {
    const p = props({ value: '', allowEmpty: true, emptyLabel: 'CLI default' });
    const { rerender } = render(<ModelPicker {...p} />);
    expect(shown(LABEL)).toBe('CLI default');
    fireEvent.click(screen.getByRole('button', { name: 'Use primary model ID' }));
    expect(p.onChange).toHaveBeenCalledOnce();
    expect(p.onChange).toHaveBeenCalledWith('', undefined);
    rerender(<ModelPicker {...p} allowEmpty={false} />);
    expect((screen.getByRole('button', { name: 'Use primary model ID' }) as HTMLButtonElement).disabled).toBe(true);
    expect(shown(LABEL)).toBe('CLI default');
  });

  it('disables all editing when locked and synchronizes externally changed values', () => {
    const p = props({ disabled: true }); const { rerender } = render(<ModelPicker {...p} />);
    expect((screen.getByRole('button', { name: LABEL }) as HTMLButtonElement).disabled).toBe(true);
    for (const button of screen.getAllByRole('button')) expect((button as HTMLButtonElement).disabled).toBe(true);
    rerender(<ModelPicker {...p} value="external" />);
    expect((screen.getByLabelText('Manual primary model ID') as HTMLInputElement).value).toBe('external');
    expect(shown(LABEL)).toBe('external');
    expect(p.onChange).not.toHaveBeenCalled();
  });
});

describe('ModelPicker Copilot catalog', () => {
  const copilotCatalog = [
    { id: 'gpt-5', canonical: 'gpt-5', displayName: 'GPT 5', pricing: { inputPerMillionTokens: 1, outputPerMillionTokens: 5, credits: { inputPerMillionTokens: 100, outputPerMillionTokens: 500 } } },
    { id: 'locked-model', canonical: 'locked-model', displayName: 'Locked', unavailable: { code: 'policy_disabled', message: 'Disabled by your organization' } },
    { id: 'coded-model', canonical: 'coded-model', unavailable: { code: 'not_entitled' } },
  ];
  it('shows unavailable entries greyed in the combobox with their reason and does not select them', () => {
    const p = props({ value: 'gpt-5', catalog: copilotCatalog });
    render(<ModelPicker {...p} />);
    expect(screen.queryByRole('group', { name: 'Unavailable models' })).toBeNull();
    open();
    const locked = screen.getAllByRole('option').find(option => option.textContent?.includes('Locked'));
    const coded = screen.getAllByRole('option').find(option => option.textContent?.includes('not_entitled'));
    expect(locked?.getAttribute('aria-disabled')).toBe('true');
    expect(locked?.textContent).toContain('Disabled by your organization');
    expect(coded?.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(locked as HTMLElement);
    expect(p.onChange).not.toHaveBeenCalled();
  });
  it('shows credits beside USD prices in the option row', () => {
    render(<ModelPicker {...props({ value: 'vendor/alpha', catalog: copilotCatalog })} />);
    open();
    expect(optionTexts().some(text => text.includes('$1 / $5 per M') && text.includes('100 / 500 credits'))).toBe(true);
  });
});
