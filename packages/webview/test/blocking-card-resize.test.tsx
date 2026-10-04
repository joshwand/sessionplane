// Blocking cards (permission, question, plan) share one frame: a drag handle on
// the top edge, a scrolling body, and fixed header and actions. A drag starts
// from the rendered height when the browser reports one; jsdom has no layout,
// so otherwise it starts from the saved height or the minimum.

import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  BLOCKING_CARD_HEIGHT_STORAGE_KEY,
  BLOCKING_CARD_MIN_HEIGHT_PX,
  BLOCKING_CARD_MAX_HEIGHT_FRACTION,
} from '../src/BlockingCardFrame.js';
import { PermissionCard, type PermissionRequestState } from '../src/permissions.js';

const WINDOW_HEIGHT_PX = 1000;
const MAX_HEIGHT_PX = WINDOW_HEIGHT_PX * BLOCKING_CARD_MAX_HEIGHT_FRACTION;

function installStorage(): Map<string, string> {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string): string | null => values.get(key) ?? null,
    setItem: (key: string, value: string): void => void values.set(key, value),
    removeItem: (key: string): void => void values.delete(key),
    clear: (): void => values.clear(),
  };
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
  return values;
}

let stored: Map<string, string>;

beforeEach(() => {
  stored = installStorage();
  Object.defineProperty(window, 'innerHeight', { value: WINDOW_HEIGHT_PX, configurable: true });
  (globalThis as { acquireVsCodeApi?: unknown }).acquireVsCodeApi = () => ({ postMessage: () => undefined });
});
afterEach(cleanup);

const permission: PermissionRequestState = {
  requestId: 'p1',
  toolName: 'Bash',
  input: { command: 'ls' },
} as PermissionRequestState;

const ask: PermissionRequestState = {
  requestId: 'a1',
  toolName: 'AskUserQuestion',
  input: {
    questions: [
      {
        question: 'Which library?',
        header: 'Library',
        options: [{ label: 'luxon' }, { label: 'date-fns' }],
        multiSelect: false,
      },
    ],
  },
} as PermissionRequestState;

const plan: PermissionRequestState = {
  requestId: 'pl1',
  toolName: 'ExitPlanMode',
  input: { plan: '# Plan\n\nDo things' },
} as PermissionRequestState;

function card(container: HTMLElement): HTMLElement {
  return container.querySelector('.permission-card') as HTMLElement;
}

function drag(handle: HTMLElement, fromY: number, toY: number): void {
  fireEvent.pointerDown(handle, { clientY: fromY, pointerId: 1 });
  fireEvent.pointerMove(handle, { clientY: toY, pointerId: 1 });
  fireEvent.pointerUp(handle, { clientY: toY, pointerId: 1 });
}

describe('blocking card default', () => {
  it('has no inline height and a 40vh cap from a named token', () => {
    const { container } = render(<PermissionCard request={permission} />);
    expect(card(container).style.height).toBe('');
    const css = readFileSync('src/style.css', 'utf8');
    expect(css).toMatch(/\.permission-card \{[^}]*max-height: var\(--blocking-card-max-height\)/);
    const tokens = readFileSync('src/tokens.css', 'utf8');
    expect(tokens).toMatch(/--blocking-card-max-height: 40vh/);
  });

  it.each([
    ['permission', permission],
    ['ask', ask],
    ['plan', plan],
  ])('%s card scrolls its body with header and actions outside it', (_name, request) => {
    const { container } = render(<PermissionCard request={request} />);
    const root = card(container);
    const body = root.querySelector('.permission-card-body') as HTMLElement;
    const actions = root.querySelector('.permission-actions') as HTMLElement;
    expect(body).not.toBeNull();
    expect(body.contains(actions)).toBe(false);
    expect(body.contains(root.querySelector('.permission-header'))).toBe(false);
    expect(actions.querySelector('button')).not.toBeNull();
    const css = readFileSync('src/style.css', 'utf8');
    expect(css).toMatch(/\.permission-card-body \{(?=[^}]*overflow-y: auto)(?=[^}]*min-height: 0)(?=[^}]*flex: 1 1 auto)/);
  });

  it('exposes an accessible horizontal separator', () => {
    render(<PermissionCard request={permission} />);
    const handle = screen.getByRole('separator');
    expect(handle.getAttribute('aria-orientation')).toBe('horizontal');
    expect(handle.getAttribute('aria-label')).toBeTruthy();
  });
});

