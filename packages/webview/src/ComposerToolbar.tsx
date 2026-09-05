// The composer footer's two control groups, rendered into the composer shell
// by App: the model and permission-mode pickers at the left edge, and the live
// readouts (context meter, spend) with the settings toggle at the right, ahead
// of the submit button.
// Selection state is optimistic — the host echoes the permission mode and the
// daemon broadcasts model/context truth via session updates, which re-sync the
// controls.

import { useEffect, useState } from 'react';

import {
  PERMISSION_MODE_CHOICES,
  isPermissionMode,
  type ContextUsage,
  type Session,
} from '@vsagent/protocol';

import type { ModelChoice } from './bridge.js';

/** Token counts at or above this render in thousands ("12k"). */
const TOKENS_PER_KILOTOKEN = 1000;
/** Ratio-to-percentage multiplier for the meter; also the displayed ceiling. */
const PERCENT_SCALE = 100;

/**
 * Hover text naming the pickers. Their <label> elements are still in the DOM
 * for the accessible name, but the footer is one non-wrapping row and the
 * words did not fit, so a sighted user has only the control's own text
 * ("fable-5", "Default") to go on and no clue what it selects.
 */
const MODEL_PICKER_TITLE = 'Model for the next turn';
const PERMISSION_PICKER_LABEL = 'Permission mode';

/** Joins the mode name to the active mode's own description, when it has one. */
export function permissionPickerTitle(description: string | undefined): string {
  return description === undefined
    ? PERMISSION_PICKER_LABEL
    : `${PERMISSION_PICKER_LABEL} — ${description}`;
}

/** Gear glyph on the settings-panel toggle. */
const SETTINGS_TOGGLE_GLYPH = '⚙';

/** Decimal places on the spend readout. */
const SPEND_DECIMALS = 2;

/**
 * Suffix marking the spend readout as a lower bound. The footer is a single
 * non-wrapping 11px row that already carries two pickers and the context meter,
 * so the always-visible qualifier has to be a glyph rather than a word; the
 * full sentence lives in the hover title, which the dotted underline advertises.
 */
const SPEND_FLOOR_SUFFIX = '+';

/** Hover text for the spend readout, spelling out what the number is not. */
export const SPEND_TITLE =
  'At least this much — spend vsagent watched since it attached to this session. ' +
  'Transcripts carry no cost, so turns run from a terminal, or before vsagent ' +
  'attached, are not counted. Not the session total.';

/**
 * The one mode that turns every permission check off. It gets a marked label
 * and a marked control because an option list gives no other signal that one
 * row is not like the others, and picking it is not recoverable by noticing
 * afterwards.
 */
const UNCHECKED_PERMISSION_MODE = 'bypassPermissions';
/** Marker on the label of the mode that runs without permission checks. */
const DANGER_MARKER = '⚠';

/**
 * A mode this build does not know can only have come from the session record —
 * this picker cannot set one — so the option says where it came from rather
 * than presenting it as a choice someone made here.
 */
const UNRECOGNIZED_MODE_SUFFIX = ' (unrecognized)';
const UNRECOGNIZED_MODE_DESCRIPTION =
  'Recorded by another Claude Code version and kept as written. ' +
  'Choosing any other mode replaces it.';

interface ModeOption {
  value: string;
  label: string;
  description: string;
}

export interface ComposerPickersProps {
  session: Session | undefined;
  permissionMode: string;
  models: ModelChoice[];
  onSetPermissionMode: (mode: string) => void;
  onSetModel: (model: string) => void;
}

export interface ComposerReadoutsProps {
  session: Session | undefined;
  /** Whether the settings panel is currently open. */
  settingsOpen: boolean;
  onToggleSettings: () => void;
}

export function formatTokens(tokens: number): string {
  if (tokens >= TOKENS_PER_KILOTOKEN) {
    return `${Math.round(tokens / TOKENS_PER_KILOTOKEN)}k`;
  }
  return String(tokens);
}

/** "12k / 200k · 6%", or "12k tokens" when the window size is unknown. */
export function contextMeterText(usage: ContextUsage): string {
  if (usage.maxTokens === undefined || usage.maxTokens <= 0) {
    return `${formatTokens(usage.usedTokens)} tokens`;
  }
  const percentage = Math.min(
    PERCENT_SCALE,
    Math.round((usage.usedTokens / usage.maxTokens) * PERCENT_SCALE),
  );
  return `${formatTokens(usage.usedTokens)} / ${formatTokens(usage.maxTokens)} · ${percentage}%`;
}

/**
 * Spend this daemon watched, when it reports any. Absent is the normal case,
 * not the edge case: transcripts carry no cost data, so every session that
 * predates the daemon's watch sends nothing and renders nothing rather than a
 * placeholder number. The value still arrives as untyped JSON over postMessage,
 * so the declared type is checked at runtime rather than trusted.
 */
