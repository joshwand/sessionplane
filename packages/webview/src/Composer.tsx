// Message composer with slash-command and @-file autocomplete, and the
// attachments the next turn will carry.
// Enter sends, Shift+Enter newline, Esc interrupts a running turn. While the
// session is busy, Enter queues instead of sending; the queue itself lives in
// App (see queue.ts). Attachments are owned by App as well, because the host
// can push one in unprompted (the attach-selection command) with no composer
// interaction to hang it off.

import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';

import type { TurnTokenEstimate } from '@sessionplane/protocol';

import { AttachmentChips } from './AttachmentChips.js';
import { FILE_INPUT_ACCEPT, mentionToken, type PendingAttachment } from './attachments.js';
import type { CommandInfo, FileSuggestionState } from './bridge.js';

/** Label and glyph on the submit button, by whether the submission will queue. */
const SEND_GLYPH = '↵';
const QUEUE_LABEL = 'Queue';

/** Rows of the suggestion popover shown at once. */
const SUGGESTION_ROWS = 8;

/**
 * Where sent prompts are kept so up-arrow can walk back through them (B39).
 *
 * One list for every session and every panel, not one per session: sessions
 * here are many and short-lived, and the prompt worth recalling is as often
 * from the session next door as from this one.
 *
 * localStorage rather than the webview's own getState, because getState dies
 * with the panel and this has to outlive a panel close — and it is written
 * before the message is dispatched, so a prompt survives a send that fails
 * outright. Every access is guarded: a webview that refuses storage falls back
 * to a list that lives as long as the page, rather than losing the feature.
 */
const HISTORY_STORAGE_KEY = 'sessionplane.promptHistory';
/** How far back the walk goes. Older prompts fall off the end. */
const HISTORY_LIMIT = 100;
/** Index meaning "not walking history": the composer holds the live draft. */
const NO_HISTORY_INDEX = -1;

/** Fallback store for a webview whose localStorage is unavailable. */
let memoryHistory: string[] = [];
/**
 * Whether storage has stopped taking writes. A full quota throws on setItem
 * while getItem keeps answering, so without this the reader would go on
 * returning the stale stored list and the prompts written since — exactly the
 * ones at risk — would be missing from the walk.
 */
let storageRefused = false;

/** Sent prompts, newest first. Anything unreadable is treated as no history. */
export function readPromptHistory(): string[] {
  if (storageRefused) return memoryHistory;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
  } catch {
    // The store itself will not answer, which the fallback exists for.
    storageRefused = true;
    return memoryHistory;
  }
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is string => typeof entry === 'string');
  } catch {
    // Something else wrote nonsense under this key. The store is fine and the
    // next prompt will overwrite it; this walk just has nothing to show.
    return [];
  }
}

function writePromptHistory(entries: string[]): void {
  memoryHistory = entries;
  if (storageRefused) return;
  try {
    window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Quota, a disabled store, anything: from here the in-memory copy is the
    // history, since storage is no longer keeping up with it.
    storageRefused = true;
  }
}

/**
 * Forget every recorded prompt, in storage and in the fallback alike. The
 * tests use it to start from a known state; nothing in the UI calls it yet.
 */
export function clearPromptHistory(): void {
  memoryHistory = [];
  storageRefused = false;
  try {
    window.localStorage.removeItem(HISTORY_STORAGE_KEY);
  } catch {
    // Nothing to clear if the store will not answer.
  }
}

/**
 * History with this prompt at its front. Earlier copies of the same prompt are
 * dropped rather than kept, so a prompt sent twenty times does not bury the
 * rest of the walk.
 */
export function withPrompt(history: readonly string[], prompt: string): string[] {
  const trimmed = prompt.trim();
  if (trimmed.length === 0) return [...history];
  return [trimmed, ...history.filter((entry) => entry !== trimmed)].slice(0, HISTORY_LIMIT);
}

/**
 * Record a prompt. Called before the message is handed to the host, so the
 * text is already saved when the send is refused, times out, or the panel goes
 * away with the message still in flight.
 */
export function recordPrompt(prompt: string): void {
  writePromptHistory(withPrompt(readPromptHistory(), prompt));
}

/**
 * Where a user-set composer height is kept, on the same storage-with-fallback
 * pattern as the prompt history above: a webview without localStorage still
 * gets a resizable composer, it just forgets the height on reload.
 */
