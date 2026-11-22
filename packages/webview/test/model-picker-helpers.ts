import { fireEvent, screen } from '@testing-library/react';
import { beforeAll } from 'vitest';

/** jsdom reports zero sizes; the combobox virtualizer needs a viewport to window rows. */
export function stubElementSizes(): void {
  beforeAll(() => {
    (globalThis as Record<string, unknown>)['ResizeObserver'] ??= class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 280 });
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 400 });
  });
}

/** The text a closed combobox currently shows. */
export function shown(label: string): string {
  return screen.getByRole('button', { name: label }).textContent ?? '';
}

function optionId(option: HTMLElement): string {
  return option.querySelector('.model-combobox-id')?.textContent ?? option.querySelector('.model-combobox-name')?.textContent ?? '';
}

/** Opens the combobox, returns its option IDs, then closes it. */
export function optionIds(label: string): string[] {
  fireEvent.click(screen.getByRole('button', { name: label }));
  const ids = screen.queryAllByRole('option').map(optionId);
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search models' }), { key: 'Escape' });
  return ids;
}

/** Opens the combobox, filters by the ID, and clicks the row for exactly that ID. */
export function pick(label: string, id: string): void {
  fireEvent.click(screen.getByRole('button', { name: label }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Search models' }), { target: { value: id } });
  const option = screen.getAllByRole('option').find(candidate => optionId(candidate) === id);
  if (option === undefined) throw new Error(`No option for ${id}`);
  fireEvent.click(option);
}
