// Read-only view of the settings a session runs under: the on-disk chain with
// a badge naming the tier each value came from, plus the session's recorded
// model and permission facts. Nothing here is editable; the toolbar pickers remain
// the only way to change model or permission mode.

import type { SettingsEntry, SettingsOverrides } from './bridge.js';

/** Short badge text per settings tier, in precedence order low to high. */
const SOURCE_LABELS: Record<SettingsEntry['source'], string> = {
  user: 'user',
  project: 'project',
  local: 'local',
  flag: 'flag',
  managed: 'managed',
};

/** The panel reads disk at open time; a running turn may hold older values. */
const STALENESS_NOTE = 'Read from disk now — a running turn may have loaded older values.';

export interface SettingsPanelProps {
  applicable?: boolean;
  cwd: string | undefined;
  entries: SettingsEntry[];
  overrides: SettingsOverrides;
  loading: boolean;
  /** Provider-specific reason when the settings chain does not apply. */
  reason?: string | undefined;
  /** Set when the last fetch failed; takes over the chain area from the loading/empty states. */
  error?: string | undefined;
}

/** Render a curated value compactly; objects and arrays as JSON. */
export function formatValue(value: unknown): string {
  if (typeof value === 'string') return value;
  return JSON.stringify(value) ?? String(value);
}

export function SettingsPanel(props: SettingsPanelProps): JSX.Element {
  if (props.applicable === false) {
    return <div className="settings-panel">{props.reason ?? 'Settings inspection is unavailable for this session.'}</div>;
  }
  const overrideRows: { label: string; value: string }[] = [];
  if (props.overrides.model !== undefined) {
    overrideRows.push({ label: 'model', value: props.overrides.model });
  }
  if (props.overrides.permissionMode !== undefined) {
    overrideRows.push({ label: 'permission mode', value: props.overrides.permissionMode });
  }

  return (
    <div className="settings-panel">
      {props.cwd !== undefined && (
        <div className="settings-cwd" title={props.cwd}>
          {props.cwd}
        </div>
      )}
      {overrideRows.length > 0 && (
        <div className="settings-group">
          <div className="settings-group-title">Session settings</div>
          {overrideRows.map((row) => (
            <div className="settings-row" key={row.label}>
              <span className="settings-key">{row.label}</span>
              <span className="settings-value">{row.value}</span>
              <span className="settings-source settings-source-override">session</span>
            </div>
          ))}
        </div>
      )}
      <div className="settings-group">
        <div className="settings-group-title">Settings chain</div>
        {props.error !== undefined ? (
          <div className="settings-error">{props.error}</div>
        ) : props.loading ? (
          <div className="settings-empty">Reading settings…</div>
        ) : props.entries.length === 0 ? (
          <div className="settings-empty">No settings resolved for this directory.</div>
        ) : (
          props.entries.map((entry, index) => (
            <div className="settings-row" key={`${entry.key}-${entry.source}-${index}`}>
              <span className="settings-key">{entry.key}</span>
              <span className="settings-value">{formatValue(entry.value)}</span>
              <span
                className={`settings-source settings-source-${entry.source}`}
                title={entry.path}
              >
                {SOURCE_LABELS[entry.source]}
              </span>
            </div>
          ))
        )}
      </div>
      <div className="settings-note">{STALENESS_NOTE}</div>
    </div>
  );
}
