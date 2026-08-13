// Message composer with slash-command and @-file autocomplete.
// Enter sends, Shift+Enter newline, Esc interrupts a running turn. While the
// session is busy, Enter queues instead of sending; the queue itself lives in
// App (see queue.ts).

import { useCallback, useEffect, useRef, useState } from 'react';

import type { CommandInfo, FileSuggestion } from './bridge.js';

/** Label and glyph on the submit button, by whether the submission will queue. */
const SEND_GLYPH = '↵';
const QUEUE_LABEL = 'Queue';

interface ComposerProps {
  /** A turn is in flight, so the interrupt control applies. */
  running: boolean;
  /** The session cannot take a message right now, so a submit will queue. */
  busy: boolean;
  disabled: boolean;
  placeholder: string;
  commands: CommandInfo[];
  fileSuggestions: FileSuggestion[];
  onQueryFiles: (query: string) => void;
  onSend: (text: string) => void;
  onInterrupt: () => void;
}

interface Popover {
  kind: 'command' | 'file';
  query: string;
  anchor: number; // index in text where the trigger starts
}

export function Composer(props: ComposerProps): JSX.Element {
  const [text, setText] = useState('');
  const [popover, setPopover] = useState<Popover | undefined>();
  const [selected, setSelected] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const options: { label: string; detail?: string; insert: string }[] = (() => {
    if (popover === undefined) return [];
    if (popover.kind === 'command') {
      return props.commands
        .filter((c) => c.name.toLowerCase().startsWith(popover.query.toLowerCase()))
        .slice(0, 8)
        .map((c) => {
          const option: { label: string; detail?: string; insert: string } = {
            label: `/${c.name}`,
            insert: `/${c.name} `,
          };
          if (c.description !== undefined) option.detail = c.description;
          return option;
        });
    }
    return props.fileSuggestions.slice(0, 8).map((f) => ({
      label: f.relative,
      insert: `@${f.relative} `,
    }));
  })();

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

  const send = useCallback(() => {
    const trimmed = text.trim();
    if (trimmed.length === 0 || props.disabled) return;
    props.onSend(trimmed);
    setText('');
    setPopover(undefined);
  }, [text, props]);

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

  return (
    <div className="composer">
      {popover !== undefined && options.length > 0 && (
        <div className="suggest-popover" role="listbox">
          {options.map((option, i) => (
            <div
              key={option.label}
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
        </div>
      )}
      <div className="composer-row">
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
        />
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
          disabled={props.disabled || text.trim().length === 0}
          title={props.busy ? 'Queue for the next turn (Enter)' : 'Send (Enter)'}
        >
          {props.busy ? `${QUEUE_LABEL} ${SEND_GLYPH}` : SEND_GLYPH}
        </button>
      </div>
    </div>
  );
}
