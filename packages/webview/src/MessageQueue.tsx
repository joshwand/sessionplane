// The queued-messages stack shown above the composer while a turn is in flight.
// Numbered in send order, each row removable, with a clear-all; when the queue
// is holding after an interrupt it says so and offers to continue.

import type { QueuedMessage } from './queue.js';

/** Cap on the preview of a queued message before it is elided. */
const PREVIEW_MAX_CHARS = 160;

export interface MessageQueueProps {
  items: QueuedMessage[];
  held: boolean;
  onRemove: (id: string) => void;
  onClear: () => void;
  onResume: () => void;
}

export function queuePreview(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > PREVIEW_MAX_CHARS
    ? `${oneLine.slice(0, PREVIEW_MAX_CHARS - 1)}…`
    : oneLine;
}

export function MessageQueue(props: MessageQueueProps): JSX.Element | null {
  if (props.items.length === 0) return null;
  return (
    <div className="message-queue" role="region" aria-label="Queued messages">
      <div className="message-queue-header">
        <span>Queued · {props.items.length}</span>
        {props.held && <span className="message-queue-held">held after interrupt</span>}
        {props.held && (
          <button type="button" className="message-queue-resume" onClick={props.onResume}>
            Send next
          </button>
        )}
        <button type="button" className="message-queue-clear" onClick={props.onClear}>
          Clear all
        </button>
      </div>
      <ol className="message-queue-list">
        {props.items.map((item) => (
          <li key={item.id} className="message-queue-item">
            <span className="message-queue-text">{queuePreview(item.text)}</span>
            <button
              type="button"
              className="message-queue-remove"
              aria-label={`Remove queued message: ${queuePreview(item.text)}`}
              onClick={() => props.onRemove(item.id)}
            >
              ✕
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
