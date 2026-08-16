// The bar that holds everything blocking the session, anchored at the composer
// edge so a prompt is always reachable without scrolling the transcript.
//
// It sits at the top of the in-flow dock, so it shortens the scroll viewport
// rather than covering it, and App re-pins the scroll when it resizes.
//
// Stacking: prompts queue in arrival order. The oldest one is expanded and
// answerable; later ones collapse to one summary row each and can be brought
// forward by clicking. Oldest-first because that is the call the agent has been
// blocked on the longest, and because prompts raised by subagents arrive
// interleaved with the parent's — arrival order is the only ordering the
// webview can know, since a permission request carries no originator.
//
// The bar's header line is built from a count of what is blocking. D12 was
// designed to add a term for diffs waiting on Keep, and the count is still
// built to take one, but no such term exists: the inline diff cards carry no
// Keep control, because an edit is already on disk by the time it reaches the
// transcript and nothing in the daemon holds a pending-review state for it. A
// diff blocks nobody, so it does not belong in a count of what is blocking.

import { useEffect, useState } from 'react';

import { PermissionCard, parseQuestions, type PermissionRequestState } from './permissions.js';

/** Tools whose summary rows get their own wording. */
const ASK_USER_QUESTION_TOOL = 'AskUserQuestion';
const EXIT_PLAN_MODE_TOOL = 'ExitPlanMode';

/** Cap on a collapsed row's question text before it is elided. */
const SUMMARY_MAX_CHARS = 80;

export interface BlockingBarProps {
  requests: PermissionRequestState[];
}

/** The uppercase micro-label that says what kind of lane this is. */
const BLOCKING_EYEBROW = 'Blocking';

/** Header wording for the bar, e.g. "Waiting on you" or "Waiting on you · 3". */
export function blockingHeaderText(count: number): string {
  return count > 1 ? `Waiting on you · ${count}` : 'Waiting on you';
}

/** One-line description of a prompt, used for the collapsed rows. */
export function promptSummary(request: PermissionRequestState): string {
  if (request.toolName === ASK_USER_QUESTION_TOOL) {
    const questions = parseQuestions(request.input);
    const first = questions?.[0];
    if (first !== undefined) {
      const header = first.header.length > 0 ? `${first.header}: ` : '';
      return elide(`${header}${first.question}`);
    }
  }
  if (request.toolName === EXIT_PLAN_MODE_TOOL) return 'Plan approval';
  return `Run ${request.toolName}`;
}

function elide(text: string): string {
  return text.length > SUMMARY_MAX_CHARS ? `${text.slice(0, SUMMARY_MAX_CHARS - 1)}…` : text;
}

/**
 * Which prompt is expanded: the one the user brought forward, or the oldest
 * still-pending one once a chosen prompt has been answered and removed.
 */
export function activeRequest(
  requests: PermissionRequestState[],
  chosenId: string | undefined,
): PermissionRequestState | undefined {
  return requests.find((r) => r.requestId === chosenId) ?? requests[0];
}

export function BlockingBar(props: BlockingBarProps): JSX.Element | null {
  const [chosenId, setChosenId] = useState<string | undefined>();

  // The bar stays mounted through empty periods, so a choice would otherwise
  // outlive the prompts it referred to and could match a later reused id.
  const pending = props.requests.length;
  useEffect(() => {
    if (pending === 0) setChosenId(undefined);
  }, [pending]);

  if (props.requests.length === 0) return null;
  const active = activeRequest(props.requests, chosenId);
  if (active === undefined) return null;

  return (
    <div className="blocking-bar" role="region" aria-label="Waiting on you">
      <div className="blocking-bar-top">
        <span className="va-eyebrow blocking-eyebrow">{BLOCKING_EYEBROW}</span>
        <div className="blocking-bar-header">{blockingHeaderText(props.requests.length)}</div>
      </div>
      {/* Every card stays mounted. Unmounting the one being peeked away from
          would discard a half-typed AskUserQuestion answer, so the inactive
          ones are hidden rather than removed. */}
      <div className="blocking-bar-body">
        {props.requests.map((request) => {
          const isActive = request.requestId === active.requestId;
          return (
            <div
              key={request.requestId}
              hidden={!isActive}
              data-active={isActive}
              className="blocking-bar-card"
            >
              <PermissionCard request={request} />
            </div>
          );
        })}
      </div>
      {props.requests.length > 1 && (
        <ul className="blocking-waiting">
          {props.requests
            .filter((r) => r.requestId !== active.requestId)
            .map((request) => (
              <li key={request.requestId}>
                <button
                  type="button"
                  className="blocking-waiting-row"
                  onClick={() => setChosenId(request.requestId)}
                >
                  {promptSummary(request)}
                </button>
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}
