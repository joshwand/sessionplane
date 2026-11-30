import type { SettingsProfileFields } from '@sessionplane/session-view';

type Props = {
  fields: SettingsProfileFields;
  localFields: SettingsProfileFields;
  disabled: boolean;
  preset: boolean;
  resetFields: (keyof SettingsProfileFields)[];
  onChange: <K extends keyof SettingsProfileFields>(key: K, value: NonNullable<SettingsProfileFields[K]>) => void;
  onReset: (key: keyof SettingsProfileFields) => void;
};

/** Advanced edits share the enclosing profile's save, conflict and discard lifecycle. */
export function AdvancedProfileFields({ fields, localFields, disabled, preset, resetFields, onChange, onReset }: Props): JSX.Element {
  const resetting = (key: keyof SettingsProfileFields) => resetFields.includes(key);
  const reset = (key: keyof SettingsProfileFields, label: string) => <div className="actions"><button type="button" disabled={disabled || (localFields[key] === undefined && !resetting(key))} onClick={() => onReset(key)}>{resetting(key) ? `Undo ${label.toLowerCase()}` : label}</button>{resetting(key) && <span className="muted">Reset on save; inherited or built-in values will apply.</span>}</div>;
  const source = (key: keyof SettingsProfileFields) => <p className="muted">{localFields[key] !== undefined ? 'Override in this scope.' : 'Inherited or default value. Editing creates an override here.'}</p>;
  const catalog = fields.catalog ?? [];
  return <details className="advanced advanced-profile"><summary>Advanced</summary>
    <fieldset className="settings-group" disabled={disabled || resetting('harnessBaseUrl')}><legend>Per-agent endpoints</legend>
      {source('harnessBaseUrl')}
      <p className="muted">Blank unconfigured endpoints use the main endpoint. Reset removes all endpoint overrides in this scope.</p>
      <div className="field-grid">{(['claude', 'codex'] as const).map((agent) => <label className="field" key={agent}>{agent === 'claude' ? 'Claude endpoint override' : 'Codex endpoint override'}<input type="url" value={fields.harnessBaseUrl?.[agent] ?? ''} placeholder={fields.baseUrl} onChange={(event) => onChange('harnessBaseUrl', { ...fields.harnessBaseUrl, [agent]: event.target.value })} /></label>)}</div>
    </fieldset>{reset('harnessBaseUrl', 'Reset endpoint overrides')}
    <fieldset className="settings-group" disabled={disabled || resetting('anthropicCredentialVar')}><legend>Anthropic credentials</legend>{source('anthropicCredentialVar')}
      <label className="field">Anthropic credential variable<select value={fields.anthropicCredentialVar ?? ''} onChange={(event) => onChange('anthropicCredentialVar', event.target.value as NonNullable<SettingsProfileFields['anthropicCredentialVar']>)}><option value="" disabled>Default (ANTHROPIC_AUTH_TOKEN)</option><option>ANTHROPIC_AUTH_TOKEN</option><option>ANTHROPIC_API_KEY</option></select></label>
      <p className="muted">Used for Claude when the credential environment variable is not set and authentication is required.</p>
    </fieldset>{reset('anthropicCredentialVar', 'Reset Anthropic credential variable')}
    <fieldset className="settings-group" disabled={disabled || resetting('modelDiscovery')}><legend>Model discovery</legend>{source('modelDiscovery')}
      <label className="field checkbox-field"><input type="checkbox" checked={fields.modelDiscovery !== undefined} onChange={(event) => { if (event.target.checked) onChange('modelDiscovery', { kind: 'openai-compatible' }); else onReset('modelDiscovery'); }} /> OpenAI-compatible discovery</label>
      {fields.modelDiscovery !== undefined && <label className="field">Discovery URL (optional)<input type="url" value={fields.modelDiscovery.url ?? ''} placeholder="Derived from endpoint" onChange={(event) => { const { url: _url, ...rest } = fields.modelDiscovery!; onChange('modelDiscovery', event.target.value ? { ...rest, url: event.target.value } : rest); }} /></label>}
      <p className="muted">Explicit opt-in for compatible endpoints. Reset removes this scope's configuration and may reveal inherited discovery. Clearing the URL may reveal an inherited URL.</p>
    </fieldset>{reset('modelDiscovery', 'Reset discovery configuration')}
    <fieldset className="settings-group" disabled={disabled || resetting('catalog')}><legend>Catalog entries</legend>{source('catalog')}
      {preset && <p className="muted">Built-in catalog entries remain available. Removing one here removes its configured override; reset restores the built-in catalog plus inherited overrides.</p>}
      <p className="muted">IDs and canonical mappings must each be unique. Canonical mappings connect equivalent models across providers and only change when you edit them. Removing a selected model requires choosing its replacement.</p>
      {catalog.map((entry, index) => <div className="advanced-catalog-entry" key={index}>
        <label className="field">Model ID {index + 1}<input value={entry.id} onChange={(event) => onChange('catalog', catalog.map((item, i) => i === index ? { ...item, id: event.target.value } : item))} /></label>
        <label className="field">Display name {index + 1}<input value={entry.displayName ?? ''} onChange={(event) => onChange('catalog', catalog.map((item, i) => { if (i !== index) return item; const { displayName: _name, ...rest } = item; return event.target.value ? { ...rest, displayName: event.target.value } : rest; }))} /></label>
        <label className="field">Canonical mapping {index + 1}<input value={entry.canonical} onChange={(event) => onChange('catalog', catalog.map((item, i) => i === index ? { ...item, canonical: event.target.value } : item))} /></label>
        <button type="button" onClick={() => onChange('catalog', catalog.filter((_, i) => i !== index))}>Remove model {index + 1}</button>
      </div>)}
      <button type="button" onClick={() => onChange('catalog', [...catalog, { id: '', canonical: '' }])}>Add catalog entry</button>
    </fieldset>{reset('catalog', 'Reset catalog override')}
  </details>;
}
