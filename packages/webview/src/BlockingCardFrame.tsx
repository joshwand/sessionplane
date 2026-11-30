// The shared frame of the blocking cards (permission, question, plan): a
// top-edge drag handle, a fixed header, a body that scrolls, and a fixed
// actions row. One saved height applies to every card kind.

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';

/** Where the user-set card height is kept, on the same storage-with-fallback
    pattern as the composer height: without localStorage the height is only
    forgotten on reload. */
export const BLOCKING_CARD_HEIGHT_STORAGE_KEY = 'sessionplane.blockingCardHeight';
/** Smallest a dragged card can shrink to; room for header, actions and a bit of body. */
export const BLOCKING_CARD_MIN_HEIGHT_PX = 120;
/** Largest a dragged card can grow to, as a fraction of the window; matches the composer's ceiling so the dock keeps room for the rest. */
export const BLOCKING_CARD_MAX_HEIGHT_FRACTION = 0.5;

let memoryHeight: number | undefined;
let storageRefused = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** The saved card height, or undefined for the fit-to-content default. */
export function readBlockingCardHeight(): number | undefined {
  if (storageRefused) return memoryHeight;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(BLOCKING_CARD_HEIGHT_STORAGE_KEY);
  } catch {
    storageRefused = true;
    return memoryHeight;
  }
  if (raw === null) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function writeBlockingCardHeight(height: number): void {
  memoryHeight = height;
  if (!storageRefused) {
    try {
      window.localStorage.setItem(BLOCKING_CARD_HEIGHT_STORAGE_KEY, String(height));
    } catch {
      storageRefused = true;
    }
  }
  notify();
}

function clearBlockingCardHeight(): void {
  memoryHeight = undefined;
  if (!storageRefused) {
    try {
      window.localStorage.removeItem(BLOCKING_CARD_HEIGHT_STORAGE_KEY);
    } catch {
      storageRefused = true;
    }
  }
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function clampBlockingCardHeight(height: number): number {
  const max = Math.max(
    BLOCKING_CARD_MIN_HEIGHT_PX,
    Math.floor(window.innerHeight * BLOCKING_CARD_MAX_HEIGHT_FRACTION),
  );
  return Math.min(max, Math.max(BLOCKING_CARD_MIN_HEIGHT_PX, height));
}

export interface BlockingCardFrameProps {
  /** Extra class on the card root, naming the card kind. */
  className?: string;
  header: ReactNode;
  /** The scrolling middle of the card. */
  children: ReactNode;
  actions: ReactNode;
}

export function BlockingCardFrame(props: BlockingCardFrameProps): JSX.Element {
  const saved = useSyncExternalStore(subscribe, readBlockingCardHeight);
  const [dragHeight, setDragHeight] = useState<number | undefined>();
  // Bumped on window resize so a saved height is re-clamped to the new window.
  const [, setLayoutTick] = useState(0);
  const cardRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null);
  const draggedHeightRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    const onWindowResize = (): void => setLayoutTick((tick) => tick + 1);
    window.addEventListener('resize', onWindowResize);
    return () => window.removeEventListener('resize', onWindowResize);
  }, []);

  const height = dragHeight ?? saved;
  const style = height === undefined ? undefined : { height: clampBlockingCardHeight(height), maxHeight: 'none' };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    const el = cardRef.current;
    // jsdom has no layout, so offsetHeight is 0 there; fall back to the applied height.
    const startHeight = el !== null && el.offsetHeight > 0 ? el.offsetHeight : (height ?? BLOCKING_CARD_MIN_HEIGHT_PX);
    dragRef.current = { startY: event.clientY, startHeight };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Capture may be unsupported; the drag then only tracks over the handle.
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (drag === null) return;
    // The handle is on the top edge, so dragging up grows the card.
    const next = clampBlockingCardHeight(drag.startHeight + (drag.startY - event.clientY));
    draggedHeightRef.current = next;
    setDragHeight(next);
  };

  // Shared by pointerup and pointercancel so an interrupted drag still ends and persists.
  const endDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (dragRef.current === null) return;
    dragRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Capture may never have been acquired.
    }
    const dragged = draggedHeightRef.current;
    draggedHeightRef.current = undefined;
    setDragHeight(undefined);
    if (dragged !== undefined) writeBlockingCardHeight(dragged);
  };

  const onDoubleClick = (): void => {
    dragRef.current = null;
    draggedHeightRef.current = undefined;
    setDragHeight(undefined);
    clearBlockingCardHeight();
  };

  return (
    <div
      ref={cardRef}
      className={`permission-card${props.className === undefined ? '' : ` ${props.className}`}`}
      style={style}
    >
      <div
        className={`blocking-card-resize-handle${dragHeight === undefined ? '' : ' dragging'}`}
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize prompt"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={onDoubleClick}
      />
      <div className="permission-header">{props.header}</div>
      <div className="permission-card-body">{props.children}</div>
      <div className="permission-actions">{props.actions}</div>
    </div>
  );
}
