// Message composer with slash-command and @-file autocomplete, and the
// attachments the next turn will carry.
// Enter sends, Shift+Enter newline, Esc interrupts a running turn. While the
// session is busy, Enter queues instead of sending; the queue itself lives in
// App (see queue.ts). Attachments are owned by App as well, because the host
// can push one in unprompted (the attach-selection command) with no composer
// interaction to hang it off.

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';

import type { TurnTokenEstimate } from '@vsagent/protocol';

import { AttachmentChips } from './AttachmentChips.js';
import { FILE_INPUT_ACCEPT, mentionToken, type PendingAttachment } from './attachments.js';
import type { CommandInfo, FileSuggestionState } from './bridge.js';

/** Label and glyph on the submit button, by whether the submission will queue. */
const SEND_GLYPH = '↵';
const QUEUE_LABEL = 'Queue';

/** Rows of the suggestion popover shown at once. */
const SUGGESTION_ROWS = 8;

/** Controls for adding an attachment. */
const ATTACH_FILE_GLYPH = '+';
const ATTACH_FILE_TITLE = 'Attach an image, PDF or text file';
const ATTACH_SELECTION_LABEL = 'Selection';
/** The mock's glyph for the selection control; the label is its accessible name. */
const ATTACH_SELECTION_GLYPH = '⌸';
const ATTACH_SELECTION_TITLE =
  'Attach the editor selection. With nothing selected, the whole file is attached.';
/** Shown instead when the host reports no editor, which is why it is disabled. */
const ATTACH_SELECTION_NO_EDITOR_TITLE = 'No file is open in an editor to attach a selection from.';

/** The two triggers the footer offers as buttons, for a pointer-only reader. */
const COMMAND_TRIGGER = '/';
const MENTION_TRIGGER = '@';
const COMMAND_TRIGGER_TITLE = 'Insert / to pick a slash command';
const MENTION_TRIGGER_TITLE = 'Insert @ to pick a file';

/**
 * The text with a trigger character appended where the pickers will recognize
 * it: a slash command is only read at the start of a line, a mention only after
 * whitespace, so the separator each one needs is added when it is missing.
 */
export function appendTrigger(text: string, trigger: string): string {
  if (text.length === 0) return trigger;
  const separator = trigger === COMMAND_TRIGGER ? '\n' : ' ';
  return /\s$/.test(text) && (trigger === MENTION_TRIGGER || text.endsWith('\n'))
    ? `${text}${trigger}`
    : `${text}${separator}${trigger}`;
}

/**
 * What the picker says about a result set it is only showing part of. Both the
 * host's limit and this popover's row count cut the list down, and a picker
 * that showed eight rows in silence would read as eight matches.
 *
 * A search that matched nothing says so. The host sends a notice only for
 * reasons of its own — no folder open, and the like — so a query that simply
 * matched no file would otherwise open no popover at all, leaving the user to
 * guess whether the search ran.
 */
export function suggestionFooter(
  shown: number,
  total: number,
  truncated: boolean,
  limit: number,
): string | undefined {
  if (truncated) {
    return `Showing ${shown} of the first ${limit} matches; others were dropped. Narrow the query.`;
  }
  if (total === 0) return 'No files match.';
  if (total > shown) return `Showing ${shown} of ${total} matches.`;
  return undefined;
}

interface ComposerProps {
  /** A turn is in flight, so the interrupt control applies. */
  running: boolean;
  /** The session cannot take a message right now, so a submit will queue. */
  busy: boolean;
  disabled: boolean;
  placeholder: string;
  commands: CommandInfo[];
  suggestions: FileSuggestionState | undefined;
  attachments: PendingAttachment[];
  /** The daemon's estimate for the last turn that carried attachments. */
  sentTokens: TurnTokenEstimate | undefined;
  onQueryFiles: (query: string) => void;
  onAttachFiles: (files: File[], source: 'paste' | 'file') => void;
  onCaptureSelection: () => void;
  /**
   * Whether the host has an editor to capture from. False disables the
   * control, so the only way to reach the "no file is open" refusal is to
   * invoke the command from outside the composer.
   */
  canCaptureSelection: boolean;
  onRemoveAttachment: (id: string) => void;
  onSend: (text: string) => void;
  onInterrupt: () => void;
  /**
   * The model and permission pickers, and the readouts with the settings gear.
   * They live in the composer's footer row, at its two ends, so they cannot be
   * rendered as one node from here; App supplies each group.
   */
  pickers?: JSX.Element;
  readouts?: JSX.Element;
}

interface Popover {
  kind: 'command' | 'file';
  query: string;
  anchor: number; // index in text where the trigger starts
}

/**
 * What the owner can ask the composer to do to its draft from outside. Only
 * the failed-send path uses this: the text left the textarea when the send was
 * dispatched, and when the host reports that nothing was sent it has to come
 * back to where the user typed it.
 */
