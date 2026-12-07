// The composer footer's two control groups, rendered into the composer shell
// by App: the model and permission-mode pickers at the left edge, and the live
// readouts (context meter, spend) with the settings toggle at the right, ahead
// of the submit button.
// Selection state is optimistic — the host echoes the permission mode and the
// daemon broadcasts model/context truth via session updates, which re-sync the
// controls.

import { useEffect, useMemo, useState } from 'react';

import {
  MODEL_PICKER_SHORTLIST_THRESHOLD,
  PERMISSION_MODE_CHOICES,
  isPermissionMode,
  type CopilotSessionUsage,
  type ModelShortlist,
  type Session,
} from '@sessionplane/protocol';

import type { ComposerProfileOption, ModelChoice } from './bridge.js';
import { ModelCombobox, type ModelComboboxItem } from './ModelCombobox.js';

// The context readout's own formatting lives in context-meter.ts, which the
// sidebar row model also reads; re-exported here so the callers that have
// always imported it from this file keep working.
import { contextMeterText } from './context-meter.js';
export { contextMeterText, formatTokens } from './context-meter.js';

/**
 * Hover text naming the pickers. Their <label> elements are still in the DOM
 * for the accessible name, but the footer is one non-wrapping row and the
 * words did not fit, so a sighted user has only the control's own text
 * ("fable-5", "Default") to go on and no clue what it selects.
 */
const MODEL_PICKER_TITLE = 'Model for the next turn';
const MODEL_PICKER_LABEL = 'Model';
const PERMISSION_PICKER_LABEL = 'Permission mode';
/**
 * A profile switch cannot apply to the running turn the way a model change
 * can: base URL and credential are process environment, so the runner has to
 * be stopped and reattached (and resumed first, if it is not already live).
 * The picker carries this explanation always, rather than only while it
 * happens to be disabled, matching how the model and permission pickers
 * state what they do rather than why they are enabled.
 */
const PROFILE_PICKER_TITLE =
  'Provider profile for this session — switching stops and restarts the session runner, so it is only available while no turn is in flight';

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
  'At least this much — spend SessionPlane watched since it attached to this session. ' +
  'Transcripts carry no cost, so turns run from a terminal, or before SessionPlane ' +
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
  /** Starred and recent model IDs; undefined until the host sends one (stars and the shortlist view stay off). */
  shortlist?: ModelShortlist | undefined;
  onToggleStar?: (modelId: string, starred: boolean) => void;
  /**
   * Undefined until the host's `profiles` message arrives for this session —
   * distinct from an empty/unprofiled-only list, which is a real answer that
   * hides the picker rather than disabling it for want of data.
   */
  profiles: ComposerProfileOption[] | undefined;
  currentProfileId: string | null;
  onSetPermissionMode: (mode: string) => void;
  onSetModel: (model: string) => void;
  onSetProfile: (profileId: string | null) => void;
}

