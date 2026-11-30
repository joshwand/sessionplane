// Turning a captured editor range into a text attachment: the label the model
// sees, and the cases where there is nothing worth attaching.

import { afterEach, describe, expect, it } from 'vitest';

import { MAX_ATTACHMENT_BYTES } from '@sessionplane/protocol';

// Resolved through the same alias the extension's `vscode` import uses.
import { window, workspace } from './vscode-stub.js';
import {
  ActiveEditorTracker,
  EMPTY_FILE_MESSAGE,
  EMPTY_SELECTION_MESSAGE,
  NO_ACTIVE_EDITOR_MESSAGE,
  selectionAttachment,
  selectionLines,
  type CapturedRange,
} from '../src/editor-selection.js';

/** The stub's default subscribe: registers nothing and is never fired. */
const NOOP_SUBSCRIBE = (): { dispose: () => void } => ({ dispose: () => undefined });

const RANGE: CapturedRange = {
  text: 'const answer = 42;',
  startLine: 10,
  endLine: 12,
  label: 'src/answer.ts',
  wholeFile: false,
};

describe('the line numbers a selection is labelled with', () => {
  it('counts from one', () => {
    expect(selectionLines(0, 0, 5)).toEqual({ startLine: 1, endLine: 1 });
  });

  it('drops a trailing line whose text the selection does not reach into', () => {
    // Dragging to the start of line 13 (0-based 12) selects through line 12.
    expect(selectionLines(9, 12, 0)).toEqual({ startLine: 10, endLine: 12 });
  });

  it('keeps a single line selected from its start', () => {
    expect(selectionLines(4, 4, 0)).toEqual({ startLine: 5, endLine: 5 });
  });
});

describe('building the attachment', () => {
  it('names the document and the lines it came from', () => {
    const capture = selectionAttachment(RANGE);
    expect(capture).toEqual({
      ok: true,
      wholeFile: false,
      attachment: { kind: 'text', text: 'const answer = 42;', name: 'src/answer.ts:10-12' },
    });
  });

  it('says so when the whole file was captured', () => {
    const capture = selectionAttachment({ ...RANGE, wholeFile: true, startLine: 1, endLine: 40 });
    expect(capture).toEqual({
      ok: true,
      wholeFile: true,
      attachment: { kind: 'text', text: 'const answer = 42;', name: 'src/answer.ts:1-40' },
    });
  });

  it('refuses when there is no editor to capture from', () => {
    expect(selectionAttachment(undefined)).toEqual({
      ok: false,
      message: NO_ACTIVE_EDITOR_MESSAGE,
    });
  });

  it('refuses a selection of nothing but whitespace', () => {
    expect(selectionAttachment({ ...RANGE, text: '   \n\t' })).toEqual({
      ok: false,
      message: EMPTY_SELECTION_MESSAGE,
    });
  });

  it('refuses an empty file, and says file rather than selection', () => {
    expect(selectionAttachment({ ...RANGE, text: '', wholeFile: true })).toEqual({
      ok: false,
      message: EMPTY_FILE_MESSAGE,
    });
  });

  it('refuses an oversized range rather than truncating it, and reports both numbers', () => {
    const text = 'x'.repeat(MAX_ATTACHMENT_BYTES + 1);
    const capture = selectionAttachment({ ...RANGE, text });
    expect(capture.ok).toBe(false);
    if (capture.ok) return;
    expect(capture.message).toContain(String(MAX_ATTACHMENT_BYTES + 1));
    expect(capture.message).toContain(String(MAX_ATTACHMENT_BYTES));
    expect(capture.message).toContain('That selection is');
  });

  it('measures the ceiling in bytes, not characters', () => {
    // Three bytes each, so this is over the limit while its length is not.
    const text = 'あ'.repeat(Math.ceil(MAX_ATTACHMENT_BYTES / 2));
    expect(text.length).toBeLessThan(MAX_ATTACHMENT_BYTES);
    expect(selectionAttachment({ ...RANGE, text }).ok).toBe(false);
  });
});

describe('the tracker that says whether there is anything to capture', () => {
  const openEditor = (isClosed = false): unknown => ({ document: { isClosed }, selection: {} });

  afterEach(() => {
    window.activeTextEditor = undefined;
    window.onDidChangeActiveTextEditor = NOOP_SUBSCRIBE;
    workspace.onDidCloseTextDocument = NOOP_SUBSCRIBE;
  });

  it('reports an editor the window has now', () => {
    window.activeTextEditor = openEditor();
    const tracker = new ActiveEditorTracker();
    expect(tracker.hasEditor()).toBe(true);
    tracker.dispose();
  });

  it('reports none when the window never had one', () => {
    const tracker = new ActiveEditorTracker();
    expect(tracker.hasEditor()).toBe(false);
    tracker.dispose();
  });

  it('keeps reporting the last editor once the webview takes focus', () => {
    // activeTextEditor goes undefined while the panel is focused, which is
    // exactly when the composer asks — the control must not go dead then.
    window.activeTextEditor = openEditor();
    const tracker = new ActiveEditorTracker();
    expect(tracker.hasEditor()).toBe(true);
    window.activeTextEditor = undefined;
    expect(tracker.hasEditor()).toBe(true);
    tracker.dispose();
  });

  it('stops reporting a remembered editor whose document has closed', () => {
    const editor = { document: { isClosed: false }, selection: {} };
    window.activeTextEditor = editor;
    const tracker = new ActiveEditorTracker();
    tracker.hasEditor();
    // The editor is gone from the window and its document is closed, which is
    // the one case where the remembered fallback must not be offered.
    window.activeTextEditor = undefined;
    editor.document.isClosed = true;
    expect(tracker.hasEditor()).toBe(false);
    tracker.dispose();
  });

  it('fires on a new active editor and on a document closing', () => {
    // Closing a document does not change the active editor on its own, so a
    // panel listening to only the first event would leave a dead control live.
    let onEditorChange: ((editor: unknown) => void) | undefined;
    let onDocumentClose: ((document: unknown) => void) | undefined;
    window.onDidChangeActiveTextEditor = (listener: (editor: unknown) => void) => {
      onEditorChange = listener;
      return { dispose: () => undefined };
    };
    workspace.onDidCloseTextDocument = (listener: (document: unknown) => void) => {
      onDocumentClose = listener;
      return { dispose: () => undefined };
    };
    const tracker = new ActiveEditorTracker();
    let fired = 0;
    const subscription = tracker.onDidChange(() => (fired += 1));

    onEditorChange?.(openEditor());
    expect(fired).toBe(1);
    onDocumentClose?.({});
    expect(fired).toBe(2);

    subscription.dispose();
    onEditorChange?.(openEditor());
    expect(fired).toBe(2);
    tracker.dispose();
  });
});