export interface ComposerHandle {
  /**
   * Put a dispatched message back in the composer. Refused, with false, when
   * the user has already typed something else — their new draft is never
   * overwritten, and the caller keeps the message wherever it currently lives.
   */
  restoreDraft: (text: string) => boolean;
}

export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(
  props,
  ref,
): JSX.Element {
  const [text, setText] = useState('');
  const [popover, setPopover] = useState<Popover | undefined>();
  const [selected, setSelected] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // A reply for a query the user has already typed past would repopulate the
  // list with matches for a token that is no longer under the cursor.
  const suggestions =
    props.suggestions !== undefined &&
    popover?.kind === 'file' &&
    props.suggestions.query === popover.query
      ? props.suggestions
      : undefined;

  const options: { label: string; detail?: string; insert: string }[] = (() => {
    if (popover === undefined) return [];
    if (popover.kind === 'command') {
      return props.commands
        .filter((c) => c.name.toLowerCase().startsWith(popover.query.toLowerCase()))
        .slice(0, SUGGESTION_ROWS)
        .map((c) => {
          const option: { label: string; detail?: string; insert: string } = {
            label: `/${c.name}`,
            insert: `/${c.name} `,
          };
          if (c.description !== undefined) option.detail = c.description;
          return option;
        });
    }
    return (suggestions?.files ?? []).slice(0, SUGGESTION_ROWS).map((f) => ({
      label: f.name,
      detail: f.relative,
      // The daemon expands nothing, so the accepted mention has to be text a
      // model can act on: the workspace-relative path, marked with '@'.
      insert: `${mentionToken(f.relative)} `,
    }));
  })();

  // A host notice already explains an empty result set (no folder open, and
  // the like); the footer's own "no files match" would only argue with it.
  const footer =
    suggestions === undefined ||
    (suggestions.files.length === 0 && suggestions.notice !== undefined)
      ? undefined
      : suggestionFooter(
          options.length,
          suggestions.files.length,
          suggestions.truncated,
          suggestions.limit,
        );
  const notice = suggestions?.notice;

  useEffect(() => {
    setSelected(0);
  }, [popover?.query, popover?.kind]);

  const updatePopover = useCallback(
    (value: string, cursor: number) => {
      const before = value.slice(0, cursor);
      const slashMatch = /(?:^|\n)\/([\w-]*)$/.exec(before);
      if (slashMatch !== null) {
        setPopover({ kind: 'command', query: slashMatch[1] ?? '', anchor: cursor - (slashMatch[1]?.length ?? 0) - 1 });
        return;
      }
      const atMatch = /(?:^|\s)@([\w./-]*)$/.exec(before);
      if (atMatch !== null) {
        const query = atMatch[1] ?? '';
        setPopover({ kind: 'file', query, anchor: cursor - query.length - 1 });
        props.onQueryFiles(query);
        return;
      }
      setPopover(undefined);
    },
    [props],
  );

  const accept = useCallback(
    (index: number) => {
      const option = options[index];
      if (option === undefined || popover === undefined) return;
      const cursor = textareaRef.current?.selectionStart ?? text.length;
      const next = text.slice(0, popover.anchor) + option.insert + text.slice(cursor);
      setText(next);
      setPopover(undefined);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el !== null) {
          const position = popover.anchor + option.insert.length;
          el.focus();
          el.setSelectionRange(position, position);
        }
      });
    },
    [options, popover, text],
  );

  // An attachment on its own is a turn worth sending: an image with no prose
  // asks the obvious question about it.
  const empty = text.trim().length === 0 && props.attachments.length === 0;

  const send = useCallback(() => {
    if (empty || props.disabled) return;
    props.onSend(text.trim());
    setText('');
    setPopover(undefined);
  }, [empty, text, props]);

  /** Focus the textarea and put the caret at one index, after React paints. */
  const focusAt = useCallback((position: number) => {
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el !== null) {
        el.focus();
        el.setSelectionRange(position, position);
      }
    });
  }, []);

  const restoreDraft = useCallback(
    (restored: string): boolean => {
      // Whatever the user has started typing since the send outranks the
      // message coming back: refusing here leaves the failed message with its
      // current owner rather than trading one draft for another.
      if (text.trim().length > 0) return false;
      setText(restored);
      setPopover(undefined);
      focusAt(restored.length);
      return true;
    },
    [text, focusAt],
  );

  useImperativeHandle(ref, () => ({ restoreDraft }), [restoreDraft]);

  // The footer's / and @ buttons type the trigger for a reader who is not
  // reaching for the keyboard; from there the popover is the same one typing
  // the character opens.
  const insertTrigger = useCallback(
    (trigger: string) => {
      const next = appendTrigger(text, trigger);
      setText(next);
      updatePopover(next, next.length);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el !== null) {
          el.focus();
          el.setSelectionRange(next.length, next.length);
        }
      });
    },
    [text, updatePopover],
  );

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (popover !== undefined && options.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSelected((s) => (s + 1) % options.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSelected((s) => (s - 1 + options.length) % options.length);
        return;
      }
      if (event.key === 'Tab' || event.key === 'Enter') {
        event.preventDefault();
        accept(selected);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setPopover(undefined);
        return;
      }
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send();
      return;
    }
    if (event.key === 'Escape' && props.running) {
      event.preventDefault();
      props.onInterrupt();
    }
  };

  const onPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>): void => {
    const files = Array.from(event.clipboardData?.files ?? []);
    if (files.length === 0) return;
    // A pasted image carries no text to fall through to, and letting the
    // default run would drop the browser's own placeholder into the prose.
    event.preventDefault();
    props.onAttachFiles(files, 'paste');
  };

  const popoverOpen =
    popover !== undefined && (options.length > 0 || footer !== undefined || notice !== undefined);

  return (
    <div className="composer">
      {popoverOpen && (
        <div className="suggest-popover" role="listbox">
          {options.map((option, i) => (
            <div
              key={option.label + String(i)}
              role="option"
              aria-selected={i === selected}
              className={`suggest-option${i === selected ? ' selected' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                accept(i);
              }}
            >
              <span className="suggest-label">{option.label}</span>
              {option.detail !== undefined && <span className="suggest-detail">{option.detail}</span>}
            </div>
          ))}
          {notice !== undefined && <div className="suggest-notice">{notice}</div>}
          {footer !== undefined && <div className="suggest-footer">{footer}</div>}
        </div>
      )}
      <AttachmentChips
        attachments={props.attachments}
        sentTokens={props.sentTokens}
        onRemove={props.onRemoveAttachment}
      />
      <textarea
        ref={textareaRef}
        value={text}
        placeholder={props.placeholder}
        disabled={props.disabled}
        rows={Math.min(6, Math.max(1, text.split('\n').length))}
        onChange={(e) => {
          setText(e.target.value);
          updatePopover(e.target.value, e.target.selectionStart);
        }}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
      />
      {/* The footer the mock draws inside the shell: pickers at the left edge,
          then the trigger affordances, with the readouts and the submit button
          against the right. The textarea comes first in the DOM so tabbing into
          the composer lands on the input rather than on its controls. */}
      <div className="composer-footer">
        {props.pickers}
        <input
          ref={fileInputRef}
          type="file"
          className="attachment-input"
          multiple
          accept={FILE_INPUT_ACCEPT}
          aria-label={ATTACH_FILE_TITLE}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            if (files.length > 0) props.onAttachFiles(files, 'file');
            // Cleared so picking the same file twice in a row still fires.
            e.target.value = '';
          }}
        />
        <button
          type="button"
          className="composer-button attach"
          title={ATTACH_FILE_TITLE}
          aria-label={ATTACH_FILE_TITLE}
          disabled={props.disabled}
          onClick={() => fileInputRef.current?.click()}
        >
          {ATTACH_FILE_GLYPH}
        </button>
        <button
          type="button"
          className="composer-affordance command-trigger"
          title={COMMAND_TRIGGER_TITLE}
          aria-label={COMMAND_TRIGGER_TITLE}
          disabled={props.disabled}
          onClick={() => insertTrigger(COMMAND_TRIGGER)}
        >
          {COMMAND_TRIGGER}
        </button>
        <button
          type="button"
          className="composer-affordance mention-trigger"
          title={MENTION_TRIGGER_TITLE}
          aria-label={MENTION_TRIGGER_TITLE}
          disabled={props.disabled}
          onClick={() => insertTrigger(MENTION_TRIGGER)}
        >
          {MENTION_TRIGGER}
        </button>
        <button
          type="button"
          className="composer-button attach-selection"
          title={props.canCaptureSelection ? ATTACH_SELECTION_TITLE : ATTACH_SELECTION_NO_EDITOR_TITLE}
          aria-label={ATTACH_SELECTION_LABEL}
          disabled={props.disabled || !props.canCaptureSelection}
          onClick={props.onCaptureSelection}
        >
          {ATTACH_SELECTION_GLYPH}
        </button>
        <div className="composer-actions">
          {props.readouts}
          {props.running && (
            // Scoped to the current turn only. A control for stopping detached
            // jobs arrives separately and must stay visually distinct, so this
            // one is a labelled text button rather than a glyph.
            <button
              className="composer-button interrupt"
              onClick={props.onInterrupt}
              title="Interrupt turn (Esc)"
            >
              Interrupt turn
            </button>
          )}
          <button
            className={`composer-button send${props.busy ? ' queueing' : ''}`}
            onClick={send}
            disabled={props.disabled || empty}
            title={props.busy ? 'Queue for the next turn (Enter)' : 'Send (Enter)'}
          >
            {props.busy ? `${QUEUE_LABEL} ${SEND_GLYPH}` : SEND_GLYPH}
          </button>
        </div>
      </div>
    </div>
  );
});
