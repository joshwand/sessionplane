import { useEffect, useState, type ReactNode } from 'react';
import { PERMISSION_MODES, type AgentProvider } from '@sessionplane/protocol';
import type { SettingsDefaultKey, SettingsScopedValue, SettingsSnapshot, SettingsViewMessage } from '@sessionplane/session-view';

import { ModelPicker } from './ModelPicker.js';
import { useSettingsModels } from './useSettingsModels.js';

type DefaultMutation = Extract<SettingsViewMessage, { type: 'saveDefault' | 'resetDefault' }>;
interface Props {
  snapshot: SettingsSnapshot;
  baseline: string;
  catalogGeneration?: number;
  busy: boolean;
  stale: boolean;
  disabledProfileIds?: readonly string[];
  requestId(): string;
  onSend(message: DefaultMutation): void;
  onDirtyChange(dirty: boolean): void;
}
interface Draft { key: SettingsDefaultKey; value: string | string[] }

function same(a: unknown, b: unknown): boolean { return JSON.stringify(a) === JSON.stringify(b); }
function sourceName(value: SettingsScopedValue<unknown>): string {
  if (value.localValue !== undefined) return 'Configured in this scope.';
  const source = value.sourceScope;
  return source === undefined ? 'Inherited from built-in defaults.' : `Inherited from ${source.kind === 'folder' ? `Folder: ${source.uri}` : source.kind === 'user' ? 'User' : 'Workspace'}.`;
}
function display(value: unknown): string { return Array.isArray(value) ? value.join(', ') || 'None' : value === '' ? 'CLI default' : String(value); }