export interface ComposerReadoutsProps {
  session: Session | undefined;
  /** Whether the settings panel is currently open. */
  settingsOpen: boolean;
  onToggleSettings: () => void;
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

/** Credits are shown to one decimal below this value and as whole numbers at or above it. */
const CREDITS_WHOLE_FROM = 100;
const CREDITS_DECIMALS = 1;
const CREDITS_SEPARATOR = ' · ';
const CREDITS_UNIT = 'credits';
const TOKEN_FORMAT = new Intl.NumberFormat('en-US');

/**
 * GitHub Copilot usage the daemon summed for the session, when it reports any.
 * Like the cost it arrives as untyped JSON, so the numeric fields are checked at
 * runtime; a malformed object reads as absent.
 */
export function readCopilotUsage(session: Session | undefined): CopilotSessionUsage | undefined {
  const value: unknown = session?.copilotUsage;
  if (typeof value !== 'object' || value === null) return undefined;
  const usage = value as Record<string, unknown>;
  const fields = ['credits', 'requests', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheCreationTokens'] as const;
  for (const field of fields) {
    const n = usage[field];
    if (typeof n !== 'number' || !Number.isFinite(n)) return undefined;
  }
  return value as CopilotSessionUsage;
}

/** "3.8 credits" under 100 credits, "1234 credits" from 100 up. */
export function creditsText(credits: number): string {
  const amount = credits >= CREDITS_WHOLE_FROM ? Math.round(credits).toString() : credits.toFixed(CREDITS_DECIMALS);
  return `${amount} ${CREDITS_UNIT}`;
}

/** Credits readout placed after the spend chip: " · 3.8 credits". */
export function creditsChipText(usage: CopilotSessionUsage): string {
  return `${CREDITS_SEPARATOR}${creditsText(usage.credits)}`;
}

/** Hover text listing the requests and token counts behind the credits readout. */
export function copilotUsageTitle(usage: CopilotSessionUsage): string {
  const tokens = (n: number): string => TOKEN_FORMAT.format(n);
  return [
    `GitHub Copilot usage: ${creditsText(usage.credits)}`,
    `Requests: ${tokens(usage.requests)}`,
    `Input tokens: ${tokens(usage.inputTokens)}`,
    `Output tokens: ${tokens(usage.outputTokens)}`,
    `Cache-read tokens: ${tokens(usage.cacheReadTokens)}`,
    `Cache-creation tokens: ${tokens(usage.cacheCreationTokens)}`,
  ].join('\n');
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

  const comboboxItems: ModelComboboxItem[] = options.map((m) => ({
    id: m.value,
    displayName: m.displayName,
    ...(m.description !== undefined ? { description: m.description } : {}),
    ...(m.contextLength !== undefined ? { contextLength: m.contextLength } : {}),
    ...(m.pricing !== undefined ? { pricing: m.pricing } : {}),
    ...(m.unavailable !== undefined ? { unavailable: m.unavailable } : {}),
  }));

  const shortlist = props.shortlist;
  const catalogSize = comboboxItems.length;
  const shortlistIds = useMemo(
    () => shortlist !== undefined && catalogSize > MODEL_PICKER_SHORTLIST_THRESHOLD
      ? [...new Set([...(current !== undefined && current !== '' ? [current] : []), ...shortlist.starred, ...shortlist.recents])]
      : undefined,
    [shortlist, catalogSize, current],
  );

  // Optimistic profile selection, re-synced whenever a new `profiles` message
  // arrives — including one that re-sends the prior current id, which is how
  // a refused or failed switch reverts the control.
  const [profileId, setProfileId] = useState<string | null>(props.currentProfileId);
  useEffect(() => {
    setProfileId(props.currentProfileId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.profiles, props.currentProfileId]);

  const profileOptions = props.profiles ?? [];
  // Real profiles, excluding the always-present unprofiled (CLI-auth) row.
  // Shown only once at least one exists — a picker offering nothing but the
  // state every session was already in before profiles existed is not worth
  // the toolbar space it would take from the model and permission pickers.
  const hasRealProfiles = profileOptions.some((p) => p.id !== null);
  const profilesLoaded = props.profiles !== undefined;
  // A switch has to stop and reattach the runner, so it is unsafe only while a
  // turn is actually in flight ('running' or 'needs-input'). 'idle', 'done'
  // and 'error' all have no live turn to interrupt — 'error' in particular is
  // a main reason to switch, since it can mean an auth or quota failure on
  // the current profile. 'unknown' stays disabled too: it can mean an
  // external CLI, not SessionPlane, owns the session (see TASK-96.6), so we do not
  // know it is safe to stop and reattach the runner.
  const sessionStatus = props.session?.status;
  const turnInFlight = sessionStatus === 'running' || sessionStatus === 'needs-input';
  const profileDisabled =
    props.session === undefined || !profilesLoaded || turnInFlight || sessionStatus === 'unknown';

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
      <ModelCombobox
        id="model-select"
        variant="toolbar"
        label={MODEL_PICKER_LABEL}
        title={MODEL_PICKER_TITLE}
        placement="above"
        items={comboboxItems}
        value={current ?? ''}
        {...(shortlist !== undefined && props.onToggleStar !== undefined ? { starred: shortlist.starred, onToggleStar: props.onToggleStar } : {})}
        {...(shortlistIds !== undefined ? { shortlistIds } : {})}
        disabled={props.session === undefined || options.length === 0}
        onSelect={(id) => {
          setModel(id);
          props.onSetModel(id);
        }}
      />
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
      {hasRealProfiles && (
        <>
          <label className="picker-label" htmlFor="profile-select">
            Provider profile
          </label>
          <select
            id="profile-select"
            title={PROFILE_PICKER_TITLE}
            value={profileId ?? ''}
            disabled={profileDisabled}
            onChange={(e) => {
              const next = e.target.value === '' ? null : e.target.value;
              setProfileId(next);
              props.onSetProfile(next);
            }}
          >
            {profileOptions.map((p) => (
              <option
                key={p.id ?? ''}
                value={p.id ?? ''}
                disabled={p.unavailableReason !== undefined}
                title={[p.detail, p.unavailableReason].filter((s) => s !== undefined).join(' — ') || undefined}
              >
                {p.label}
              </option>
            ))}
          </select>
        </>
      )}
    </div>
  );
}

export function ComposerReadouts(props: ComposerReadoutsProps): JSX.Element {
  const costUsd = readCostUsd(props.session);
  const copilotUsage = readCopilotUsage(props.session);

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
      {copilotUsage !== undefined && (
        <span className="credits-meter" title={copilotUsageTitle(copilotUsage)}>
          {costUsd !== undefined ? creditsChipText(copilotUsage) : creditsText(copilotUsage.credits)}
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
