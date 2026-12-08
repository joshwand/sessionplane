import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

import {
  buildRows,
  formatContextLength,
  formatPricing,
  isUnavailableRow,
  unavailableReason,
  type ComboboxRow,
  type ModelComboboxItem,
} from './model-combobox/filter.js';

export type { ModelComboboxItem } from './model-combobox/filter.js';

export interface ModelComboboxProps {
  items: readonly ModelComboboxItem[];
  /** Current model ID; may be '' or an ID absent from `items`. */
  value: string;
  onSelect(id: string): void;
  /** Accessible name. */
  label: string;
  id?: string;
  disabled?: boolean;
  title?: string;
  /** A row that selects '' (for example "Use default model"). */
  emptyOption?: { label: string; selectable: boolean };
  /** ID of an element describing the control, applied to the trigger and the input. */
  ariaDescribedBy?: string;
  /** Popup side; measured from available space when omitted. */
  placement?: 'below' | 'above';
  /** Suffix on a value that is not in the catalog. */
  missingLabel?: string;
  placeholder?: string;
  /** 'toolbar' matches the composer footer pills; 'field' is a full-width form dropdown. */
  variant?: 'toolbar' | 'field';
  /** Starred model IDs; shown as filled stars when `onToggleStar` is given. */
  starred?: readonly string[];
  /** When given, each model row shows a star control and Alt+S toggles the active row. */
  onToggleStar?(id: string, starred: boolean): void;
  /** With an empty query, list only these IDs (in order) plus a "search all" footer. */
  shortlistIds?: readonly string[];
  /** Suffix on a shortlisted ID that is not in the catalog. */
  savedLabel?: string;
}

/** Option heights; the virtualizer size and the rendered row height both come from rowHeight(). */
export const ROW_HEIGHT_SINGLE = 24;
export const ROW_HEIGHT_DOUBLE = 38;
export const ROW_HEIGHT_FOOTER = 24;
export const ROW_HEIGHT_ESTIMATE = ROW_HEIGHT_SINGLE;

/** Two-line rows (name plus ID) are taller than name-only rows. */
export function rowHeight(row: ComboboxRow): number {
  if (row.kind === 'footer') return ROW_HEIGHT_FOOTER;
  return row.kind === 'item' && ((row.item?.displayName ?? row.id) !== row.id || row.item?.unavailable !== undefined) ? ROW_HEIGHT_DOUBLE : ROW_HEIGHT_SINGLE;
}
const POPUP_MIN_WIDTH = 360;
const POPUP_MAX_PX = 480;
const VIEWPORT_MARGIN = 8;
const SEARCH_LABEL = 'Search models';
const LIST_MAX_HEIGHT = 280;
const ROW_OVERSCAN = 6;
const IME_KEY_CODE = 229;
const POPUP_MAX_WIDTH = 'min(480px, calc(100vw - 16px))';
const DEFAULT_MISSING_LABEL = 'not in catalog';
const DEFAULT_SAVED_LABEL = 'saved ID';
const STAR_HINT = 'Star (Alt+S)';
const UNSTAR_HINT = 'Unstar (Alt+S)';
const STAR_SHORTCUT = 'Alt+S';
const STAR_KEY_CODE = 'KeyS';
const DEFAULT_PLACEHOLDER = 'Choose a model';
const SEARCH_PLACEHOLDER = 'Search models';
const NO_MATCH_TEXT = 'No other matching models. Your current selection is retained.';