/** Only one setting is edited at a time, so a save cannot discard another draft. */
export function SessionDefaults(props: Props): JSX.Element {
  const [draft, setDraft] = useState<Draft>();
  const defaults = props.snapshot.defaults;
  const disabled = props.disabledProfileIds ?? [];
  const generation = `${props.baseline}:${props.catalogGeneration ?? 0}`;
  const claudeModels = useSettingsModels(props.snapshot.scope, generation, defaults ? { provider: 'claude' } : undefined);
  const codexModels = useSettingsModels(props.snapshot.scope, generation, defaults ? { provider: 'codex' } : undefined);
  const clear = (): void => { setDraft(undefined); props.onDirtyChange(false); };
  useEffect(() => { setDraft(undefined); props.onDirtyChange(false); }, [props.baseline, props.onDirtyChange]);
  useEffect(() => () => props.onDirtyChange(false), [props.onDirtyChange]);
  if (defaults === undefined) return <p className="muted">Session defaults are unavailable. Reload the settings panel after updating the extension.</p>;

  const valueFor = <T extends string | string[]>(key: SettingsDefaultKey, value: SettingsScopedValue<T>): T => draft?.key === key ? draft.value as T : value.value;
  const change = (key: SettingsDefaultKey, value: string | string[], original: unknown): void => {
    const next = same(value, original) ? undefined : { key, value };
    setDraft(next); props.onDirtyChange(next !== undefined);
  };
  const locked = (key: SettingsDefaultKey, value: SettingsScopedValue<unknown>): boolean => props.busy || props.stale || !value.supported || (draft !== undefined && draft.key !== key);
  const controls = (key: SettingsDefaultKey, value: SettingsScopedValue<unknown>): ReactNode => <>
    <p className="muted default-source">{sourceName(value)} {value.localValue !== undefined && `Reset inherits: ${display(value.inheritedValue)}.`}</p>
    {!value.supported && <p className="muted">This setting is not available at Folder scope. Select User or Workspace.</p>}
    {value.error !== undefined && <p className="settings-error" role="alert">{value.error}</p>}
    <div className="actions default-actions">
      {draft?.key === key && <><button className="primary" disabled={props.busy || props.stale} onClick={() => props.onSend({ type: 'saveDefault', requestId: props.requestId(), scope: props.snapshot.scope, key, value: draft.value, baseline: props.baseline })}>Save</button><button disabled={props.busy} onClick={clear}>Discard</button><span className="dirty">Unsaved changes</span></>}
      {value.localValue !== undefined && <button className="quiet-action" disabled={props.busy || props.stale || !value.supported || draft !== undefined} onClick={() => props.onSend({ type: 'resetDefault', requestId: props.requestId(), scope: props.snapshot.scope, key, baseline: props.baseline })}>Reset to inherited</button>}
    </div>
  </>;
  const profileName = (id: string, agent: AgentProvider): string => {
    const profile = props.snapshot.profiles.find(item => item.id === id);
    const label = profile?.fields.displayName ?? id;
    if (profile === undefined) return `${id} (missing)`;
    if (disabled.includes(id)) return `${label} (disabled on this machine)`;
    if (!profile.fields.harnesses?.includes(agent)) return `${label} (unavailable for ${agent})`;
    return label;
  };

  return <section className="session-defaults">
    <p className="muted">Defaults apply when starting a session. Running sessions keep their current settings.</p>
    {(['claude', 'codex'] as const).map(agent => {
      const label = agent === 'claude' ? 'Claude' : 'Codex';
      const values = defaults[agent];
      const primaryKey = `${agent}.primaryProfile` as const;
      const modelKey = `${agent}.defaultModel` as const;
      const fallbackKey = `${agent}.fallbackProfiles` as const;
      const primary = valueFor(primaryKey, values.primaryProfile);
      const fallbacks = valueFor(fallbackKey, values.fallbackProfiles);
      const eligible = props.snapshot.profiles.filter(profile => profile.fields.harnesses?.includes(agent) && !disabled.includes(profile.id));
      const primaryUnavailable = primary !== '' && !eligible.some(profile => profile.id === primary);
      const setFallbacks = (next: string[]): void => change(fallbackKey, next, values.fallbackProfiles.value);
      const move = (index: number, delta: number): void => { const next = [...fallbacks]; const target = index + delta; [next[index], next[target]] = [next[target]!, next[index]!]; setFallbacks(next); };
      return <section className="settings-group" key={agent} aria-labelledby={`${agent}-defaults`}>
        <h3 id={`${agent}-defaults`} className="settings-group-title">{label}</h3>
        <section className="default-setting" aria-label={`${label} primary provider setting`}>
          <label className="field">{label} primary provider<select value={primary} disabled={locked(primaryKey, values.primaryProfile)} onChange={event => change(primaryKey, event.target.value, values.primaryProfile.value)}>
            <option value="">CLI authentication</option>
            {primaryUnavailable && <option value={primary} disabled>{profileName(primary, agent)}</option>}
            {eligible.map(profile => <option key={profile.id} value={profile.id}>{profile.fields.displayName ?? profile.id}</option>)}
          </select></label>
          {primaryUnavailable && <p className="settings-error">This saved provider is unavailable. Re-enable it or explicitly choose a replacement.</p>}
          {controls(primaryKey, values.primaryProfile)}
        </section>
        <section className="default-setting" aria-label={`${label} default model setting`}>
          <ModelPicker {...(agent === 'claude' ? claudeModels : codexModels)} label={`${label} default model`} value={valueFor(modelKey, values.defaultModel)} disabled={locked(modelKey, values.defaultModel)} allowEmpty emptyLabel="Use the CLI default" onChange={id => change(modelKey, id, values.defaultModel.value)} />
          <p className="muted">Enter a model ID, or leave blank for the CLI default. A provider profile's explicit primary model takes precedence; otherwise this model may be matched to its catalog.</p>
          {controls(modelKey, values.defaultModel)}
        </section>
        <section className="default-setting" aria-label={`${label} fallback providers setting`}>
          <h4>Fallback providers</h4>
          <p className="muted">Configured order is saved for fallback support. Automatic fallback is not yet connected to session launch.</p>
          {fallbacks.length === 0 ? <p className="muted">No fallback providers.</p> : <ol className="default-fallbacks">{fallbacks.map((id, index) => <li key={`${id}-${index}`}><span>{profileName(id, agent)}</span><div className="actions"><button disabled={locked(fallbackKey, values.fallbackProfiles) || index === 0} aria-label={`Move ${profileName(id, agent)} up`} onClick={() => move(index, -1)}>Up</button><button disabled={locked(fallbackKey, values.fallbackProfiles) || index === fallbacks.length - 1} aria-label={`Move ${profileName(id, agent)} down`} onClick={() => move(index, 1)}>Down</button><button disabled={locked(fallbackKey, values.fallbackProfiles)} aria-label={`Remove ${profileName(id, agent)} fallback`} onClick={() => setFallbacks(fallbacks.filter((_, position) => position !== index))}>Remove</button></div></li>)}</ol>}
          <label className="field">Add {label} fallback<select value="" disabled={locked(fallbackKey, values.fallbackProfiles)} onChange={event => { if (event.target.value !== '') setFallbacks([...fallbacks, event.target.value]); }}><option value="">Choose a provider</option>{eligible.filter(profile => profile.id !== primary && !fallbacks.includes(profile.id)).map(profile => <option key={profile.id} value={profile.id}>{profile.fields.displayName ?? profile.id}</option>)}</select></label>
          {controls(fallbackKey, values.fallbackProfiles)}
        </section>
      </section>;
    })}
    <section className="settings-group default-setting" aria-label="Permission mode setting">
      <h3 className="settings-group-title">Permissions</h3>
      <label className="field">Default permission mode<select disabled={locked('defaultPermissionMode', defaults.permissionMode)} value={valueFor('defaultPermissionMode', defaults.permissionMode)} onChange={event => change('defaultPermissionMode', event.target.value, defaults.permissionMode.value)}>{PERMISSION_MODES.map(mode => <option key={mode} value={mode}>{mode}</option>)}</select></label>
      <p className="muted">Saved requested mode: {defaults.permissionMode.value}. Effective mode: {defaults.permissionMode.effectiveValue}.</p>
      {defaults.permissionMode.clamp !== undefined && <p className="settings-status">Workspace or folder settings cannot grant more permission than User settings. Requested {defaults.permissionMode.clamp.requested}; applied {defaults.permissionMode.clamp.applied}.</p>}
      {controls('defaultPermissionMode', defaults.permissionMode)}
    </section>
  </section>;
}