export function readCostUsd(session: Session | undefined): number | undefined {
  if (session?.provider === 'codex') return undefined;
  const value: unknown = session?.costUsd;
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * "$0.05+" — a floor on the session's lifetime cost, never a total, so the
 * readout always carries the suffix that says so.
 */
export function spendText(costUsd: number): string {
  return `$${costUsd.toFixed(SPEND_DECIMALS)}${SPEND_FLOOR_SUFFIX}`;
}

/**
 * The modes to offer, given whatever mode the session currently reports. The
 * supported set comes from the protocol so every client names the modes the
 * same way; a mode outside it is kept and labelled rather than narrowed away,
 * because a transcript from a different Claude Code version can name one this
 * build has never heard of and dropping it would silently misreport the
 * session.
 */
export function modeOptionsFor(permissionMode: string): ModeOption[] {
  const options: ModeOption[] = PERMISSION_MODE_CHOICES.map((choice) => ({
    value: choice.value,
    label:
      choice.value === UNCHECKED_PERMISSION_MODE
        ? `${DANGER_MARKER} ${choice.label}`
        : choice.label,
    description: choice.description,
  }));
  if (permissionMode.length === 0 || isPermissionMode(permissionMode)) return options;
  return [
    {
      value: permissionMode,
      label: `${permissionMode}${UNRECOGNIZED_MODE_SUFFIX}`,
      description: UNRECOGNIZED_MODE_DESCRIPTION,
    },
    ...options,
  ];
}

export function ComposerPickers(props: ComposerPickersProps): JSX.Element {
  // Optimistic model selection, re-synced whenever the session reports a model.
  const [model, setModel] = useState<string | undefined>(props.session?.model);
  useEffect(() => {
    if (props.session?.model !== undefined) setModel(props.session.model);
  }, [props.session?.model]);

  const current = model ?? props.session?.model;
  // The daemon's list may be empty (no runner reachable) or may not contain
  // the session's recorded model id; the current model always stays pickable.
  const options: ModelChoice[] = [...props.models];
  if (current !== undefined && !options.some((m) => m.value === current)) {
    options.unshift({ value: current, displayName: current });
  }

  const codexDescriptions: Record<string, string> = {
    default: 'Prompt for untrusted actions; workspace-write sandbox',
    auto: 'Codex automatically reviews approval requests; workspace-write sandbox',
    acceptEdits: 'Workspace writes allowed; prompt for sandbox escalation',
    plan: 'Read-only sandbox; no approvals',
    dontAsk: 'Workspace-write sandbox; no approvals',
    bypassPermissions: 'No sandbox or approval checks',
  };
  const modeOptions = modeOptionsFor(props.permissionMode).map((option) => props.session?.provider === 'codex'
    ? { ...option, description: codexDescriptions[option.value] ?? 'Recorded Codex permission mode' }
    : option);
  // Option titles are the natural home for the descriptions, but a native
  // popup does not show them on every platform, so the control itself always
  // carries the active mode's description.
  const activeMode = modeOptions.find((m) => m.value === props.permissionMode);
  const unchecked = props.permissionMode === UNCHECKED_PERMISSION_MODE;

  return (
    <div className="toolbar-pickers">
      <label className="picker-label" htmlFor="model-select">
        Model
      </label>
      <select
        id="model-select"
        title={MODEL_PICKER_TITLE}
        value={current ?? ''}
        disabled={props.session === undefined || options.length === 0}
        onChange={(e) => {
          setModel(e.target.value);
          props.onSetModel(e.target.value);
        }}
      >
        {options.map((m) => (
          <option key={m.value} value={m.value} title={m.description}>
            {m.displayName}
          </option>
        ))}
      </select>
      <label className="picker-label" htmlFor="permission-mode">
        Permissions
      </label>
      <select
        id="permission-mode"
        className={unchecked ? 'unchecked-mode' : undefined}
        value={props.permissionMode}
        title={permissionPickerTitle(activeMode?.description)}
        disabled={props.session === undefined}
        onChange={(e) => props.onSetPermissionMode(e.target.value)}
      >
        {modeOptions.map((m) => (
          <option key={m.value} value={m.value} title={m.description}>
            {m.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function ComposerReadouts(props: ComposerReadoutsProps): JSX.Element {
  const costUsd = readCostUsd(props.session);

  return (
    <div className="toolbar-readouts">
      {props.session?.contextUsage !== undefined && (
        <span className="context-meter">{contextMeterText(props.session.contextUsage)}</span>
      )}
      {costUsd !== undefined && (
        <span className="spend-meter" title={SPEND_TITLE} aria-label={SPEND_TITLE}>
          {spendText(costUsd)}
        </span>
      )}
      <button
        type="button"
        className="settings-toggle"
        aria-label="Session config"
        aria-expanded={props.settingsOpen}
        title="Session config"
        disabled={props.session === undefined}
        onClick={props.onToggleSettings}
      >
        {SETTINGS_TOGGLE_GLYPH}
      </button>
    </div>
  );
}
