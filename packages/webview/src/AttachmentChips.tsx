// The row of attachment chips above the composer, and the token readouts that
// go with it: an estimate for what is attached now, and the daemon's figure
// for what the last turn actually carried.
//
// Both numbers are estimates and both say so. Nothing anywhere attributes
// tokens to a single content block, so a bare number here would be a claim the
// data cannot support.

import { useState } from 'react';

import type { TurnTokenEstimate } from '@sessionplane/protocol';

import { chipDetail, estimateAttachments, type PendingAttachment } from './attachments.js';
import { formatTokens } from './ComposerToolbar.js';

/** Why the pre-send number is not a measurement. */
export const ESTIMATE_TITLE =
  'Estimated before sending, from image pixel dimensions and text length. ' +
  'Nothing in the API or the transcript attributes tokens to a single ' +
  'attachment, so this is never exact.';

/** Added when something in the set could not be estimated at all. */
export const FLOOR_TITLE =
  ' At least one attachment could not be estimated — a PDF, a URL image, or an ' +
  'image whose dimensions could not be read — so the real figure is higher than this.';

/** Why the post-send number is the daemon's and still an estimate. */
export const SENT_ESTIMATE_TITLE =
  'The daemon’s estimate for the attachments on the last turn sent. ' +
  'Still an estimate: token usage is reported for the whole turn, never per attachment.';

/** Expand control on a pasted image, and its collapsed counterpart. */
const EXPAND_LABEL = 'Expand preview';
const COLLAPSE_LABEL = 'Collapse preview';

/** "+3k attached (estimated)", with the floor wording when it is a floor. */
export function attachedEstimateText(estimate: TurnTokenEstimate): string {
  const base = `+${formatTokens(estimate.tokens)} attached`;
  return estimate.partial ? `${base} (estimated, at least)` : `${base} (estimated)`;
}

/** The same figure, after the fact, attributed to the daemon. */
export function sentEstimateText(estimate: TurnTokenEstimate): string {
  const base = `Last turn: +${formatTokens(estimate.tokens)} attached`;
  return estimate.partial
    ? `${base} (daemon estimate, at least)`
    : `${base} (daemon estimate)`;
}

export interface AttachmentChipsProps {
  attachments: PendingAttachment[];
  onRemove: (id: string) => void;
  /** The daemon's figure for the last turn that carried attachments. */
  sentTokens: TurnTokenEstimate | undefined;
}

export function AttachmentChips(props: AttachmentChipsProps): JSX.Element | null {
  const [expanded, setExpanded] = useState<string | undefined>();
  if (props.attachments.length === 0 && props.sentTokens === undefined) return null;
  const estimate = estimateAttachments(props.attachments);
  const estimateTitle = estimate.partial ? `${ESTIMATE_TITLE}${FLOOR_TITLE}` : ESTIMATE_TITLE;
  return (
    <div className="attachment-bar">
      {props.attachments.length > 0 && (
        <>
          <ul className="attachment-chips" aria-label="Attachments">
            {props.attachments.map((pending) => {
              const isExpanded = expanded === pending.id;
              return (
                <li key={pending.id} className="attachment-chip">
                  <div className="attachment-chip-row">
                    {pending.previewUrl !== undefined && (
                      <img
                        className="attachment-thumb"
                        src={pending.previewUrl}
                        alt={`Preview of ${pending.label}`}
                      />
                    )}
                    <span className="attachment-chip-text">
                      <span className="attachment-chip-label">{pending.label}</span>
                      <span className="attachment-chip-detail">{chipDetail(pending)}</span>
                    </span>
                    {pending.previewUrl !== undefined && (
                      <button
                        type="button"
                        className="attachment-expand"
                        aria-expanded={isExpanded}
                        aria-label={`${isExpanded ? COLLAPSE_LABEL : EXPAND_LABEL}: ${pending.label}`}
                        title={isExpanded ? COLLAPSE_LABEL : EXPAND_LABEL}
                        onClick={() => setExpanded(isExpanded ? undefined : pending.id)}
                      >
                        {isExpanded ? '▾' : '▸'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="attachment-remove"
                      aria-label={`Remove attachment: ${pending.label}`}
                      onClick={() => props.onRemove(pending.id)}
                    >
                      ✕
                    </button>
                  </div>
                  {isExpanded && pending.previewUrl !== undefined && (
                    <img
                      className="attachment-preview"
                      src={pending.previewUrl}
                      alt={`Attachment ${pending.label}`}
                    />
                  )}
                </li>
              );
            })}
          </ul>
          <span className="attachment-estimate" title={estimateTitle} aria-label={estimateTitle}>
            {attachedEstimateText(estimate)}
          </span>
        </>
      )}
      {props.sentTokens !== undefined && (
        <span
          className="attachment-sent"
          title={SENT_ESTIMATE_TITLE}
          aria-label={SENT_ESTIMATE_TITLE}
        >
          {sentEstimateText(props.sentTokens)}
        </span>
      )}
    </div>
  );
}
