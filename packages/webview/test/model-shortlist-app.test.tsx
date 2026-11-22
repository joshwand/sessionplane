// The model shortlist wired into the real App: `modelShortlist` host messages
// feed the composer's model picker and a star click posts `toggleModelStar`.

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { ModelShortlist, Session } from '@vsagent/protocol';

import { App } from '../src/App.js';
import type { HostMessage, ModelChoice, ViewMessage } from '../src/bridge.js';

const posted: ViewMessage[] = [];

beforeAll(() => {
  (globalThis as Record<string, unknown>)['acquireVsCodeApi'] = () => ({
    postMessage: (message: ViewMessage) => posted.push(message),
  });
  (globalThis as Record<string, unknown>)['ResizeObserver'] ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 800 });
});

afterEach(() => {
  cleanup();
  posted.length = 0;
});

const session: Session = {
  sessionId: 's1',
  project: { rootPath: '/Users/test/alpha', name: 'alpha' },
  title: 'Shortlist test',
  status: 'idle',
  liveness: 'warm',
  lastActivityAt: '2026-08-13T00:00:00.000Z',
  transcriptPath: '/tmp/s1.jsonl',
  model: 'm1',
};
const models: ModelChoice[] = [
  { value: 'm1', displayName: 'Model 1' },
  { value: 'm2', displayName: 'Model 2' },
];

function dispatch(message: HostMessage): void {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data: message }));
  });
}
const shortlist = (starred: string[]): ModelShortlist => ({ starred, recents: [] });
const stars = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('.model-combobox-star'));

describe('App: model shortlist', () => {
  function openPicker(): void {
    render(<App />);
    dispatch({ type: 'snapshot', session, items: [] });
    dispatch({ type: 'models', models });
  }

  it('offers no stars until a modelShortlist message arrives', () => {
    openPicker();
    fireEvent.click(screen.getByRole('button', { name: 'Model' }));
    expect(stars()).toHaveLength(0);
  });

  it('applies modelShortlist and posts toggleModelStar with an optimistic update', () => {
    openPicker();
    dispatch({ type: 'modelShortlist', shortlist: shortlist(['m2']) });
    fireEvent.click(screen.getByRole('button', { name: 'Model' }));
    expect(document.querySelectorAll('.model-combobox-star.starred')).toHaveLength(1);
    const first = stars()[0]!;
    fireEvent.click(first);
    expect(posted).toContainEqual({ type: 'toggleModelStar', modelId: 'm1', starred: true });
    expect(document.querySelectorAll('.model-combobox-star.starred')).toHaveLength(2);
    dispatch({ type: 'modelShortlist', shortlist: shortlist(['m2']) });
    expect(document.querySelectorAll('.model-combobox-star.starred')).toHaveLength(1);
  });
});

describe('App: shortlist and profile changes', () => {
  it('clears the shortlist when the current profile changes', () => {
    render(<App />);
    dispatch({ type: 'snapshot', session, items: [] });
    dispatch({ type: 'models', models });
    const profiles = [{ id: null, label: 'CLI auth' }, { id: 'work', label: 'Work' }];
    dispatch({ type: 'profiles', profiles, currentProfileId: null });
    dispatch({ type: 'modelShortlist', shortlist: shortlist(['m2']) });
    dispatch({ type: 'profiles', profiles, currentProfileId: null });
    fireEvent.click(screen.getByRole('button', { name: 'Model' }));
    expect(stars().length).toBeGreaterThan(0);
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search models' }), { key: 'Escape' });
    dispatch({ type: 'profiles', profiles, currentProfileId: 'work' });
    fireEvent.click(screen.getByRole('button', { name: 'Model' }));
    expect(stars()).toHaveLength(0);
  });
});
