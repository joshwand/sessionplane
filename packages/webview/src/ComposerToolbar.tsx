// Toolbar row above the composer: the model and permission-mode pickers on the
// left, then the live readouts (context meter, spend) and the settings toggle
// pushed to the right edge.
// Selection state is optimistic — the host echoes the permission mode and the
// daemon broadcasts model/context truth via session updates, which re-sync the
// controls.

import { useEffect, useState } from 'react';

import type { ContextUsage, Session } from '@vsagent/protocol';

import type { ModelChoice } from './bridge.js';

/** Token counts at or above this render in thousands ("12k"). */
const TOKENS_PER_KILOTOKEN = 1000;
/** Ratio-to-percentage multiplier for the meter; also the displayed ceiling. */
const PERCENT_SCALE = 100;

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
const SPEND_TITLE =
  'At least this much — spend vsagent watched since it attached to this session. ' +
  'Transcripts carry no cost, so turns run from a terminal, or before vsagent ' +
  'attached, are not counted. Not the session total.';

/** The permission modes the picker always offers. */
const STANDARD_PERMISSION_MODES: { value: string; label: string }[] = [
  { value: 'default', label: 'default (ask)' },
  { value: 'acceptEdits', label: 'accept edits' },
  { value: 'plan', label: 'plan' },
  { value: 'bypassPermissions', label: 'bypass permissions' },
];

export interface ComposerToolbarProps {
  session: Session | undefined;
  permissionMode: string;
  models: ModelChoice[];
  onSetPermissionMode: (mode: string) => void;
  onSetModel: (model: string) => void;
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

export function ComposerToolbar(props: ComposerToolbarProps): JSX.Element {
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

  // Sessions can carry modes beyond the standard four (e.g. 'auto' from a
  // transcript); the current mode always gets an option so the select shows it.
  const modeOptions = [...STANDARD_PERMISSION_MODES];
  if (
    props.permissionMode.length > 0 &&
    !modeOptions.some((m) => m.value === props.permissionMode)
  ) {
    modeOptions.unshift({ value: props.permissionMode, label: props.permissionMode });
  }

  const costUsd = readCostUsd(props.session);

  return (
    <div className="composer-toolbar">
      <div className="toolbar-pickers">
        <label htmlFor="model-select">Model</label>
        <select
          id="model-select"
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
        <label htmlFor="permission-mode">Permissions</label>
        <select
          id="permission-mode"
          value={props.permissionMode}
          disabled={props.session === undefined}
          onChange={(e) => props.onSetPermissionMode(e.target.value)}
        >
          {modeOptions.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
      </div>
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
    </div>
  );
}
