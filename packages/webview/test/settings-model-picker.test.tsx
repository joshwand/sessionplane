import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ModelPicker, type ModelPickerProps } from '../src/settings/ModelPicker.js';

const catalog = [
  { id: 'vendor/alpha', canonical: 'canonical-alpha', displayName: 'Alpha' },
  { id: 'vendor/beta', canonical: 'canonical-beta', displayName: 'Beta' },
];
function props(overrides: Partial<ModelPickerProps> = {}): ModelPickerProps {
  return { label: 'Primary model', value: 'vendor/alpha', catalog, onChange: vi.fn(), onRefresh: vi.fn(), ...overrides };
}
const selected = () => screen.getByLabelText('Primary model') as HTMLSelectElement;
afterEach(cleanup);

describe('ModelPicker', () => {
  it('searches IDs and names while retaining the selected option', () => {
    const p = props(); render(<ModelPicker {...p} />);
    fireEvent.change(screen.getByLabelText('Search primary model'), { target: { value: 'BETA' } });
    expect(selected().options.length).toBe(3);
    expect(selected().value).toBe(p.value);
    fireEvent.change(screen.getByLabelText('Search primary model'), { target: { value: 'no-match' } });
    expect(selected().options.length).toBe(2);
    expect(selected().value).toBe(p.value);
    expect(p.onChange).not.toHaveBeenCalled();
  });

  it('returns only the explicitly selected catalog entry including its canonical', () => {
    const p = props(); render(<ModelPicker {...p} />);
    fireEvent.change(selected(), { target: { value: 'vendor/beta' } });
    expect(p.onChange).toHaveBeenCalledOnce();
    expect(p.onChange).toHaveBeenCalledWith('vendor/beta', catalog[1]);
  });

  it('preserves missing saved IDs across catalog changes and failures without callbacks', () => {
    const p = props(); const { rerender } = render(<ModelPicker {...p} />);
    rerender(<ModelPicker {...p} catalog={[]} source="fallback" error="auth" />);
    expect(selected().value).toBe(p.value);
    expect(screen.getByRole('option', { name: /saved\/manual ID/ })).toBeTruthy();
    expect(p.onChange).not.toHaveBeenCalled();
  });

  it('refreshes without changing selection or publishing catalog metadata', () => {
    const p = props(); render(<ModelPicker {...p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh primary model catalog' }));
    expect(p.onRefresh).toHaveBeenCalledOnce();
    expect(p.onChange).not.toHaveBeenCalled();
    expect(selected().value).toBe(p.value);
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
    expect(selected().disabled).toBe(false);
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
    expect(selected().disabled).toBe(false);
    expect((screen.getByLabelText('Manual primary model ID') as HTMLInputElement).disabled).toBe(false);
  });

  it('allows an explicit empty default only when configured', () => {
    const p = props({ value: '', allowEmpty: true, emptyLabel: 'CLI default' });
    const { rerender } = render(<ModelPicker {...p} />);
    expect(selected().value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Use primary model ID' }));
    expect(p.onChange).toHaveBeenCalledOnce();
    expect(p.onChange).toHaveBeenCalledWith('', undefined);
    rerender(<ModelPicker {...p} allowEmpty={false} />);
    expect((screen.getByRole('button', { name: 'Use primary model ID' }) as HTMLButtonElement).disabled).toBe(true);
    expect(selected().value).toBe('');
  });

  it('disables all editing when locked and synchronizes externally changed values', () => {
    const p = props({ disabled: true }); const { rerender } = render(<ModelPicker {...p} />);
    expect(selected().disabled).toBe(true);
    for (const button of screen.getAllByRole('button')) expect((button as HTMLButtonElement).disabled).toBe(true);
    rerender(<ModelPicker {...p} value="external" />);
    expect((screen.getByLabelText('Manual primary model ID') as HTMLInputElement).value).toBe('external');
    expect(selected().value).toBe('external');
    expect(p.onChange).not.toHaveBeenCalled();
  });
});