/** Searchable, virtualized model picker. */
export function ModelCombobox(props: ModelComboboxProps): JSX.Element {
  const { items, value, onSelect, label, disabled, title, emptyOption } = props;
  const missingLabel = props.missingLabel ?? DEFAULT_MISSING_LABEL;
  const savedLabel = props.savedLabel ?? DEFAULT_SAVED_LABEL;
  const { onToggleStar } = props;
  // Shortlist IDs as of opening, so a row unstarred while the popup is open stays until it closes.
  const [openSnapshot, setOpenSnapshot] = useState<readonly string[] | undefined>(undefined);
  const shortlistIds = useMemo(
    () => props.shortlistIds === undefined ? undefined : [...new Set([...(openSnapshot ?? []), ...props.shortlistIds])],
    [props.shortlistIds, openSnapshot],
  );
  const starredSet = useMemo(() => new Set(props.starred ?? []), [props.starred]);
  const autoId = useId();
  const baseId = props.id ?? autoId;
  const listId = `${baseId}-list`;
  const optionId = (index: number): string => `${baseId}-opt-${index}`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [openUp, setOpenUp] = useState(false);
  const [shiftX, setShiftX] = useState(0);
  const wasOpenOnPress = useRef<boolean | null>(null);
  const [triggerWidth, setTriggerWidth] = useState<number | undefined>(undefined);
  const variant = props.variant ?? 'field';
  const inputId = `${baseId}-search`;
  const activeRef = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const { rows, noOtherMatches } = useMemo(
    () => buildRows({ items, value, query, ...(emptyOption !== undefined ? { emptyOption } : {}), ...(shortlistIds !== undefined ? { shortlistIds } : {}) }),
    [items, value, query, emptyOption, shortlistIds],
  );
  const optionCount = rows.filter(row => row.kind !== 'footer').length;
  const selectedIndex = rows.findIndex(row => row.id === value && (row.kind === 'item' || value === ''));
  const currentRow = rows.find(row => row.kind === 'item' && row.id === value);
  const currentItem = items.find(item => item.id === value);
  const currentText = value === '' ? (emptyOption?.label ?? props.placeholder ?? DEFAULT_PLACEHOLDER)
    : currentItem?.displayName ?? (currentRow?.id ?? value);

  const isSelectable = (index: number): boolean => {
    const row = rows[index];
    return row !== undefined && row.kind !== 'footer' && !isUnavailableRow(row) && (row.kind !== 'empty' || emptyOption?.selectable === true);
  };
  const firstSelectable = rows.findIndex((_, index) => isSelectable(index));
  const clampedActive = Math.min(active, Math.max(0, rows.length - 1));
  const activeIndex = isSelectable(clampedActive) ? clampedActive : firstSelectable;
  activeRef.current = activeIndex;
  const virtualizer = useVirtualizer({
    rangeExtractor: (range: Range) => {
      const indexes = defaultRangeExtractor(range);
      if (activeRef.current >= 0 && !indexes.includes(activeRef.current)) indexes.push(activeRef.current);
      return indexes.sort((a, b) => a - b);
    },
    count: open ? rows.length : 0,
    getScrollElement: () => scrollRef.current,
    getItemKey: index => { const row = rows[index]; return row === undefined ? index : `${row.kind}:${row.id}`; },
    estimateSize: index => { const row = rows[index]; return row === undefined ? ROW_HEIGHT_ESTIMATE : rowHeight(row); },
    overscan: ROW_OVERSCAN,
    initialRect: { width: 0, height: LIST_MAX_HEIGHT },
  });

  useEffect(() => {
    virtualizer.measure();
  }, [rows, virtualizer]);

  useEffect(() => {
    if (open && activeIndex >= 0) virtualizer.scrollToIndex(activeIndex);
  }, [open, activeIndex, virtualizer]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent): void => {
      if (rootRef.current !== null && !rootRef.current.contains(event.target as Node)) close(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    if (disabled === true && open) close(false);
  }, [disabled]);

  function openList(): void {
    if (disabled === true) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect !== undefined) {
      setTriggerWidth(rect.width > 0 ? rect.width : undefined);
      const popupWidth = Math.min(Math.max(POPUP_MIN_WIDTH, rect.width), POPUP_MAX_PX, window.innerWidth - VIEWPORT_MARGIN * 2);
      setShiftX(Math.min(0, window.innerWidth - VIEWPORT_MARGIN - popupWidth - rect.left));
      const below = window.innerHeight - rect.bottom;
      setOpenUp(props.placement === undefined ? below < LIST_MAX_HEIGHT && rect.top > below : props.placement === 'above');
    } else setOpenUp(props.placement === 'above');
    setQuery('');
    setActive(selectedIndex >= 0 && isSelectable(selectedIndex) ? selectedIndex : firstSelectable);
    setOpenSnapshot(props.shortlistIds);
    setOpen(true);
  }
  function close(restoreFocus: boolean): void {
    setOpen(false);
    setOpenSnapshot(undefined);
    setQuery('');
    if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus());
  }
  function choose(row: ComboboxRow | undefined): void {
    if (row === undefined || row.kind === 'footer' || isUnavailableRow(row) || disabled === true) return;
    if (row.kind === 'empty' && emptyOption?.selectable !== true) return;
    if (row.id !== value) onSelect(row.id);
    close(true);
  }
  function move(delta: number): void {
    if (rows.length === 0) return;
    let next = activeIndex;
    for (let step = 0; step < rows.length; step += 1) {
      next = (next + delta + rows.length) % rows.length;
      if (isSelectable(next)) { setActive(next); return; }
    }
  }

  function toggleStar(row: ComboboxRow | undefined): void {
    if (row === undefined || row.kind !== 'item' || onToggleStar === undefined) return;
    onToggleStar(row.id, !starredSet.has(row.id));
  }

  function onKeyDown(event: React.KeyboardEvent): void {
    if (event.nativeEvent.isComposing || event.keyCode === IME_KEY_CODE) return;
    if (disabled === true) return;
    if (open && onToggleStar !== undefined && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === STAR_KEY_CODE) {
      event.preventDefault();
      toggleStar(rows[activeIndex]);
      return;
    }
    switch (event.key) {
      case 'ArrowDown': event.preventDefault(); if (open) move(1); else openList(); break;
      case 'ArrowUp': event.preventDefault(); if (open) move(-1); else openList(); break;
      case 'Home': if (open) { event.preventDefault(); setActive(firstSelectable); } break;
      case 'End': if (open) { event.preventDefault(); setActive(Math.max(firstSelectable, rows.map((_, index) => index).filter(isSelectable).pop() ?? 0)); } break;
      case 'Enter': if (open) { event.preventDefault(); choose(rows[activeIndex]); } break;
      case 'Tab': if (open && event.shiftKey) { event.preventDefault(); close(true); } break;
      case 'Escape': if (open) { event.preventDefault(); event.stopPropagation(); event.nativeEvent.stopImmediatePropagation(); close(true); } break;
      default: break;
    }
  }

  return <div className={`model-combobox ${variant}`} ref={rootRef} onKeyDown={onKeyDown}
    onBlur={event => { if (open && !event.currentTarget.contains(event.relatedTarget)) close(false); }}>
    <button type="button" id={baseId} ref={triggerRef} className="model-combobox-trigger"
      aria-label={label} aria-describedby={props.ariaDescribedBy} aria-haspopup="listbox" aria-expanded={open} disabled={disabled} title={title ?? (currentItem?.displayName !== undefined && currentItem.displayName !== value ? value : undefined)}
      onMouseDown={() => { wasOpenOnPress.current = open; }}
      onClick={() => { const wasOpen = wasOpenOnPress.current ?? open; wasOpenOnPress.current = null; if (wasOpen) close(true); else openList(); }}>
      <span className="model-combobox-trigger-text">{currentText}</span>
      <svg className="model-combobox-chevron" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
        <path d="M3.5 6l4.5 4.5L12.5 6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
    {open && <div className={`model-combobox-popup${openUp ? ' above' : ''}`}
      style={{ maxWidth: POPUP_MAX_WIDTH, minWidth: `min(${Math.max(POPUP_MIN_WIDTH, triggerWidth ?? 0)}px, calc(100vw - ${VIEWPORT_MARGIN * 2}px))`, left: shiftX }}
      onMouseDown={event => { if (event.target !== inputRef.current) event.preventDefault(); }}>
      <input ref={inputRef} role="combobox" type="text" className="model-combobox-input" id={inputId}
        aria-label={SEARCH_LABEL} aria-describedby={props.ariaDescribedBy} aria-expanded aria-controls={listId} aria-autocomplete="list"
        aria-keyshortcuts={onToggleStar !== undefined ? STAR_SHORTCUT : undefined}
        aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
        placeholder={SEARCH_PLACEHOLDER} value={query} disabled={disabled} autoComplete="off" spellCheck={false}
        onChange={event => { setQuery(event.target.value); setActive(buildRows({ items, value, query: event.target.value, ...(emptyOption !== undefined ? { emptyOption } : {}), ...(shortlistIds !== undefined ? { shortlistIds } : {}) }).firstMatchIndex); }} />
      <div ref={scrollRef} className="model-combobox-scroll" style={{ maxHeight: LIST_MAX_HEIGHT }}>
        <div id={listId} role="listbox" aria-label={`${label} options`}
          style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          {virtualizer.getVirtualItems().map(virtual => {
            const row = rows[virtual.index];
            if (row === undefined) return null;
            const selected = virtual.index === selectedIndex && isSelectable(virtual.index);
            const isStarred = row.kind === 'item' && starredSet.has(row.id);
            return <div key={`${row.kind}:${row.id}`} id={optionId(virtual.index)} role="option"
              aria-selected={row.kind === 'footer' ? undefined : selected} aria-disabled={row.kind === 'footer' || isUnavailableRow(row) ? true : undefined}
              aria-description={isStarred ? 'starred' : undefined} aria-setsize={row.kind === 'footer' ? undefined : optionCount} aria-posinset={row.kind === 'footer' ? undefined : virtual.index + 1}
              title={row.item?.unavailable !== undefined ? unavailableReason(row.item.unavailable) : row.item?.description}
              className={`model-combobox-option${virtual.index === activeIndex ? ' active' : ''}${row.kind === 'empty' ? ' empty' : ''}${row.missing === true || row.saved === true || row.item?.saved === true ? ' missing' : ''}${row.kind === 'footer' ? ' footer' : ''}${isUnavailableRow(row) ? ' unavailable' : ''}`}
              style={{ position: 'absolute', top: 0, left: 0, right: 0, height: virtual.size,
                transform: `translateY(${virtual.start}px)` }}
              onMouseDown={event => event.preventDefault()}
              onClick={() => choose(row)}>
              <span className="model-combobox-check" aria-hidden="true">{selected && <svg viewBox="0 0 16 16" width="14" height="14" focusable="false"><path d="M3 8.5l3.5 3.5L13 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>}</span>
              <OptionBody row={row} emptyLabel={emptyOption?.label ?? ''} missingLabel={missingLabel} savedLabel={savedLabel} />
              {onToggleStar !== undefined && row.kind === 'item' && <button type="button" tabIndex={-1} aria-hidden="true"
                className={`model-combobox-star${isStarred ? ' starred' : ''}`}
                title={isStarred ? UNSTAR_HINT : STAR_HINT}
                onMouseDown={event => event.preventDefault()}
                onClick={event => { event.stopPropagation(); toggleStar(row); }}>
                <svg viewBox="0 0 16 16" width="14" height="14" focusable="false"><path d="M8 1.6l1.9 4.2 4.5.5-3.4 3.1.9 4.5L8 11.5l-3.9 2.4.9-4.5L1.6 6.3l4.5-.5z" fill={isStarred ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg>
              </button>}
            </div>;
          })}
        </div>
      </div>
      {noOtherMatches && <p className="model-combobox-note muted">{NO_MATCH_TEXT}</p>}
    </div>}
  </div>;
}

function OptionBody(props: { row: ComboboxRow; emptyLabel: string; missingLabel: string; savedLabel: string }): JSX.Element {
  const { row } = props;
  if (row.kind === 'footer') return <span className="model-combobox-lines"><span className="model-combobox-line"><span className="model-combobox-name">{`Type to search all ${row.total ?? 0} models`}</span></span></span>;
  if (row.kind === 'empty') return <span className="model-combobox-lines"><span className="model-combobox-line"><span className="model-combobox-name">{props.emptyLabel}</span></span></span>;
  const item = row.item;
  const name = item?.displayName ?? row.id;
  const meta = [
    item?.contextLength !== undefined ? `${formatContextLength(item.contextLength)} tokens` : undefined,
    item?.pricing !== undefined ? formatPricing(item.pricing) : undefined,
  ].filter((part): part is string => part !== undefined);
  return <span className="model-combobox-lines">
    <span className="model-combobox-line">
      <span className="model-combobox-name">{name}{row.missing === true ? ` (${props.missingLabel})` : row.saved === true || item?.saved === true ? ` (${props.savedLabel})` : ''}</span>
      {meta.length > 0 && <span className="model-combobox-meta">{meta.join(' · ')}</span>}
    </span>
    {item?.unavailable !== undefined
      ? <span className="model-combobox-id model-combobox-reason">{unavailableReason(item.unavailable)}</span>
      : name !== row.id && <span className="model-combobox-id">{row.id}</span>}
  </span>;
}