const COMPOSER_HEIGHT_STORAGE_KEY = 'sessionplane.composerHeight';
/** Smallest a dragged composer can shrink to. */
const COMPOSER_MIN_HEIGHT_PX = 24;
/** Largest a dragged composer can grow to, as a fraction of the window. */
const COMPOSER_MAX_HEIGHT_FRACTION = 0.5;
/** Inline style of the hidden copy of the textarea whose scrollHeight is the content height. */
const COMPOSER_MIRROR_STYLE = 'position:absolute;visibility:hidden;pointer-events:none;left:0;top:0;overflow:hidden;height:auto;';
/** Slack for sub-pixel rounding when deciding whether the textarea clips its text. */
const COMPOSER_OVERFLOW_TOLERANCE_PX = 1;

let memoryComposerHeight: number | undefined;
let heightStorageRefused = false;

/** The user's saved composer height, or undefined for the auto-grow default. */
export function readComposerHeight(): number | undefined {
  if (heightStorageRefused) return memoryComposerHeight;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(COMPOSER_HEIGHT_STORAGE_KEY);
  } catch {
    heightStorageRefused = true;
    return memoryComposerHeight;
  }
  if (raw === null) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function writeComposerHeight(height: number): void {
  memoryComposerHeight = height;
  if (heightStorageRefused) return;
  try {
    window.localStorage.setItem(COMPOSER_HEIGHT_STORAGE_KEY, String(height));
  } catch {
    heightStorageRefused = true;
  }
}

function clearComposerHeight(): void {
  memoryComposerHeight = undefined;
  if (heightStorageRefused) return;
  try {
    window.localStorage.removeItem(COMPOSER_HEIGHT_STORAGE_KEY);
  } catch {
    heightStorageRefused = true;
  }
}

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
  /** Keep the host's preview tab when the user starts a draft. */
  onFirstEdit?: () => void;
  codex?: boolean;
  /** A turn is in flight, so the interrupt control applies. */
  running: boolean;
  /** An atomic interrupt-and-send is awaiting the host's result. */
  interruptAndSendPending: boolean;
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
  /** Runs a native session command without making an ordinary user turn. */
  onCommand?: (command: 'compact' | 'rename', text: string) => void;
  /** Native commands are allowed only for an attached idle session. */
  canRunCommands?: boolean;
  onInterrupt: () => void;
  onInterruptAndSend: (text: string) => void;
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
 * Imperative surface for content that arrives from outside the usual typing
 * flow. The text lives in local state precisely so a re-render never fights
 * the user's cursor; a caller like App reaching in to replace the draft
 * (a failed send coming back, or editing a queued message pulling it back
 * here) has to go through this instead of a prop, for the same reason.
 */
export interface ComposerHandle {
  /**
   * Replaces whatever is currently drafted with the given text and focuses
   * it, returning what was displaced. The caller (App, for editing a queued
   * message) is the one who knows whether a displaced draft has anywhere
   * else to go, so this hands it back rather than discarding it here.
   */
  swapDraft: (text: string) => string;
  /**
   * Put a dispatched message back in the composer. Refused, with false, when
   * the user has already typed something else — their new draft is never
   * overwritten, and the caller keeps the message wherever it currently lives.
   */
  restoreDraft: (text: string) => boolean;
  /** The host has accepted or refused the native command request. */
  commandFinished: () => void;
}

