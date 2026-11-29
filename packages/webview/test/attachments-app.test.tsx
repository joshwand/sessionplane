// Attachments and mentions as the user drives them in the real App: the
// mention picker against the host's answers, chips added by paste and by the
// editor, and what an attached message does on its way through the queue.

import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
  MAX_ATTACHMENTS_PER_TURN,
  MAX_ATTACHMENT_BYTES,
  MAX_IMAGE_DIMENSION,
  type Attachment,
  type Session,
  type SessionStatus,
  type TextAttachment,
} from '@sessionplane/protocol';

import { App } from '../src/App.js';
import type { FileSuggestion, HostMessage, ViewMessage } from '../src/bridge.js';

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
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => 600,
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get: () => 800,
  });
});

afterEach(() => {
  cleanup();
  posted.length = 0;
});

const baseSession: Session = {
  sessionId: 's1',
  project: { rootPath: '/Users/test/alpha', name: 'alpha' },
  title: 'Attachment test',
  status: 'idle',
  liveness: 'attached',
  lastActivityAt: '2026-08-01T00:00:00.000Z',
  transcriptPath: '/tmp/s1.jsonl',
};

/** A one-pixel PNG's leading bytes; enough for a File the reader can read. */
const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function dispatch(message: HostMessage): void {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data: message }));
  });
}

function start(status: SessionStatus = 'idle'): HTMLElement {
  const { container } = render(<App />);
  dispatch({ type: 'snapshot', session: { ...baseSession, status }, items: [] });
  return container;
}

function startCodex(status: SessionStatus = 'idle'): HTMLElement {
  const { container } = render(<App />);
  dispatch({ type: 'snapshot', session: { ...baseSession, provider: 'codex', status }, items: [] });
  return container;
}

function setStatus(status: SessionStatus): void {
  dispatch({ type: 'session', session: { ...baseSession, status } });
}

function textarea(container: HTMLElement): HTMLTextAreaElement {
  const el = container.querySelector('textarea');
  expect(el).not.toBeNull();
  return el as HTMLTextAreaElement;
}

function type(container: HTMLElement, value: string): void {
  fireEvent.change(textarea(container), { target: { value } });
}

function submit(container: HTMLElement): void {
  fireEvent.keyDown(textarea(container), { key: 'Enter' });
}

function suggestion(relative: string): FileSuggestion {
  const segments = relative.split('/');
  return { path: `/Users/test/alpha/${relative}`, relative, name: segments[segments.length - 1] ?? relative };
}

function answerFiles(query: string, files: FileSuggestion[], extra: Partial<HostMessage> = {}): void {
  dispatch({
    type: 'fileSuggestions',
    query,
    files,
    truncated: false,
    limit: 50,
    ...extra,
  } as HostMessage);
}

function options(container: HTMLElement): string[] {
  return [...container.querySelectorAll('.suggest-option')].map((o) => o.textContent ?? '');
}

function chips(container: HTMLElement): string[] {
  return [...container.querySelectorAll('.attachment-chip')].map((c) => c.textContent ?? '');
}

function sends(): { text: string; attachments?: Attachment[] }[] {
  return posted.filter((m) => m.type === 'send') as { text: string; attachments?: Attachment[] }[];
}

function commands(): ViewMessage[] {
  return posted.filter((m) => m.type === 'sessionCommand');
}

/** How many turns of the event loop a pasted file's read is given to land. */
const READ_SETTLE_ATTEMPTS = 50;