describe('blocking card resize', () => {
  it('dragging up sets a fixed height and persists it on release', () => {
    const { container } = render(<PermissionCard request={permission} />);
    drag(screen.getByRole('separator'), 500, 300);
    const expected = BLOCKING_CARD_MIN_HEIGHT_PX + 200;
    expect(card(container).style.height).toBe(`${expected}px`);
    expect(card(container).style.maxHeight).toBe('none');
    expect(stored.get(BLOCKING_CARD_HEIGHT_STORAGE_KEY)).toBe(String(expected));
  });

  it('clamps to the minimum and the dock maximum', () => {
    const { container } = render(<PermissionCard request={permission} />);
    drag(screen.getByRole('separator'), 100, 900);
    expect(card(container).style.height).toBe(`${BLOCKING_CARD_MIN_HEIGHT_PX}px`);
    drag(screen.getByRole('separator'), 900, 0);
    expect(card(container).style.height).toBe(`${MAX_HEIGHT_PX}px`);
  });

  it('restores a saved height on mount, clamped to the window', () => {
    stored.set(BLOCKING_CARD_HEIGHT_STORAGE_KEY, '300');
    const { container, unmount } = render(<PermissionCard request={permission} />);
    expect(card(container).style.height).toBe('300px');
    unmount();
    stored.set(BLOCKING_CARD_HEIGHT_STORAGE_KEY, '99999');
    const second = render(<PermissionCard request={permission} />);
    expect(card(second.container).style.height).toBe(`${MAX_HEIGHT_PX}px`);
  });

  it('double-click resets to the default and clears storage', () => {
    stored.set(BLOCKING_CARD_HEIGHT_STORAGE_KEY, '300');
    const { container } = render(<PermissionCard request={permission} />);
    fireEvent.doubleClick(screen.getByRole('separator'));
    expect(card(container).style.height).toBe('');
    expect(stored.has(BLOCKING_CARD_HEIGHT_STORAGE_KEY)).toBe(false);
  });

  it('applies the same saved height to an ask card and a permission card', () => {
    stored.set(BLOCKING_CARD_HEIGHT_STORAGE_KEY, '320');
    const a = render(<PermissionCard request={ask} />);
    const p = render(<PermissionCard request={permission} />);
    expect(card(a.container).style.height).toBe('320px');
    expect(card(p.container).style.height).toBe('320px');
  });

  it('a drag in one card updates another mounted card', () => {
    const a = render(<PermissionCard request={ask} />);
    const p = render(<PermissionCard request={permission} />);
    drag(a.container.querySelector('[role=separator]') as HTMLElement, 500, 400);
    expect(card(p.container).style.height).toBe(`${BLOCKING_CARD_MIN_HEIGHT_PX + 100}px`);
  });

  it('starts a drag from the rendered height when there is layout', () => {
    const { container } = render(<PermissionCard request={permission} />);
    const rendered = 300;
    Object.defineProperty(card(container), 'offsetHeight', { value: rendered, configurable: true });
    drag(screen.getByRole('separator'), 500, 450);
    expect(card(container).style.height).toBe(`${rendered + 50}px`);
  });

  it('re-clamps a saved height when the window shrinks', () => {
    stored.set(BLOCKING_CARD_HEIGHT_STORAGE_KEY, '450');
    const { container } = render(<PermissionCard request={permission} />);
    expect(card(container).style.height).toBe('450px');
    Object.defineProperty(window, 'innerHeight', { value: 600, configurable: true });
    fireEvent(window, new Event('resize'));
    expect(card(container).style.height).toBe(`${600 * BLOCKING_CARD_MAX_HEIGHT_FRACTION}px`);
  });

  it('choosing an option or typing an answer does not change the height', () => {
    stored.set(BLOCKING_CARD_HEIGHT_STORAGE_KEY, '320');
    const { container } = render(<PermissionCard request={ask} />);
    fireEvent.click(screen.getByLabelText(/luxon/));
    fireEvent.change(screen.getByPlaceholderText('Type your own answer'), { target: { value: 'x' } });
    expect(card(container).style.height).toBe('320px');
    expect(stored.get(BLOCKING_CARD_HEIGHT_STORAGE_KEY)).toBe('320');
  });
});