export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(
  props,
  ref,
): JSX.Element {
  const [text, setTextState] = useState('');
  const interruptAndSendLocked = useRef(false);
  const commandLocked = useRef(false);
  const [interruptAndSending, setInterruptAndSending] = useState(false);
  useEffect(() => {
    if (!props.interruptAndSendPending) {
      interruptAndSendLocked.current = false;
      setInterruptAndSending(false);
    }
  }, [props.running, props.interruptAndSendPending]);
  const edited = useRef(false);
  const [popover, setPopover] = useState<Popover | undefined>();
  const [selected, setSelected] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const clampHeight = (height: number): number =>
    Math.min(Math.max(height, COMPOSER_MIN_HEIGHT_PX), Math.floor(window.innerHeight * COMPOSER_MAX_HEIGHT_FRACTION));
  /** A user-dragged height, or undefined while the textarea's floor is one line.
      A stored height is clamped against *this* window on mount, since it may have
      been saved from a wider or taller one. */
  const [userHeight, setUserHeight] = useState<number | undefined>(() => {
    const stored = readComposerHeight();
    return stored === undefined ? undefined : clampHeight(stored);
  });
  const [resizing, setResizing] = useState(false);
  /** Bumped when the available width or window height changes, which can change
      how many lines the text wraps to or where the ceiling sits. */
  const [layoutTick, setLayoutTick] = useState(0);
  /** Drag state read from a ref rather than closures, since pointermove fires
      many times between renders and each needs the values from pointerdown. */
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null);
  /** The most recent height a drag has produced, written on pointerup/cancel.
      A ref rather than reading the `userHeight` state, so the write does not
      have to go through a setState updater to see the latest value. */
  const draggedHeightRef = useRef<number | undefined>(undefined);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** How far back the history walk has gone; NO_HISTORY_INDEX while not walking. */
  const [historyIndex, setHistoryIndex] = useState(NO_HISTORY_INDEX);
  const [commandInFlight, setCommandInFlight] = useState(false);
  /** The history the current walk is over, read once when the walk starts. */
  const historyRef = useRef<string[]>([]);
  /**
   * What was in the composer when the walk started. Nothing else holds it, so
   * arrowing back down to the front of the list is what gives it back.
   */
  const draftRef = useRef('');
  // Mirrors `text` for swapDraft, which needs the value that was current
  // *before* its own write, synchronously — a render-cycle read of `text`
  // would not yet reflect a write from earlier in the same handler.
  const textRef = useRef('');
  const setText = useCallback((next: string) => {
    textRef.current = next;
    setTextState(next);
  }, []);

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
      // model can act on: the path relative to the session's own working
      // directory, marked with '@'.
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

  // A window resized after a height was set or restored can leave that height
  // over the current 50%-of-window ceiling; this keeps it in bounds without
  // waiting for the next drag.
  useEffect(() => {
    const onWindowResize = (): void => {
      setUserHeight((height) => (height === undefined ? height : clampHeight(height)));
      setLayoutTick((tick) => tick + 1);
    };
    window.addEventListener('resize', onWindowResize);
    return () => window.removeEventListener('resize', onWindowResize);
  }, []);

  /** The textarea's rendered size as last seen by the effect below or the
      observer, so the observer reacts only to changes the effect did not make. */
  const observedSizeRef = useRef({ width: 0, height: 0 });
  // The textarea is as tall as its content (soft wraps included), never below
  // the dragged height, and never above the ceiling, past which it scrolls.
  // The content height is read from a hidden copy so the live textarea is
  // never collapsed, which would reset its scroll position and briefly shrink
  // the dock around it.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (el === null) return;
    const mirror = el.cloneNode(false) as HTMLTextAreaElement;
    mirror.removeAttribute('id');
    mirror.setAttribute('aria-hidden', 'true');
    mirror.tabIndex = -1;
    mirror.rows = 1;
    mirror.value = el.value;
    mirror.style.cssText = COMPOSER_MIRROR_STYLE;
    if (el.clientWidth > 0) mirror.style.width = `${el.clientWidth}px`;
    el.parentElement?.appendChild(mirror);
    const content = mirror.scrollHeight;
    mirror.remove();
    const ceiling = Math.floor(window.innerHeight * COMPOSER_MAX_HEIGHT_FRACTION);
    const next = Math.min(Math.max(content, userHeight ?? 0), ceiling);
    el.style.height = next > 0 ? `${next}px` : '';
    // Judged from what rendered: the dock can flex the textarea below the
    // height asked for here, and clipped text then needs a scrollbar.
    el.style.overflowY = el.scrollHeight > el.clientHeight + COMPOSER_OVERFLOW_TOLERANCE_PX ? 'auto' : 'hidden';
    observedSizeRef.current = { width: el.clientWidth, height: el.offsetHeight };
  }, [text, userHeight, layoutTick]);

  // Rewrapping or reflexing by the surrounding layout (a wider composer, a
  // permission card taking dock space) changes the textarea's rendered size
  // without any state change. Sizes the effect above has already seen are
  // ignored, so its own height writes cannot retrigger it.
  useEffect(() => {
    const el = textareaRef.current;
    if (el === null || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      const seen = observedSizeRef.current;
      const width = el.clientWidth;
      const height = el.offsetHeight;
      if (width === seen.width && height === seen.height) return;
      observedSizeRef.current = { width, height };
      setLayoutTick((tick) => tick + 1);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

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
      // Composing on top of a recalled prompt makes it the user's text; the
      // arrows go back to the caret rather than replacing what was built.
      setHistoryIndex(NO_HISTORY_INDEX);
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

  const swapDraft = useCallback(
    (draftText: string): string => {
      const displaced = textRef.current;
      setText(draftText);
      setPopover(undefined);
      // A loaded draft is not a point in the history walk, and it must not be
      // mistaken for the stash a walk in progress is protecting.
      setHistoryIndex(NO_HISTORY_INDEX);
      draftRef.current = '';
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el !== null) {
          el.focus();
          el.setSelectionRange(draftText.length, draftText.length);
        }
      });
      return displaced;
    },
    [setText],
  );

  // An attachment on its own is a turn worth sending: an image with no prose
  // asks the obvious question about it.
  const empty = text.trim().length === 0 && props.attachments.length === 0;
  const trimmedText = text.trim();
  const compactCommand = props.codex === true && trimmedText === '/compact';
  const renameName = /^\/rename\s+(.+)$/s.exec(trimmedText)?.[1]?.trim();
  // Bare rename asks Codex to infer a title. Its whitespace-only form has the
  // same meaning after trimming, while a supplied name stays exactly as the
  // user wrote it apart from surrounding whitespace.
  const renameCommand = props.codex === true && (trimmedText === '/rename' || (renameName !== undefined && renameName.length > 0));
  const nativeCommand = compactCommand ? 'compact' : renameCommand ? 'rename' : undefined;
  const canInvokeNativeCommand =
    nativeCommand !== undefined &&
    props.canRunCommands === true &&
    props.onCommand !== undefined &&
    !commandLocked.current;
  const unavailableNativeCommand = nativeCommand !== undefined && !canInvokeNativeCommand;
  const slashText = text.trimStart();
  const slashToken = /^\/([^\s]*)/.exec(slashText)?.[1];
  const supportedSlashPrefix = slashToken !== undefined && ['compact', 'rename'].some((command) => command.startsWith(slashToken));
  // A partial command must remain unsendable, but reporting it while the user
  // types (for example, "/re") makes autocomplete feel broken. Whitespace
  // commits a token; after that, only a complete native command is valid.
  const completedSlashToken = /^\/[^\s]*\s/.test(slashText);
  const invalidSlashCommand =
    props.codex === true &&
    slashText.startsWith('/') &&
    nativeCommand === undefined &&
    (!supportedSlashPrefix || completedSlashToken);
  const unsupportedCommand = invalidSlashCommand || unavailableNativeCommand ||
    (props.codex === true && slashText.startsWith('/') && nativeCommand === undefined);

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

  const send = useCallback(() => {
    if (empty || props.disabled || unsupportedCommand || commandLocked.current) return;
    if (nativeCommand !== undefined) {
      // Native commands have no attachment field. Leave attachments in the
      // composer so invoking a command cannot silently discard them.
      if (!canInvokeNativeCommand) return;
      commandLocked.current = true;
      setCommandInFlight(true);
      const onCommand = props.onCommand;
      if (onCommand === undefined) return;
      onCommand(nativeCommand, text);
      setText('');
      setPopover(undefined);
      setHistoryIndex(NO_HISTORY_INDEX);
      draftRef.current = '';
      return;
    }
    // Saved first: from here on the message is the host's problem, and the
    // whole point of the history is that it survives whatever the host does
    // with it.
    if (!props.codex) recordPrompt(text.trim());
    props.onSend(text.trim());
    setText('');
    setPopover(undefined);
    setHistoryIndex(NO_HISTORY_INDEX);
    draftRef.current = '';
  }, [canInvokeNativeCommand, empty, nativeCommand, text, props, unsupportedCommand]);

  const interruptAndSend = useCallback(() => {
    if (interruptAndSendLocked.current || commandLocked.current || empty || props.disabled || unsupportedCommand || nativeCommand !== undefined) return;
    // React has not necessarily painted the disabled control before a second
    // click arrives, so keep the one-shot guard outside render state.
    interruptAndSendLocked.current = true;
    setInterruptAndSending(true);
    if (!props.codex) recordPrompt(text.trim());
    props.onInterruptAndSend(text.trim());
    setText('');
    setPopover(undefined);
    setHistoryIndex(NO_HISTORY_INDEX);
    draftRef.current = '';
  }, [empty, nativeCommand, text, props, unsupportedCommand]);

  /**
   * Step through history. `delta` is +1 for older and -1 for newer; stepping
   * newer past the front of the list puts back the draft that was in the
   * composer when the walk started, which is the only copy of it there is.
   */
  const walkHistory = useCallback(
    (delta: 1 | -1) => {
      if (historyIndex === NO_HISTORY_INDEX) {
        // Read at the start of a walk rather than on every keystroke, so a
        // prompt sent in another panel a moment ago is already there.
        historyRef.current = readPromptHistory();
        // Only when there is nothing stashed. Editing a recalled prompt ends
        // the walk, and a second walk from there must not overwrite the draft
        // the first one set aside — that draft exists nowhere else.
        if (draftRef.current === '') draftRef.current = text;
      }
      const entries = historyRef.current;
      const next = historyIndex + delta;
      if (next >= entries.length || next < NO_HISTORY_INDEX) return;
      const recalled = next === NO_HISTORY_INDEX ? draftRef.current : (entries[next] ?? '');
      // Back at the front, the draft is in the composer again and the stash
      // has nothing left to protect.
      if (next === NO_HISTORY_INDEX) draftRef.current = '';
      setHistoryIndex(next);
      setText(recalled);
      setPopover(undefined);
      focusAt(recalled.length);
    },
    [historyIndex, text, focusAt],
  );

  const restoreDraft = useCallback(
    (restored: string): boolean => {
      commandLocked.current = false;
      setCommandInFlight(false);
      // Whatever the user has started typing since the send outranks the
      // message coming back: refusing here leaves the failed message with its
      // current owner rather than trading one draft for another.
      if (text.trim().length > 0) return false;
      setText(restored);
      setPopover(undefined);
      // The composer holds a message again, not a point in the history walk.
      setHistoryIndex(NO_HISTORY_INDEX);
      focusAt(restored.length);
      return true;
    },
    [text, focusAt],
  );

  const commandFinished = useCallback(() => {
    commandLocked.current = false;
    setCommandInFlight(false);
  }, []);

  useImperativeHandle(ref, () => ({ swapDraft, restoreDraft, commandFinished }), [swapDraft, restoreDraft, commandFinished]);

  // The footer's / and @ buttons type the trigger for a reader who is not
  // reaching for the keyboard; from there the popover is the same one typing
  // the character opens.
  const insertTrigger = useCallback(
    (trigger: string) => {
      const next = appendTrigger(text, trigger);
      setText(next);
      updatePopover(next, next.length);
      // Same as typing the character: the walk is over.
      setHistoryIndex(NO_HISTORY_INDEX);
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
      if (!props.codex && event.key === 'ArrowUp') {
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
    // Recall of earlier prompts. Entering the walk takes a caret at the very
    // start of the text, so up-arrow still moves between the lines of a
    // multi-line draft; once the walk is on, the arrows belong to it until the
    // user types, sends, or arrows back down to their own draft.
    const el = event.currentTarget;
    const atStart = el.selectionStart === 0 && el.selectionEnd === 0;
    if (!props.codex && event.key === 'ArrowUp' && (historyIndex !== NO_HISTORY_INDEX || atStart)) {
      event.preventDefault();
      walkHistory(1);
      return;
    }
    if (!props.codex && event.key === 'ArrowDown' && historyIndex !== NO_HISTORY_INDEX) {
      event.preventDefault();
      walkHistory(-1);
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send();
      return;
    }
    if (event.key === 'Escape' && props.running && !props.interruptAndSendPending) {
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

  const onResizePointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    const el = textareaRef.current;
    // offsetHeight is 0 in jsdom, which has no layout; clientHeight falls back
    // to the same, so a starting point that still lets a test be deterministic
    // is the already-applied userHeight, then a fixed default.
    const startHeight = el !== null && el.offsetHeight > 0 ? el.offsetHeight : (userHeight ?? COMPOSER_MIN_HEIGHT_PX);
    dragRef.current = { startY: event.clientY, startHeight };
    setResizing(true);
    // A real browser without pointer capture only delivers pointermove while
    // the pointer stays over this 6px strip, so a fast drag can outrun it and
    // leave the drag stuck mid-height. The try/catch is only there to keep a
    // test DOM without setPointerCapture from throwing on pointerdown; it does
    // not make the drag itself work without capture.
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // See the comment above: capture may simply be unsupported here.
    }
  };

  const onResizePointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (drag === null) return;
    // Up is bigger: the handle sits on the shell's top edge, so dragging the
    // pointer toward the top of the window should grow the composer.
    const delta = drag.startY - event.clientY;
    const next = clampHeight(drag.startHeight + delta);
    draggedHeightRef.current = next;
    setUserHeight(next);
  };

  /** Shared by pointerup and pointercancel: either way the drag is over, and
      an interrupted one must not leave `resizing` stuck or the last height
      unpersisted. */
  const endResize = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (dragRef.current === null) return;
    dragRef.current = null;
    setResizing(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // See onResizePointerDown: capture may never have been acquired.
    }
    const height = draggedHeightRef.current;
    draggedHeightRef.current = undefined;
    if (height !== undefined) writeComposerHeight(height);
  };

  const onResizeDoubleClick = (): void => {
    dragRef.current = null;
    draggedHeightRef.current = undefined;
    setResizing(false);
    setUserHeight(undefined);
    clearComposerHeight();
  };

  return (
    <div className="composer">
      <div
        className={`composer-resize-handle${resizing ? ' dragging' : ''}`}
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize composer"
        onPointerDown={onResizePointerDown}
        onPointerMove={onResizePointerMove}
        onPointerUp={endResize}
        onPointerCancel={endResize}
        onDoubleClick={onResizeDoubleClick}
      />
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
      {(unavailableNativeCommand || invalidSlashCommand) && <div role="alert">{
        unavailableNativeCommand
          ? `Codex /${nativeCommand} is available only while this attached session is idle.`
          : invalidSlashCommand
            ? 'This Codex slash command is unavailable here. Only /compact and /rename are supported.'
            : null
      }</div>}
      <textarea
        ref={textareaRef}
        value={text}
        placeholder={props.placeholder}
        disabled={props.disabled || commandInFlight}
        rows={1}
        onChange={(e) => {
          if (!edited.current) {
            edited.current = true;
            props.onFirstEdit?.();
          }
          setText(e.target.value);
          updatePopover(e.target.value, e.target.selectionStart);
          // Typing ends the walk: what is in the composer is the user's text
          // again, and the arrows go back to moving the caret through it.
          setHistoryIndex(NO_HISTORY_INDEX);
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
          accept={props.codex ? 'image/png,image/jpeg,image/gif,image/webp' : FILE_INPUT_ACCEPT}
          aria-label={props.codex ? 'Attach an image' : ATTACH_FILE_TITLE}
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
          title={props.codex ? 'Attach an image' : ATTACH_FILE_TITLE}
          aria-label={props.codex ? 'Attach an image' : ATTACH_FILE_TITLE}
          disabled={props.disabled || commandInFlight}
          onClick={() => fileInputRef.current?.click()}
        >
          {ATTACH_FILE_GLYPH}
        </button>
        <button
          type="button"
          className="composer-affordance command-trigger"
          title={COMMAND_TRIGGER_TITLE}
          aria-label={COMMAND_TRIGGER_TITLE}
          disabled={props.disabled || commandInFlight}
          onClick={() => insertTrigger(COMMAND_TRIGGER)}
        >
          {COMMAND_TRIGGER}
        </button>
        <button
          type="button"
          className="composer-affordance mention-trigger"
          title={MENTION_TRIGGER_TITLE}
          aria-label={MENTION_TRIGGER_TITLE}
          disabled={props.disabled || commandInFlight}
          onClick={() => insertTrigger(MENTION_TRIGGER)}
        >
          {MENTION_TRIGGER}
        </button>
        {!props.codex && <button
          type="button"
          className="composer-button attach-selection"
          title={props.canCaptureSelection ? ATTACH_SELECTION_TITLE : ATTACH_SELECTION_NO_EDITOR_TITLE}
          aria-label={ATTACH_SELECTION_LABEL}
          disabled={props.disabled || commandInFlight || !props.canCaptureSelection}
          onClick={props.onCaptureSelection}
        >
          {ATTACH_SELECTION_GLYPH}
        </button>}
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
              disabled={commandInFlight || props.interruptAndSendPending}
            >
              Interrupt turn
            </button>
          )}
          <button
            className={`composer-button send${props.busy ? ' queueing' : ''}`}
            onClick={send}
            disabled={props.disabled || commandInFlight || empty || unsupportedCommand}
            title={props.busy ? 'Queue for the next turn (Enter)' : 'Send (Enter)'}
          >
            {props.busy ? `${QUEUE_LABEL} ${SEND_GLYPH}` : SEND_GLYPH}
          </button>
          {props.running && !empty && (
            <button
              type="button"
              className="composer-button interrupt-and-send"
              onClick={interruptAndSend}
              disabled={props.disabled || commandInFlight || unsupportedCommand || nativeCommand !== undefined || props.interruptAndSendPending || interruptAndSending}
              title="Interrupt turn and send draft"
            >
              Interrupt and send
            </button>
          )}
        </div>
      </div>
    </div>
  );
});
