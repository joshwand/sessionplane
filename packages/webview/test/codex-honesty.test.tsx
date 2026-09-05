import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { Session } from '@vsagent/protocol';
import { Composer } from '../src/Composer.js';
import { ChatItemView } from '../src/blocks.js';
import { DiffCard } from '../src/ResultCards.js';
import { SessionProvider } from '../src/provider.js';
import { SettingsPanel } from '../src/SettingsPanel.js';
import { readCostUsd } from '../src/ComposerToolbar.js';
import { App } from '../src/App.js';
beforeAll(() => {
  (globalThis as Record<string, unknown>)['acquireVsCodeApi'] = () => ({ postMessage: () => {} });
  (globalThis as Record<string, unknown>)['ResizeObserver'] ??= class { observe() {} unobserve() {} disconnect() {} };
});
afterEach(cleanup);
const session: Session = { sessionId: 'c', provider: 'codex', project: { rootPath: '/tmp', name: 'tmp' }, title: 'Codex', status: 'idle', liveness: 'attached', lastActivityAt: '2026-09-04T00:00:00Z', costUsd: 2 };
it('offers image-only attachments and refuses slash commands without losing the draft', () => {
  const onSend = vi.fn();
  const view = render(<Composer codex running={false} busy={false} disabled={false} placeholder="Message" commands={[{ name: 'plan', source: 'builtin' }]} suggestions={undefined} attachments={[]} sentTokens={undefined} onQueryFiles={() => {}} onAttachFiles={() => {}} onCaptureSelection={() => {}} canCaptureSelection onRemoveAttachment={() => {}} onSend={onSend} onInterrupt={() => {}} />);
  expect(view.container.querySelector('.command-trigger')).toBeNull();
  expect(view.container.querySelector('.attach-selection')).toBeNull();
  expect(view.container.querySelector('input')?.accept).not.toMatch(/pdf|text/);
  const input = view.getByRole('textbox');
  fireEvent.change(input, { target: { value: '/plan', selectionStart: 5 } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onSend).not.toHaveBeenCalled();
  expect((input as HTMLTextAreaElement).value).toBe('/plan');
  expect(view.getByRole('alert').textContent).toContain('unavailable');
  fireEvent.change(input, { target: { value: 'Hello Codex' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onSend).toHaveBeenCalledWith('Hello Codex');
});
it('hides fork and backup diff while preserving file navigation', () => {
  const view = render(<SessionProvider value="codex"><ChatItemView item={{ kind: 'user', id: '12345678-1234-1234-1234-123456789abc', text: 'Hello' }} /><DiffCard filePath="test.ts" hunks={[]} toolUseId="tool" /></SessionProvider>);
  expect(view.container.querySelector('.fork-from')).toBeNull();
  expect(view.container.querySelector('.open-diff')).toBeNull();
  expect(view.getByText('test.ts')).toBeDefined();
});
it('states settings inapplicability and suppresses stale dollar accounting', () => {
  expect(readCostUsd(session)).toBeUndefined();
  expect(readCostUsd({ ...session, provider: 'claude' })).toBe(2);
  const view = render(<SettingsPanel applicable={false} cwd={undefined} entries={[]} overrides={{}} loading={false} />);
  expect(view.getByText(/applies to Claude sessions only/)).toBeDefined();
});
it('rejects a stale selection response in the real Codex app', () => {
  const view = render(<App />);
  act(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'snapshot', session, items: [] } })));
  act(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'selectionAttachment', attachment: { kind: 'text', text: 'selection', name: 'file.ts' }, wholeFile: false } })));
  expect(view.container.textContent).toContain('Codex supports image attachments only');
  expect(view.container.querySelector('.attachment-chip')).toBeNull();
});
