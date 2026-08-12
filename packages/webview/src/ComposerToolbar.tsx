// Toolbar row above the composer: permission-mode picker, model picker, a
// context-usage meter, and a toggle for the read-only settings panel.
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

  return (
    <div className="composer-toolbar">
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
      {props.session?.contextUsage !== undefined && (
        <span className="context-meter">{contextMeterText(props.session.contextUsage)}</span>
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
