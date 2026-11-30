import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, expect, it } from 'vitest';
import type { Session } from '@sessionplane/protocol';
import { App } from '../src/App.js';
import type { HostMessage, ViewMessage } from '../src/bridge.js';
const posted: ViewMessage[] = [];
beforeAll(() => {
  (globalThis as Record<string, unknown>)['acquireVsCodeApi'] = () => ({ postMessage: (message: ViewMessage) => posted.push(message) });
  (globalThis as Record<string, unknown>)['ResizeObserver'] ??= class { observe() {} unobserve() {} disconnect() {} };
});
afterEach(() => { cleanup(); posted.length = 0; });
const session: Session = { sessionId: 'codex', provider: 'codex', project: { rootPath: '/tmp', name: 'tmp' }, title: 'Codex', status: 'idle', liveness: 'attached', lastActivityAt: '2026-09-05T00:00:00Z', permissionMode: 'default' };
function dispatch(message: HostMessage): void { act(() => window.dispatchEvent(new MessageEvent('message', { data: message }))); }
function setup() {
  const view = render(<App />);
  dispatch({ type: 'snapshot', session, items: [] });
  return { ...view, picker: view.container.querySelector('#permission-mode') as HTMLSelectElement };
}
it('sends Auto unchanged and restores the confirmed mode on rejection without waiting for a session update', () => {
  const { picker, container } = setup();
  fireEvent.change(picker, { target: { value: 'auto' } });
  expect(posted.at(-1)).toEqual({ type: 'setPermissionMode', mode: 'auto' });
  expect(picker.value).toBe('auto');
  dispatch({ type: 'permissionModeFailed', mode: 'auto', message: 'Could not set permission mode: unsupported reviewer' });
  expect(picker.value).toBe('default');
  expect(container.textContent).toContain('unsupported reviewer');
  dispatch({ type: 'session', session });
  expect(picker.value).toBe('default');
});
it('uses the most recently confirmed mode and preserves a newer pending choice on an older refusal', () => {
  const { picker } = setup();
  dispatch({ type: 'permissionMode', mode: 'plan' });
  fireEvent.change(picker, { target: { value: 'auto' } });
  dispatch({ type: 'permissionModeFailed', mode: 'auto', message: 'Refused Auto' });
  expect(picker.value).toBe('plan');
  fireEvent.change(picker, { target: { value: 'auto' } });
  fireEvent.change(picker, { target: { value: 'acceptEdits' } });
  dispatch({ type: 'permissionModeFailed', mode: 'auto', message: 'Older refusal' });
  expect(picker.value).toBe('acceptEdits');
});
