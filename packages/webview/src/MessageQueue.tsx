// The queued-messages stack shown above the composer. Numbered in send order,
// each row removable, with a clear-all and an explicit release control so a
// queue is never stranded with no way out.

import type { HoldReason, QueuedMessage } from './queue.js';

/** Cap on the preview of a queued message before it is elided. */
const PREVIEW_MAX_CHARS = 160;

/** Why the queue is holding, in the user's terms. */
const HOLD_REASON_TEXT: Record<HoldReason, string> = {
  interrupt: 'held after interrupt',
  'send-failed': 'held after a failed send',
};

/** Why the release control is unavailable, when it is. */
const RELEASE_BLOCKED_TITLE = 'The session is busy; the queue releases when the turn yields.';

export interface MessageQueueProps {
  items: QueuedMessage[];
  /** Sent but not yet acknowledged; shown so a message is never invisible. */
  inFlight: QueuedMessage | undefined;
  held: boolean;
  heldReason: HoldReason | undefined;
  /** Whether the session can take a message right now. */
  canSend: boolean;
  /** A running turn can be replaced by the queued head. */
  canInterruptAndSend: boolean;
  onRemove: (id: string) => void;
  /**
   * Pulls a still-queued message back into the composer for editing, and
   * takes it out of the queue. Offered only for rows that have not been
   * released yet — see the guard on `sending` below: a row already sent to
   * the host is the composer's business no longer, and reopening it here
   * would risk a second copy going out once it lands.
   */
  onEdit: (item: QueuedMessage) => void;
  onClear: () => void;
  onResume: () => void;
  onInterruptAndSend: () => void;
}

export function queuePreview(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > PREVIEW_MAX_CHARS
    ? `${oneLine.slice(0, PREVIEW_MAX_CHARS - 1)}…`
    : oneLine;
}

export function holdText(reason: HoldReason | undefined): string {
  return reason === undefined ? 'held' : HOLD_REASON_TEXT[reason];
}

/**
 * What a queued row says about the attachments riding with it. They left the
 * composer when the message was queued, so this row is the only place they are
 * visible until it is sent.
 */
export function attachmentSummary(item: QueuedMessage): string | undefined {
  const count = item.attachments.length;
  if (count === 0) return undefined;
  if (count === 1) return `1 attachment: ${item.attachments[0]?.label ?? ''}`;
  return `${count} attachments`;
}

export function MessageQueue(props: MessageQueueProps): JSX.Element | null {
  // An ordinary send is in flight for a moment too, and boxing it up as
  // "Queued · 1" would be both noisy and wrong. The stack appears only when
  // something is actually waiting — and then it shows the in-flight message as
  // well, so a send the session never acknowledged is visible and dismissable
  // rather than silently freezing the queue.
  if (props.items.length === 0) return null;
  const rows = props.inFlight === undefined ? props.items : [props.inFlight, ...props.items];
  return (
    <div className="message-queue" role="region" aria-label="Queued messages">
      <div className="message-queue-header">
        <span className="va-eyebrow message-queue-title">Queued · {rows.length}</span>
        {props.held && <span className="message-queue-held">{holdText(props.heldReason)}</span>}
        {/* Always offered, because a queue can be left full with no automatic
            drain coming: the turn can end in done, error, or a needs-input
            detour that never returns through a yield. */}
        {props.canInterruptAndSend ? (
          <button type="button" className="message-queue-interrupt-and-send" onClick={props.onInterruptAndSend}>
            Interrupt and send
          </button>
        ) : <button
            type="button"
            className="message-queue-resume"
            disabled={!props.canSend}
            title={props.canSend ? undefined : RELEASE_BLOCKED_TITLE}
            onClick={props.onResume}
          >
            Send next
          </button>}
        <button type="button" className="message-queue-clear" onClick={props.onClear}>
          Clear all
        </button>
      </div>
      <ol className="message-queue-list">
        {rows.map((item) => {
          const sending = item.id === props.inFlight?.id;
          const attachments = attachmentSummary(item);
          return (
            <li key={item.id} className={`message-queue-item${sending ? ' sending' : ''}`}>
              <span className="message-queue-text">{queuePreview(item.text)}</span>
              {attachments !== undefined && (
                <span className="message-queue-attachments">{attachments}</span>
              )}
              {sending && <span className="message-queue-sending">sending…</span>}
              {!sending && (
                <button
                  type="button"
                  className="message-queue-edit"
                  aria-label={`Edit queued message: ${queuePreview(item.text)}`}
                  onClick={() => props.onEdit(item)}
                >
                  ✎
                </button>
              )}
              <button
                type="button"
                className="message-queue-remove"
                aria-label={`Remove queued message: ${queuePreview(item.text)}`}
                onClick={() => props.onRemove(item.id)}
              >
                ✕
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
