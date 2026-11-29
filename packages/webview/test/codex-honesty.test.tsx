import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { Session } from '@sessionplane/protocol';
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
it('offers image-only attachments, completes /compact, and refuses unsupported commands', () => {
  const onSend = vi.fn();
  const onCommand = vi.fn();
  const ref = createRef<import('../src/Composer.js').ComposerHandle>();
  const view = render(<Composer ref={ref} codex running={false} busy={false} disabled={false} placeholder="Message" commands={[{ name: 'compact', description: 'Summarize earlier context', source: 'builtin' }]} suggestions={undefined} attachments={[]} sentTokens={undefined} onQueryFiles={() => {}} onAttachFiles={() => {}} onCaptureSelection={() => {}} canCaptureSelection onRemoveAttachment={() => {}} onSend={onSend} onCommand={onCommand} canRunCommands onInterrupt={() => {}} />);
  expect(view.container.querySelector('.command-trigger')).not.toBeNull();
  expect(view.container.querySelector('.attach-selection')).toBeNull();
  expect(view.container.querySelector('input')?.accept).not.toMatch(/pdf|text/);
  const input = view.getByRole('textbox');
  fireEvent.change(input, { target: { value: '/c', selectionStart: 2 } });
  expect(view.getByRole('option').textContent).toContain('/compact');
  fireEvent.change(input, { target: { value: '  /compact  ', selectionStart: 11 } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onCommand).toHaveBeenCalledWith('compact', '  /compact  ');
  expect(onSend).not.toHaveBeenCalled();
  expect((input as HTMLTextAreaElement).value).toBe('');
  act(() => ref.current?.commandFinished());
  fireEvent.change(input, { target: { value: '/plan', selectionStart: 5 } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onCommand).toHaveBeenCalledTimes(1);
  expect((input as HTMLTextAreaElement).value).toBe('/plan');
  expect(view.getByRole('alert').textContent).toContain('unavailable');
  fireEvent.change(input, { target: { value: '/compact later' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  fireEvent.change(input, { target: { value: '/123' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  fireEvent.change(input, { target: { value: '/compact!' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onSend).not.toHaveBeenCalled();
  expect(onCommand).toHaveBeenCalledTimes(1);
  fireEvent.change(input, { target: { value: 'Hello Codex' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onSend).toHaveBeenCalledWith('Hello Codex');
});
it('does not dispatch /compact while the attached Codex session is busy', () => {
  const onCommand = vi.fn();
  const view = render(<Composer codex running busy disabled={false} placeholder="Message" commands={[{ name: 'compact', source: 'builtin' }]} suggestions={undefined} attachments={[]} sentTokens={undefined} onQueryFiles={() => {}} onAttachFiles={() => {}} onCaptureSelection={() => {}} canCaptureSelection onRemoveAttachment={() => {}} onSend={() => {}} onCommand={onCommand} canRunCommands={false} onInterrupt={() => {}} />);
  const input = view.getByRole('textbox');
  fireEvent.change(input, { target: { value: ' /compact ' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onCommand).not.toHaveBeenCalled();
  expect((input as HTMLTextAreaElement).value).toBe(' /compact ');
  expect(view.getByRole('alert').textContent).toContain('attached session is idle');
});
it('submits one native compact request when Enter is pressed twice before acknowledgement', () => {
  const onCommand = vi.fn();
  const view = render(<Composer codex running={false} busy={false} disabled={false} placeholder="Message" commands={[{ name: 'compact', source: 'builtin' }]} suggestions={undefined} attachments={[]} sentTokens={undefined} onQueryFiles={() => {}} onAttachFiles={() => {}} onCaptureSelection={() => {}} canCaptureSelection onRemoveAttachment={() => {}} onSend={() => {}} onCommand={onCommand} canRunCommands onInterrupt={() => {}} />);
  const input = view.getByRole('textbox');
  fireEvent.change(input, { target: { value: '/compact' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onCommand).toHaveBeenCalledTimes(1);
});
it('autocompletes and submits a named Codex rename without sending a prompt', () => {
  const onSend = vi.fn();
  const onCommand = vi.fn();
  const view = render(<Composer codex running={false} busy={false} disabled={false} placeholder="Message" commands={[{ name: 'compact', source: 'builtin' }, { name: 'rename', description: 'Rename the conversation', source: 'builtin' }]} suggestions={undefined} attachments={[]} sentTokens={undefined} onQueryFiles={() => {}} onAttachFiles={() => {}} onCaptureSelection={() => {}} canCaptureSelection onRemoveAttachment={() => {}} onSend={onSend} onCommand={onCommand} canRunCommands onInterrupt={() => {}} />);
  const input = view.getByRole('textbox');
  fireEvent.change(input, { target: { value: '/ren', selectionStart: 4 } });
  expect(view.getByRole('option').textContent).toContain('/rename');
  fireEvent.change(input, { target: { value: '  /rename  A better title  ' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onCommand).toHaveBeenCalledWith('rename', '  /rename  A better title  ');
  expect(onSend).not.toHaveBeenCalled();
  expect((input as HTMLTextAreaElement).value).toBe('');
});
it('submits a bare Codex rename so the model can generate a title', () => {
  const onCommand = vi.fn();
  const view = render(<Composer codex running={false} busy={false} disabled={false} placeholder="Message" commands={[{ name: 'rename', source: 'builtin' }]} suggestions={undefined} attachments={[]} sentTokens={undefined} onQueryFiles={() => {}} onAttachFiles={() => {}} onCaptureSelection={() => {}} canCaptureSelection onRemoveAttachment={() => {}} onSend={() => {}} onCommand={onCommand} canRunCommands onInterrupt={() => {}} />);
  const input = view.getByRole('textbox');
  fireEvent.change(input, { target: { value: ' /rename   ' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onCommand).toHaveBeenCalledWith('rename', ' /rename   ');
  expect((input as HTMLTextAreaElement).value).toBe('');
});
it('keeps supported Codex slash prefixes quiet but blocks their submission', () => {
  const onCommand = vi.fn();
  const view = render(<Composer codex running={false} busy={false} disabled={false} placeholder="Message" commands={[{ name: 'compact', source: 'builtin' }, { name: 'rename', source: 'builtin' }]} suggestions={undefined} attachments={[]} sentTokens={undefined} onQueryFiles={() => {}} onAttachFiles={() => {}} onCaptureSelection={() => {}} canCaptureSelection onRemoveAttachment={() => {}} onSend={() => {}} onCommand={onCommand} canRunCommands onInterrupt={() => {}} />);
  const input = view.getByRole('textbox');
  for (const value of ['/', '/r', '/re', '/comp']) {
    fireEvent.change(input, { target: { value } });
    expect((view.getByTitle('Send (Enter)') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(view.queryByRole('alert')).toBeNull();
  }
  expect(onCommand).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: '/ ' } });
  expect(view.getByRole('alert').textContent).toContain('unavailable');
  fireEvent.change(input, { target: { value: '/re ' } });
  expect(view.getByRole('alert').textContent).toContain('unavailable');
  fireEvent.change(input, { target: { value: '/rex' } });
  expect(view.getByRole('alert').textContent).toContain('unavailable');
});
it('does not interrupt and send an incomplete Codex slash command', () => {
  const onInterruptAndSend = vi.fn();
  const view = render(<Composer codex running busy disabled={false} placeholder="Message" commands={[{ name: 'rename', source: 'builtin' }]} suggestions={undefined} attachments={[]} sentTokens={undefined} onQueryFiles={() => {}} onAttachFiles={() => {}} onCaptureSelection={() => {}} canCaptureSelection onRemoveAttachment={() => {}} onSend={() => {}} onCommand={() => {}} canRunCommands onInterrupt={() => {}} onInterruptAndSend={onInterruptAndSend} />);
  fireEvent.change(view.getByRole('textbox'), { target: { value: '/re' } });
  expect(view.queryByRole('alert')).toBeNull();
  expect((view.getByTitle('Interrupt turn and send draft') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(view.getByTitle('Interrupt turn and send draft'));
  expect(onInterruptAndSend).not.toHaveBeenCalled();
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
  expect(view.getByText('Settings inspection is unavailable for this session.')).toBeDefined();
});
it('rejects a stale selection response in the real Codex app', () => {
  const view = render(<App />);
  act(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'snapshot', session, items: [] } })));
  act(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'selectionAttachment', attachment: { kind: 'text', text: 'selection', name: 'file.ts' }, wholeFile: false } })));
  expect(view.container.textContent).toContain('Codex supports image attachments only');
  expect(view.container.querySelector('.attachment-chip')).toBeNull();
});
