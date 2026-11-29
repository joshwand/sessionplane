// The plan card (D11): the substrate's own working checklist, rendered where
// it was written.
//
// The source is the TodoWrite tool call, whose input is the whole list on
// every call — so the transcript holds one of these per revision, and only the
// newest is current. `openTodoIds` in folds.ts decides which that is; this file
// only draws the two shapes, the open card and the line a superseded one
// collapses to.

import { formatTodoProgress, todoProgress } from '@sessionplane/protocol';
import type { TodoEntry, TodoStatus } from '@sessionplane/protocol';

/**
 * How each state is marked. Filled, half, and empty read as a progression at a
 * glance, which is the one thing the column has to do; the text beside it
 * carries the meaning, and `STATUS_LABEL` carries it for a reader who is not
 * looking at glyphs at all.
 */
export const STATUS_GLYPH: Record<TodoStatus, string> = {
  completed: '✓',
  in_progress: '◐',
  pending: '○',
};

export const STATUS_LABEL: Record<TodoStatus, string> = {
  completed: 'done',
  in_progress: 'in progress',
  pending: 'not started',
};

/** Separator between a collapsed card's two facts, as the test card uses. */
const SUPERSEDED_SEPARATOR = ' · ';

/** Heading for the current checklist. */
const PLAN_TITLE = 'Plan';

/** Heading for one the work has moved past. */
const SUPERSEDED_TITLE = 'Plan updated';

/** Said when the substrate emptied its checklist rather than revising it. */
const CLEARED_TITLE = 'Plan cleared';

/** "3 of 8 done". */
export function planCountText(entries: readonly TodoEntry[]): string {
  return formatTodoProgress(todoProgress(entries));
}

/**
 * What one row says. An item being worked on reads better in the progressive
 * form the tool supplies for exactly that purpose ("Adding the reducer test"),
 * while the rest stay in the imperative the list was written in. Entries from
 * the older tool schema carry no progressive form, so those fall back to the
 * one wording they have rather than rendering blank.
 */
export function entryLabel(entry: TodoEntry): string {
  if (entry.status === 'in_progress' && entry.activeForm !== undefined) return entry.activeForm;
  return entry.content;
}

/** The whole of a superseded card: "Plan updated · 3 of 8 done". */
export function supersededText(entries: readonly TodoEntry[]): string {
  return `${SUPERSEDED_TITLE}${SUPERSEDED_SEPARATOR}${planCountText(entries)}`;
}

export interface PlanCardProps {
  entries: readonly TodoEntry[];
  /**
   * False once a later call has restated the list, which collapses this card
   * to a single line. Defaults to true so a card rendered on its own — with no
   * conversation around it to be superseded by — is the open one.
   */
  open?: boolean;
}

export function PlanCard({ entries, open = true }: PlanCardProps): JSX.Element | null {
  if (entries.length === 0) {
    // The substrate cleared its checklist. Said once, as the current state, so
    // the revision above it stops reading as the plan in force; a cleared list
    // that has itself been superseded is not worth a line of its own.
    return open ? (
      <div className="result-card plan-checklist plan-superseded">{CLEARED_TITLE}</div>
    ) : null;
  }

  if (!open) {
    return <div className="result-card plan-checklist plan-superseded">{supersededText(entries)}</div>;
  }

  const progress = todoProgress(entries);
  return (
    <div className="result-card plan-checklist">
      <div className="plan-checklist-header">
        <span className="plan-checklist-title">{PLAN_TITLE}</span>
        <span className="plan-checklist-count">{formatTodoProgress(progress)}</span>
      </div>
      <ul className="plan-checklist-items">
        {entries.map((entry, i) => (
          <li key={`${i}:${entry.content}`} className={`plan-entry plan-${entry.status}`}>
            <span className="plan-entry-glyph" aria-hidden="true">
              {STATUS_GLYPH[entry.status]}
            </span>
            <span className="plan-entry-text">{entryLabel(entry)}</span>
            <span className="plan-entry-state">{STATUS_LABEL[entry.status]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
