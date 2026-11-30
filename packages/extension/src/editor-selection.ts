// Capturing the active editor's selection as a text attachment.
//
// The attachment travels as {kind:'text'}, whose `name` becomes the document
// title the model sees, so the label carries the file and the lines it came
// from: "src/chat-panel.ts:10-42". The path is workspace-relative, since an
// absolute one leaks the machine's directory layout into the prompt for no
// benefit to the model.
//
// Everything except the tracker is free of the vscode module so it can be unit
// tested; chat-panel.ts reads the editor and hands the pieces in.

import * as vscode from 'vscode';

import { MAX_ATTACHMENT_BYTES, type TextAttachment } from '@sessionplane/protocol';

/** No editor has been focused since the window opened, or the last one closed. */
export const NO_ACTIVE_EDITOR_MESSAGE =
  'No file is open in an editor, so there is no selection to attach.';

/** The selection had text but none of it was more than whitespace. */
export const EMPTY_SELECTION_MESSAGE = 'That selection is empty, so there is nothing to attach.';

/** The whole-file fallback found an empty file. */
export const EMPTY_FILE_MESSAGE = 'That file is empty, so there is nothing to attach.';

/** What was captured out of the editor, before it is turned into an attachment. */
export interface CapturedRange {
  /** The selected text, or the whole document when the selection was empty. */
  text: string;
  /** First line of the captured range, 1-based and inclusive. */
  startLine: number;
  /** Last line of the captured range, 1-based and inclusive. */
  endLine: number;
  /**
   * Workspace-relative path of the document, or the document's own name when
   * it has no path on disk (an untitled buffer, or a non-file scheme).
   */
  label: string;
  /** True when the selection was empty and the whole file was captured instead. */
  wholeFile: boolean;
}

export type SelectionCapture =
  | { ok: true; attachment: TextAttachment; wholeFile: boolean }
  | { ok: false; message: string };

/**
 * Line numbers for a selection, 1-based and inclusive.
 *
 * A selection dragged to the start of the following line ends at character 0 of
 * a line none of whose text is selected; that line is dropped, so the label
 * names the lines the attachment actually contains.
 */
export function selectionLines(
  startLine: number,
  endLine: number,
  endCharacter: number,
): { startLine: number; endLine: number } {
  const lastLine = endCharacter === 0 && endLine > startLine ? endLine - 1 : endLine;
  return { startLine: startLine + 1, endLine: lastLine + 1 };
}

/**
 * Turn a captured range into an attachment, or say why it cannot be one.
 *
 * `undefined` means there was no editor to capture from. An oversized range is
 * refused rather than trimmed to fit: a truncated selection is a different
 * thing from the one the user chose, and the model would have no way to know
 * the end was missing.
 */
export function selectionAttachment(range: CapturedRange | undefined): SelectionCapture {
  if (range === undefined) return { ok: false, message: NO_ACTIVE_EDITOR_MESSAGE };
  if (range.text.trim().length === 0) {
    return { ok: false, message: range.wholeFile ? EMPTY_FILE_MESSAGE : EMPTY_SELECTION_MESSAGE };
  }
  const bytes = Buffer.byteLength(range.text, 'utf8');
  if (bytes > MAX_ATTACHMENT_BYTES) {
    const subject = range.wholeFile ? 'That file is' : 'That selection is';
    return {
      ok: false,
      message:
        `${subject} ${bytes} bytes, over the ${MAX_ATTACHMENT_BYTES}-byte limit for one ` +
        `attachment. Select a smaller range and attach that instead.`,
    };
  }
  return {
    ok: true,
    attachment: {
      kind: 'text',
      text: range.text,
      name: `${range.label}:${range.startLine}-${range.endLine}`,
    },
    wholeFile: range.wholeFile,
  };
}

/**
 * The editor a capture should read from.
 *
 * `window.activeTextEditor` is undefined while a webview panel has focus, which
 * is exactly when the composer asks for a selection, so the last text editor to
 * be active is remembered and used as the fallback. A remembered editor whose
 * document has since been closed is dropped rather than captured from.
 *
 * `onDidChange` fires whenever the answer to "is there anything to capture?"
 * could have changed, so a panel can disable its capture control instead of
 * offering it and failing. Closing a document is one of those moments and does
 * not change the active editor on its own, so both events are watched.
 */
export class ActiveEditorTracker {
  private last: vscode.TextEditor | undefined;
  private readonly subscriptions: vscode.Disposable[];
  private readonly changed = new vscode.EventEmitter<void>();

  /** Fires when an editor became active, or a document closed. */
  readonly onDidChange = this.changed.event;

  constructor() {
    this.last = vscode.window.activeTextEditor;
    this.subscriptions = [
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (editor !== undefined) this.last = editor;
        this.changed.fire();
      }),
      vscode.workspace.onDidCloseTextDocument(() => this.changed.fire()),
    ];
  }

  /** Whether a capture would find an editor to read from. */
  hasEditor(): boolean {
    return this.current() !== undefined;
  }

  current(): vscode.TextEditor | undefined {
    const active = vscode.window.activeTextEditor;
    if (active !== undefined) {
      this.last = active;
      return active;
    }
    if (this.last !== undefined && !this.last.document.isClosed) return this.last;
    this.last = undefined;
    return undefined;
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
    this.changed.dispose();
  }
}