/** Spins the event loop until `done` holds, or the attempts run out. */
async function settle(done: () => boolean): Promise<void> {
  for (let i = 0; i < READ_SETTLE_ATTEMPTS; i += 1) {
    if (done()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

/**
 * Pastes files into the composer and waits for the reads to land. Each file is
 * read asynchronously, so the settled state is the one to assert against;
 * `expected` is the number of chips that should appear, which is fewer than
 * the files pasted when one of them is refused.
 *
 * Reaching `expected` chips does not mean the batch is finished: the files are
 * read one at a time, so a file refused after the last accepted one is still
 * in flight here. Wait on the refusal itself with `settle` when that is what
 * the assertion is about.
 */
async function paste(
  container: HTMLElement,
  files: File[],
  expected = files.length,
): Promise<void> {
  await act(async () => {
    fireEvent.paste(textarea(container), { clipboardData: { files } });
  });
  await settle(() => container.querySelectorAll('.attachment-chip').length >= expected);
}

/** The refusal currently on screen, empty when there is none. */
function banner(container: HTMLElement): string {
  return container.querySelector('.error-banner')?.textContent ?? '';
}

/**
 * Makes the image probe answer with fixed dimensions. jsdom decodes nothing
 * and fires neither load nor error, so the measured path has no other way to
 * be exercised. Returns the undo.
 */
function stubImageDecode(size: { width: number; height: number }): () => void {
  const globals = globalThis as Record<string, unknown>;
  const original = globals['Image'];
  globals['Image'] = class {
    naturalWidth = size.width;
    naturalHeight = size.height;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      setTimeout(() => this.onload?.(), 0);
    }
  };
  return () => {
    globals['Image'] = original;
  };
}

function selectionMessage(wholeFile: boolean): HostMessage {
  const attachment: TextAttachment = {
    kind: 'text',
    text: 'const answer = 42;\n',
    name: 'src/app.ts:10-12',
  };
  return { type: 'selectionAttachment', attachment, wholeFile };
}

describe('the mention picker', () => {
  it('asks the host with the raw token and lists what comes back', () => {
    const container = start();
    type(container, 'look at @app');
    expect(posted.filter((m) => m.type === 'queryFiles')).toEqual([
      { type: 'queryFiles', query: 'app' },
    ]);
    answerFiles('app', [suggestion('src/app.ts'), suggestion('test/app.test.ts')]);
    // Each row names the file and then the path it sits at.
    expect(options(container)).toEqual(['app.tssrc/app.ts', 'app.test.tstest/app.test.ts']);
  });

  it('ignores an answer for a query the user has already typed past', () => {
    const container = start();
    type(container, 'see @ap');
    type(container, 'see @app');
    answerFiles('ap', [suggestion('src/apple.ts')]);
    expect(options(container)).toEqual([]);
  });

  it('says the list is a window when the host dropped matches', () => {
    const container = start();
    type(container, 'see @a');
    answerFiles(
      'a',
      Array.from({ length: 50 }, (_, i) => suggestion(`src/a${String(i)}.ts`)),
      { truncated: true },
    );
    const footer = container.querySelector('.suggest-footer')?.textContent ?? '';
    expect(footer).toContain('Showing 8 of the first 50 matches');
    expect(footer).toContain('others were dropped');
  });

  it('says how many matches exist when it only shows the first rows', () => {
    const container = start();
    type(container, 'see @a');
    answerFiles(
      'a',
      Array.from({ length: 12 }, (_, i) => suggestion(`src/a${String(i)}.ts`)),
    );
    expect(container.querySelector('.suggest-footer')?.textContent).toBe(
      'Showing 8 of 12 matches.',
    );
  });

  it('says a query matched nothing rather than showing no popover at all', () => {
    const container = start();
    type(container, 'see @zzz');
    answerFiles('zzz', []);
    expect(options(container)).toEqual([]);
    expect(container.querySelector('.suggest-footer')?.textContent).toBe('No files match.');
  });

  it('leaves the empty-set wording to the host when the host explained it', () => {
    const container = start();
    type(container, 'see @a');
    answerFiles('a', [], { notice: 'No folder is open in this window.' });
    expect(container.querySelector('.suggest-footer')).toBeNull();
  });

  it('shows the host notice when there is nothing to match against', () => {
    const container = start();
    type(container, 'see @a');
    answerFiles('a', [], { notice: 'No folder is open in this window.' });
    expect(container.querySelector('.suggest-notice')?.textContent).toBe(
      'No folder is open in this window.',
    );
    expect(options(container)).toEqual([]);
  });

  it('inserts the relative path as the mention text, quoting a path with spaces', () => {
    const container = start();
    type(container, 'read @app');
    answerFiles('app', [suggestion('src/app.ts')]);
    fireEvent.keyDown(textarea(container), { key: 'Tab' });
    expect(textarea(container).value).toBe('read @src/app.ts ');

    type(container, 'read @my');
    answerFiles('my', [suggestion('docs/my notes.md')]);
    fireEvent.keyDown(textarea(container), { key: 'Tab' });
    expect(textarea(container).value).toBe('read @"docs/my notes.md" ');
  });

  it('sends the mention as plain text, with no attachment', () => {
    const container = start();
    type(container, 'read @app');
    answerFiles('app', [suggestion('src/app.ts')]);
    fireEvent.keyDown(textarea(container), { key: 'Tab' });
    submit(container);
    expect(sends()).toEqual([{ type: 'send', text: 'read @src/app.ts', clientMessageId: expect.any(String) }]);
  });
});

describe('attachment chips', () => {
  it('takes a pasted image, prices it as an estimate, and sends it', async () => {
    const container = start();
    await paste(container, [new File([PNG_BYTES], 'shot.png', { type: 'image/png' })]);
    expect(chips(container).length).toBe(1);
    expect(chips(container)[0]).toContain('shot.png');
    // jsdom decodes no images, so the dimensions are unknown and the estimate
    // says so rather than inventing pixels.
    expect(container.querySelector('.attachment-estimate')?.textContent).toBe(
      '+0 attached (estimated, at least)',
    );

    type(container, 'what is this');
    submit(container);
    const sent = sends();
    expect(sent.length).toBe(1);
    expect(sent[0]?.text).toBe('what is this');
    expect(sent[0]?.attachments?.length).toBe(1);
    expect(sent[0]?.attachments?.[0]?.kind).toBe('image');
    expect(chips(container).length).toBe(0);
  });

  it('refuses a file the protocol has no block for, and says so', async () => {
    const container = start();
    await paste(container, [new File([PNG_BYTES], 'archive.zip', { type: 'application/zip' })], 0);
    expect(chips(container).length).toBe(0);
    expect(container.querySelector('.error-banner')?.textContent).toContain('archive.zip');
  });

  it('removes one chip and leaves the rest', async () => {
    const container = start();
    await paste(container, [
      new File(['alpha'], 'a.txt', { type: 'text/plain' }),
      new File(['beta'], 'b.txt', { type: 'text/plain' }),
    ]);
    expect(chips(container).length).toBe(2);
    const remove = container.querySelectorAll('.attachment-remove');
    act(() => {
      fireEvent.click(remove[0] as Element);
    });
    expect(chips(container).length).toBe(1);
    expect(chips(container)[0]).toContain('b.txt');
  });

  it('expands a pasted image to a preview and collapses it again', async () => {
    const container = start();
    await paste(container, [new File([PNG_BYTES], 'shot.png', { type: 'image/png' })]);
    const expand = container.querySelector('.attachment-expand');
    expect(expand).not.toBeNull();
    expect(container.querySelector('.attachment-preview')).toBeNull();
    act(() => {
      fireEvent.click(expand as Element);
    });
    expect(container.querySelector('.attachment-preview')).not.toBeNull();
    act(() => {
      fireEvent.click(container.querySelector('.attachment-expand') as Element);
    });
    expect(container.querySelector('.attachment-preview')).toBeNull();
  });

  it('sends an attachment with no prose at all', async () => {
    const container = start();
    await paste(container, [new File(['alpha'], 'a.txt', { type: 'text/plain' })]);
    submit(container);
    expect(sends().length).toBe(1);
    expect(sends()[0]?.text).toBe('');
  });
});

describe('the editor selection', () => {
  it('asks the host for the selection', () => {
    const container = start();
    fireEvent.click(container.querySelector('.composer-button.attach-selection') as Element);
    expect(posted.filter((m) => m.type === 'captureSelection').length).toBe(1);
  });

  it('disables the capture control while the host reports no open editor', () => {
    const container = start();
    const button = (): HTMLButtonElement =>
      container.querySelector('.composer-button.attach-selection') as HTMLButtonElement;
    // Live until told otherwise: the host answers `ready` with the truth, and
    // a control that starts disabled would flicker on every panel open.
    expect(button().disabled).toBe(false);

    dispatch({ type: 'editorState', hasEditor: false });
    expect(button().disabled).toBe(true);
    expect(button().getAttribute('title')).toBe(
      'No file is open in an editor to attach a selection from.',
    );
    fireEvent.click(button());
    expect(posted.filter((m) => m.type === 'captureSelection').length).toBe(0);

    dispatch({ type: 'editorState', hasEditor: true });
    expect(button().disabled).toBe(false);
  });

  it('adopts a selection the host pushed without being asked', () => {
    const container = start();
    dispatch(selectionMessage(false));
    expect(chips(container).length).toBe(1);
    expect(chips(container)[0]).toContain('src/app.ts:10-12');
    expect(chips(container)[0]).toContain('selection');
    expect(chips(container)[0]).not.toContain('whole file');
  });

  it('says when the capture was the whole file rather than a selection', () => {
    const container = start();
    dispatch(selectionMessage(true));
    expect(chips(container)[0]).toContain('whole file');
  });

  it('shows a capture failure as the host worded it', () => {
    const container = start();
    dispatch({ type: 'selectionAttachmentError', message: 'No editor is open to capture from.' });
    expect(container.querySelector('.error-banner')?.textContent).toContain(
      'No editor is open to capture from.',
    );
    expect(chips(container).length).toBe(0);
  });

  it('prices a selection on its text length', () => {
    const container = start();
    dispatch(selectionMessage(false));
    expect(container.querySelector('.attachment-estimate')?.textContent).toBe(
      '+5 attached (estimated)',
    );
  });
});

describe('attachments through the queue', () => {
  it('carries the attachments with a queued message, clearing the composer', () => {
    const container = start('running');
    dispatch(selectionMessage(false));
    type(container, 'later');
    submit(container);
    expect(sends()).toEqual([]);
    expect(chips(container).length).toBe(0);
    const row = container.querySelector('.message-queue-item')?.textContent ?? '';
    expect(row).toContain('later');
    expect(row).toContain('1 attachment: src/app.ts:10-12');
  });

  it('sends the queued attachments when the turn yields', () => {
    const container = start('running');
    dispatch(selectionMessage(false));
    type(container, 'later');
    submit(container);
    setStatus('idle');
    const sent = sends();
    expect(sent.length).toBe(1);
    expect(sent[0]?.text).toBe('later');
    expect(sent[0]?.attachments?.length).toBe(1);
    expect(sent[0]?.attachments?.[0]?.kind).toBe('text');
  });

  it('keeps a second message from taking the first message attachments', () => {
    const container = start('running');
    dispatch(selectionMessage(false));
    type(container, 'first');
    submit(container);
    type(container, 'second');
    submit(container);
    const rows = [...container.querySelectorAll('.message-queue-item')].map(
      (r) => r.textContent ?? '',
    );
    expect(rows.length).toBe(2);
    expect(rows[0]).toContain('1 attachment');
    expect(rows[1]).not.toContain('attachment');
  });

  it('restores the message and its attachments to the composer when the daemon rejects one', () => {
    const container = start('idle');
    dispatch(selectionMessage(false));
    type(container, 'have a look');
    submit(container);
    expect(sends().length).toBe(1);
    dispatch({
      type: 'sendFailed',
      message: 'That message was not sent. attachment 1: declared image/png but the payload is image/jpeg',
    });
    expect(container.querySelector('.error-banner')?.textContent).toContain('attachment 1');
    // The composer dispatched this one straight out, so it goes back where it
    // was typed: editable, with its chip, and not duplicated into the queue.
    expect(textarea(container).value).toBe('have a look');
    expect(chips(container).length).toBe(1);
    expect(container.querySelector('.message-queue')).toBeNull();
  });

  it('resends the restored message, attachments and all', () => {
    const container = start('idle');
    dispatch(selectionMessage(false));
    type(container, 'have a look');
    submit(container);
    dispatch({ type: 'sendFailed', message: 'That message was not sent.' });
    submit(container);
    const sent = sends();
    expect(sent.length).toBe(2);
    expect(sent[1]?.text).toBe('have a look');
    expect(sent[1]?.attachments?.length).toBe(1);
  });

  it('leaves a refused message in the queue when the composer has picked up a new attachment', () => {
    const container = start('idle');
    type(container, 'first thing');
    submit(container);
    // A chip arrived after the send — from the editor, unprompted. Restoring
    // over it would attach it to the wrong turn.
    dispatch(selectionMessage(false));
    dispatch({ type: 'sendFailed', message: 'That message was not sent.' });
    expect(textarea(container).value).toBe('');
    expect(chips(container).length).toBe(1);
    expect(container.querySelector('.message-queue-item')?.textContent).toContain('first thing');
  });

  it('leaves a refused message in the queue when the user has typed something new', () => {
    const container = start('idle');
    type(container, 'first thing');
    submit(container);
    type(container, 'second thing');
    dispatch({ type: 'sendFailed', message: 'That message was not sent.' });
    // Overwriting the new draft would trade one lost prompt for another, so
    // the refused message stays in the queue where it is still visible.
    expect(textarea(container).value).toBe('second thing');
    expect(container.querySelector('.message-queue-item')?.textContent).toContain('first thing');
  });
});

describe('the daemon token figure', () => {
  it('shows what the last turn carried, marked as the daemon estimate', () => {
    const container = start();
    dispatch({ type: 'attachedTokens', tokens: 2100, partial: false });
    expect(container.querySelector('.attachment-sent')?.textContent).toBe(
      'Last turn: +2k attached (daemon estimate)',
    );
  });

  it('marks a partial figure as a floor', () => {
    const container = start();
    dispatch({ type: 'attachedTokens', tokens: 2100, partial: true });
    expect(container.querySelector('.attachment-sent')?.textContent).toBe(
      'Last turn: +2k attached (daemon estimate, at least)',
    );
  });

  it('drops the last turn figure once something new is attached', () => {
    const container = start();
    dispatch({ type: 'attachedTokens', tokens: 2100, partial: false });
    dispatch(selectionMessage(false));
    expect(container.querySelector('.attachment-sent')).toBeNull();
  });

  it('drops the last turn figure when a send fails', () => {
    // Left standing under the failure banner it reads as the cost of the turn
    // that just failed, which attached nothing at all.
    const container = start();
    dispatch({ type: 'attachedTokens', tokens: 2100, partial: false });
    type(container, 'next thing');
    submit(container);
    dispatch({ type: 'sendFailed', message: 'That message was not sent.' });
    expect(container.querySelector('.attachment-sent')).toBeNull();
  });
});

describe('what the composer refuses before the daemon sees it', () => {
  /** A file of the given size, without materializing meaningful bytes. */
  function fileOfSize(name: string, bytes: number, type: string): File {
    return new File([new Uint8Array(bytes)], name, { type });
  }

  it('refuses a file over the per-attachment limit without reading it', async () => {
    const container = start();
    await paste(container, [fileOfSize('huge.png', MAX_ATTACHMENT_BYTES + 4096, 'image/png')], 0);
    expect(chips(container).length).toBe(0);
    await settle(() => banner(container).length > 0);
    expect(banner(container)).toContain('huge.png');
    expect(banner(container)).toContain('per-attachment limit');
  });

  it('refuses the attachment past the per-turn count and keeps the ones before it', async () => {
    const container = start();
    const files = Array.from({ length: MAX_ATTACHMENTS_PER_TURN + 1 }, (_, i) =>
      new File([`file ${String(i)}`], `f${String(i)}.txt`, { type: 'text/plain' }),
    );
    await paste(container, files, MAX_ATTACHMENTS_PER_TURN);
    // The file past the cap is read after the last accepted one, so its
    // refusal lands after the chips do.
    await settle(() => banner(container).length > 0);
    expect(chips(container).length).toBe(MAX_ATTACHMENTS_PER_TURN);
    expect(banner(container)).toContain(`f${String(MAX_ATTACHMENTS_PER_TURN)}.txt`);
    expect(banner(container)).toContain(String(MAX_ATTACHMENTS_PER_TURN));
  });

  it('takes the chip away when the decoded image turns out to be too big', async () => {
    // Dimensions arrive after the chip does, so this is the only point at
    // which an over-dimension image can be caught locally.
    const container = start();
    const decoded = { width: MAX_IMAGE_DIMENSION + 1, height: 100 };
    const restore = stubImageDecode(decoded);
    try {
      await paste(container, [new File([PNG_BYTES], 'wide.png', { type: 'image/png' })]);
      await settle(() => chips(container).length === 0);
    } finally {
      restore();
    }
    expect(chips(container).length).toBe(0);
    expect(banner(container)).toContain('wide.png');
    expect(banner(container)).toContain(String(MAX_IMAGE_DIMENSION));
  });
});

describe('Codex native commands', () => {
  it('restores the exact failed compact draft without consuming its image attachment', async () => {
    const container = startCodex();
    await paste(container, [new File([PNG_BYTES], 'context.png', { type: 'image/png' })]);
    const draft = '  /compact  ';
    type(container, draft);
    submit(container);
    expect(commands()).toContainEqual({ type: 'sessionCommand', command: 'compact', text: draft });
    expect(textarea(container).value).toBe('');
    expect(chips(container)[0]).toContain('context.png');

    dispatch({ type: 'commandFailed', text: draft, message: 'Could not run /compact: unavailable' });
    expect(textarea(container).value).toBe(draft);
    expect(chips(container)[0]).toContain('context.png');
    expect(banner(container)).toContain('Could not run /compact: unavailable');
  });

  it('restores a failed rename draft and preserves its image attachment', async () => {
    const container = startCodex();
    await paste(container, [new File([PNG_BYTES], 'title.png', { type: 'image/png' })]);
    const draft = ' /rename  Useful title  ';
    type(container, draft);
    submit(container);
    expect(commands()).toContainEqual({ type: 'sessionCommand', command: 'rename', text: draft });
    expect(textarea(container).value).toBe('');
    expect(chips(container)[0]).toContain('title.png');

    dispatch({ type: 'commandFailed', text: draft, message: 'Could not run /rename: unavailable' });
    expect(textarea(container).value).toBe(draft);
    expect(chips(container)[0]).toContain('title.png');
  });
});
