import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AgentProvider,
  ModelCatalogEntry,
} from '@sessionplane/protocol';
import { DEFAULT_CLAUDE_CREDENTIAL_ENV_VAR, DEFAULT_CODEX_CREDENTIAL_ENV_VAR, presetById } from '@sessionplane/protocol';
import type {
  SettingsHostMessage,
  SettingsProfile,
  SettingsProfileFields,
  SettingsScope,
  SettingsSnapshot,
  SettingsViewMessage,
} from '@sessionplane/session-view';
import { onSettingsHostMessage, settingsVscodeApi } from './bridge.js';
import { EnvironmentEditor } from './EnvironmentEditor.js';
import { AdvancedProfileFields } from './AdvancedProfileFields.js';
import { SessionDefaults } from './SessionDefaults.js';
import { ModelPicker } from './ModelPicker.js';
import { SlotModelSelect } from './SlotModelSelect.js';
import { useSettingsModels } from './useSettingsModels.js';

type Tab = 'defaults' | 'providers' | 'environment';
type Draft = Required<Pick<SettingsProfileFields, 'displayName' | 'baseUrl' | 'harnesses' | 'credentialEnvVar' | 'noAuth' | 'primaryModel' | 'subagentModel' | 'catalog'>> & Pick<SettingsProfileFields, 'harnessBaseUrl' | 'anthropicCredentialVar' | 'modelDiscovery' | 'slotModels'>;

type SlotKey = keyof NonNullable<SettingsProfileFields['slotModels']>;
const SLOT_MODEL_INPUTS: readonly { key: SlotKey; label: string; family: string }[] = [
  { key: 'opus', label: 'Opus default model', family: 'opus' },
  { key: 'sonnet', label: 'Sonnet default model', family: 'sonnet' },
  { key: 'haiku', label: 'Haiku default model', family: 'haiku' },
  { key: 'smallFast', label: 'Background (small fast) model', family: 'haiku' },
];
const SLOT_MODEL_HELP = 'Choose Default to use the first enabled Copilot model of that family. If a saved model becomes unavailable, the first enabled model of that family is used instead. Only enabled models are listed; choose Other to enter a model ID by hand. Background requests use the Haiku model when one is enabled, else the primary model.';

const EMPTY_DRAFT: Draft = { displayName: '', baseUrl: '', harnesses: ['claude'], credentialEnvVar: '', noAuth: false, primaryModel: '', subagentModel: '', catalog: [] };

/** Readable names for `vscode.env.remoteName`. An unlisted remote name is shown as-is. */
const REMOTE_NAME_LABELS: Record<string, string> = {
  wsl: 'WSL',
  'ssh-remote': 'SSH',
  'dev-container': 'Dev Container',
  codespaces: 'Codespaces',
};
const REMOTE_SETTINGS_NOTE = 'Values saved here may be stored in the Remote settings file. Use "Preferences: Open Remote Settings (JSON)" from the Command Palette to view it.';

function remoteLabel(remoteName: string): string {
  return REMOTE_NAME_LABELS[remoteName] ?? remoteName;
}

function scopeLabel(scope: SettingsScope, remoteName?: string): string {
  if (scope.kind === 'user') return remoteName === undefined ? 'User' : `User / Remote (${remoteLabel(remoteName)})`;
  if (scope.kind === 'workspace') return 'Workspace';
  return `Folder: ${scope.uri}`;
}

function scopeKey(scope: SettingsScope): string { return scope.kind === 'folder' ? `folder:${scope.uri}` : scope.kind; }
function nextId(): string { return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`; }
function requestId(): string { return `settings-${nextId()}`; }

function profileDraft(profile: SettingsProfile | undefined): Draft {
  const f = profile?.fields;
  return {
    displayName: f?.displayName ?? '', baseUrl: f?.baseUrl ?? '', harnesses: [...(f?.harnesses ?? ['claude'])],
    credentialEnvVar: f?.credentialEnvVar ?? '', noAuth: f?.noAuth ?? false, primaryModel: f?.primaryModel ?? '', subagentModel: f?.subagentModel ?? '',
    catalog: [...(f?.catalog ?? [])],
    ...(f?.harnessBaseUrl === undefined ? {} : { harnessBaseUrl: { ...f.harnessBaseUrl } }),
    ...(f?.anthropicCredentialVar === undefined ? {} : { anthropicCredentialVar: f.anthropicCredentialVar }),
    ...(f?.modelDiscovery === undefined ? {} : { modelDiscovery: { ...f.modelDiscovery } }),
    ...(f?.slotModels === undefined && profile?.transport !== 'copilot-proxy' ? {} : { slotModels: { ...f?.slotModels } }),
  };
}

const CREDENTIAL_PLACEHOLDER_SEPARATOR = ' / ';

/** The default variable names shown when the credential variable is left blank, one per selected harness. */
function credentialPlaceholder(harnesses: readonly AgentProvider[]): string {
  const names: string[] = [];
  if (harnesses.includes('claude')) names.push(DEFAULT_CLAUDE_CREDENTIAL_ENV_VAR);
  if (harnesses.includes('codex')) names.push(DEFAULT_CODEX_CREDENTIAL_ENV_VAR);
  return names.join(CREDENTIAL_PLACEHOLDER_SEPARATOR);
}

/** Live entries first, then saved-only ones. A saved entry keeps its canonical and display name; live metadata fills the rest. */
function mergeLiveAndSaved(live: readonly ModelCatalogEntry[], saved: readonly ModelCatalogEntry[]): ModelCatalogEntry[] {
  const merged = new Map<string, ModelCatalogEntry>();
  for (const entry of live) merged.set(entry.id, entry);
  for (const entry of saved) {
    const discovered = merged.get(entry.id);
    const contextLength = discovered?.contextLength ?? entry.contextLength;
    const pricing = discovered?.pricing ?? entry.pricing;
    const unavailable = discovered?.unavailable ?? entry.unavailable;
    merged.set(entry.id, {
      id: entry.id,
      canonical: entry.canonical,
      ...(entry.displayName !== undefined ? { displayName: entry.displayName } : discovered?.displayName !== undefined ? { displayName: discovered.displayName } : {}),
      ...(contextLength !== undefined ? { contextLength } : {}),
      ...(pricing !== undefined ? { pricing } : {}),
      ...(unavailable !== undefined ? { unavailable } : {}),
    });
  }
  return [...merged.values()];
}

function sameDraft(a: Draft, b: Draft): boolean { return JSON.stringify(a) === JSON.stringify(b); }

function profileFields(draft: Draft): SettingsProfileFields {
  return { ...draft };
}

function changedProfileFields(draft: Draft, original: Draft, local: SettingsProfileFields = {}): SettingsProfileFields {
  const next = profileFields(draft);
  const before = profileFields(original);
  const changed = Object.fromEntries(Object.entries(next).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key as keyof SettingsProfileFields]))) as SettingsProfileFields;
  if (changed.harnessBaseUrl !== undefined) changed.harnessBaseUrl = { ...local.harnessBaseUrl, ...Object.fromEntries(Object.entries(changed.harnessBaseUrl).filter(([agent, url]) => url !== original.harnessBaseUrl?.[agent as AgentProvider])) };
  return changed;
}

/** Custom settings editor with guarded per-form drafts and host-owned persistence. */
export function Settings(): JSX.Element {
  const [tab, setTab] = useState<Tab>('defaults');
  const [snapshot, setSnapshot] = useState<SettingsSnapshot>();
  const [baseline, setBaseline] = useState('');
  const [selectedId, setSelectedId] = useState<string>();
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [resetFields, setResetFields] = useState<(keyof SettingsProfileFields)[]>([]);
  const [newProfile, setNewProfile] = useState(false);
  const [key, setKey] = useState('');
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [dirtyBlocked, setDirtyBlocked] = useState(false);
  const [environmentDirty, setEnvironmentDirty] = useState(false);
  const [defaultsDirty, setDefaultsDirty] = useState(false);
  const [externalConflict, setExternalConflict] = useState(false);
  const [overriding, setOverriding] = useState(false);
  const [catalogGeneration, setCatalogGeneration] = useState(0);
  const [showAddChoices, setShowAddChoices] = useState(false);
  const [editorKey, setEditorKey] = useState(0);
  const dirtyRef = useRef(false);
  const selectedIdRef = useRef<string>();
  const operations = useRef(new Map<string, { kind: 'profile' | 'key' | 'other'; profileId?: string }>());
  const keyToStore = useRef<string>();

  const disabledIds = snapshot?.disabledProfileIds ?? [];
  const selectedDisabled = selectedId !== undefined && disabledIds.includes(selectedId);
  const selected = snapshot?.profiles.find((profile) => profile.id === selectedId);
  const copilot = selected?.transport === 'copilot-proxy';
  const dirty = resetFields.length > 0 || !sameDraft(draft, profileDraft(selected)) || key !== '' || newProfile || environmentDirty || defaultsDirty;
  const selectedPresetId = selected?.preset ? selected.id : undefined;
  const effectiveCatalog = useMemo(() => {
    const presetCatalog = selectedPresetId !== undefined ? presetById(selectedPresetId)?.catalog ?? [] : [];
    return [...new Map([...presetCatalog, ...draft.catalog].map(entry => [entry.id, entry])).values()];
  }, [selectedPresetId, draft.catalog]);
  const profileDirty = resetFields.length > 0 || !sameDraft(draft, profileDraft(selected)) || newProfile;
  dirtyRef.current = dirty;
  selectedIdRef.current = selectedId;
  const send = useCallback((message: SettingsViewMessage, operation: 'profile' | 'key' | 'other' = 'other') => { operations.current.set(message.requestId, { kind: operation, ...('profileId' in message ? { profileId: message.profileId } : {}) }); setBusy(true); settingsVscodeApi().postMessage(message); }, []);
  const load = useCallback((scope: SettingsScope) => send({ type: 'loadSettings', requestId: requestId(), scope }), [send]);

  const acceptSnapshot = useCallback((next: SettingsSnapshot, nextBaseline: string, resetDraft = true) => {
    setSnapshot(next); setBaseline(nextBaseline); setBusy(false); setError(undefined); setDirtyBlocked(false); setExternalConflict(false);
    setSelectedId((current) => {
      const id = current !== undefined && next.profiles.some((profile) => profile.id === current) ? current : next.profiles[0]?.id;
      if (resetDraft) { setResetFields([]); setDraft(profileDraft(next.profiles.find((profile) => profile.id === id))); setKey(''); setNewProfile(false); setOverriding(false); }
      return id;
    });
  }, []);

  useEffect(() => {
    const initial: SettingsScope = { kind: 'user' };
    send({ type: 'ready', requestId: requestId(), scope: initial });
    return onSettingsHostMessage((message: SettingsHostMessage) => {
      if (message.type === 'settingsModels' || message.type === 'settingsModelShortlist') return;
      // Host snapshots and settled mutations invalidate in-flight catalog reads,
      // even when a dirty form retains its editing baseline or a save fails.
      setCatalogGeneration(current => current + 1);
      if (message.type === 'settingsSnapshot') {
        if (message.requestId === 'external-change' && dirtyRef.current) { setBusy(false); setDirtyBlocked(true); setExternalConflict(true); setError('Settings changed outside this form. Reload or discard before saving.'); }
        else acceptSnapshot(message.snapshot, message.baseline);
      } else if (message.ok) {
        const operation = operations.current.get(message.requestId) ?? { kind: 'other' as const }; operations.current.delete(message.requestId);
        setNotice(operation.kind === 'key' ? 'Profile saved and key stored securely.' : 'Saved.');
        if (operation.kind === 'profile' && keyToStore.current !== undefined && operation.profileId !== undefined) {
          const value = keyToStore.current; keyToStore.current = undefined; setKey(''); setNewProfile(false);
          setDraft(profileDraft(message.snapshot.profiles.find((profile) => profile.id === operation.profileId)));
          acceptSnapshot(message.snapshot, message.baseline, false);
          send({ type: 'setProviderKey', requestId: requestId(), scope: message.snapshot.scope, profileId: operation.profileId, value, baseline: message.baseline }, 'key');
        } else acceptSnapshot(message.snapshot, message.baseline);
      }
      else {
        const operation = operations.current.get(message.requestId); operations.current.delete(message.requestId);
        setBusy(false); setError(message.error);
        if (message.code === 'conflict') setExternalConflict(true);
        if (operation?.kind === 'profile' || operation?.kind === 'key') {
          keyToStore.current = undefined;
          setKey('');
        }
        if (operation?.kind === 'key') setError('Profile saved, but the API key was not stored. Enter it again and choose Replace key.');
        if (!dirtyRef.current && message.snapshot !== undefined && message.baseline !== undefined) {
          setSnapshot(message.snapshot); setBaseline(message.baseline);
          if (message.code === 'conflict') setDirtyBlocked(true);
        }
      }
    });
  }, [acceptSnapshot, send]);

  const chooseProfile = (id: string): void => {
    if (dirty) { setDirtyBlocked(true); return; }
    setSelectedId(id); setNewProfile(false); setDraft(profileDraft(snapshot?.profiles.find((profile) => profile.id === id))); setError(undefined); setNotice(undefined);
  };
  const navigateToProfile = (id: string): void => {
    if (dirty) { setDirtyBlocked(true); return; }
    // Folder scopes deliberately expose only the general environment layer.
    if (snapshot?.scope.kind === 'folder') return;
    setShowAddChoices(false); setTab('providers');
    chooseProfile(id);
  };
  const discard = (): void => { setResetFields([]); keyToStore.current = undefined; setDraft(profileDraft(selected)); setKey(''); setNewProfile(false); setEnvironmentDirty(false); setDefaultsDirty(false); setExternalConflict(false); setEditorKey((current) => current + 1); setDirtyBlocked(false); setError(undefined); if (snapshot !== undefined) load(snapshot.scope); };
  const changeScope = (key: string): void => {
    const scope = snapshot?.availableScopes.find((candidate) => scopeKey(candidate) === key);
    if (scope === undefined) return;
    if (dirty) { setDirtyBlocked(true); return; }
    if (scope.kind === 'folder' && tab === 'providers') setTab('environment');
    setShowAddChoices(false); load(scope);
  };
  const setField = <K extends keyof Draft>(key: K, value: Draft[K]): void => { setResetFields((fields) => fields.filter((field) => field !== key)); setDraft((previous) => ({ ...previous, [key]: value })); };
  const chooseModel = (field: 'primaryModel' | 'subagentModel', id: string, entry?: ModelCatalogEntry): void => {
    const addsCatalogEntry = !effectiveCatalog.some(model => model.id === id);
    setResetFields(fields => fields.filter(key => key !== field && !(key === 'catalog' && addsCatalogEntry)));
    setDraft(previous => ({ ...previous, [field]: id, catalog: addsCatalogEntry
      ? [...previous.catalog, entry
        ? { id: entry.id, canonical: entry.canonical, ...(entry.displayName !== undefined ? { displayName: entry.displayName } : {}) }
        : { id, canonical: id }] : previous.catalog }));
  };
  const setSlotModel = (slot: SlotKey, value: string): void => {
    setResetFields((fields) => fields.filter((field) => field !== 'slotModels'));
    setDraft((previous) => {
      const { [slot]: _removed, ...rest } = previous.slotModels ?? {};
      return { ...previous, slotModels: value.trim() === '' ? rest : { ...rest, [slot]: value } };
    });
  };
  const addCustom = (): void => {
    if (dirty) { setDirtyBlocked(true); return; }
    if (snapshot?.scope.kind === 'folder') return;
    setTab('providers');
    setSelectedId(`custom-${nextId()}`); setDraft(EMPTY_DRAFT); setNewProfile(true); setShowAddChoices(false); setError(undefined); setNotice(undefined);
  };
  const addPreset = (id: string): void => {
    if (dirty) { setDirtyBlocked(true); return; }
    if (snapshot?.scope.kind === 'folder') return;
    setTab('providers');
    const profile = snapshot?.profiles.find((candidate) => candidate.id === id);
    if (profile === undefined) return;
    setSelectedId(id); setDraft(profileDraft(profile)); setNewProfile(false); setOverriding(true); setShowAddChoices(false); setError(undefined); setNotice(undefined);
  };
  const save = (): void => {
    if (snapshot === undefined || selectedId === undefined) return;
    if (!resetFields.includes('catalog') && (!effectiveCatalog.some((entry) => entry.id === draft.primaryModel) || !effectiveCatalog.some((entry) => entry.id === draft.subagentModel))) { setError('Primary and subagent models must remain in the catalog. Choose replacement models before saving.'); return; }
    if (!resetFields.includes('harnessBaseUrl') && Object.values(draft.harnessBaseUrl ?? {}).some((url) => !url.trim())) { setError('Per-agent endpoints cannot be blank. Use Reset endpoint overrides to restore inherited endpoints.'); return; }
    keyToStore.current = draft.noAuth || key === '' ? undefined : key;
    send({ type: 'saveProfile', requestId: requestId(), scope: snapshot.scope, profileId: selectedId, fields: newProfile ? profileFields(draft) : changedProfileFields(draft, profileDraft(selected), selected?.localFields ?? (selected?.source === 'local' ? selected.fields : {})), baseline, ...(resetFields.length ? { resetFields } : {}), ...(newProfile ? { create: true } : {}) }, 'profile');
  };
  const setProviderKey = (): void => {
    if (snapshot === undefined || selectedId === undefined || key === '') return;
    send({ type: 'setProviderKey', requestId: requestId(), scope: snapshot.scope, profileId: selectedId, value: key, baseline }, 'key');
  };
  const removeProviderKey = (): void => { if (snapshot !== undefined && selectedId !== undefined) send({ type: 'removeProviderKey', requestId: requestId(), scope: snapshot.scope, profileId: selectedId, baseline }); };
  const primary = (provider: AgentProvider): void => { if (snapshot !== undefined && selectedId !== undefined) send({ type: 'setPrimaryProfile', requestId: requestId(), scope: snapshot.scope, provider, profileId: selectedId, baseline }); };
  const resetOrDelete = (): void => {
    if (snapshot === undefined || selectedId === undefined) return;
    send(selected?.preset ? { type: 'resetProfile', requestId: requestId(), scope: snapshot.scope, profileId: selectedId, baseline } : { type: 'deleteProfile', requestId: requestId(), scope: snapshot.scope, profileId: selectedId, baseline });
  };

  const liveModels = useSettingsModels(snapshot?.scope, `${baseline}:${catalogGeneration}`,
    tab === 'providers' && !newProfile && selected !== undefined ? { profileId: selected.id } : undefined);
  // Draft mappings take precedence over remote metadata; refreshing cannot undo
  // explicit canonical edits or add the full discovered catalog to a profile.
  // Live context length and pricing still show on rows for saved models.
  const availableModels = useMemo(() => mergeLiveAndSaved(liveModels.catalog, effectiveCatalog), [liveModels.catalog, effectiveCatalog]);
  const editable = selected?.source !== 'inherited' || overriding || newProfile;
  const providerLocked = busy || environmentDirty || externalConflict;
  return <main className="vs-settings">
    <nav className="vs-settings-nav" aria-label="SessionPlane settings sections">
      <h1>SessionPlane Settings</h1>
      <div className="settings-nav-section"><button className="settings-nav-section-button" disabled={busy} aria-current={tab === 'defaults' ? 'page' : undefined} onClick={() => { if (dirty) setDirtyBlocked(true); else { setShowAddChoices(false); setTab('defaults'); } }}>Session defaults</button></div>
      <div className="settings-nav-section">
        <button className="settings-nav-section-button" disabled={busy || snapshot?.scope.kind === 'folder'} onClick={() => { if (dirty) setDirtyBlocked(true); else if (snapshot?.scope.kind !== 'folder') { setShowAddChoices(false); setTab('providers'); } }}>Providers</button>
        {snapshot?.profiles.map((profile) => <button className="provider-nav-item" aria-label={`${profile.fields.displayName ?? profile.id}${disabledIds.includes(profile.id) ? ' (Disabled)' : ''}`} disabled={busy || snapshot.scope.kind === 'folder'} key={profile.id} aria-current={tab === 'providers' && profile.id === selectedId} onClick={() => navigateToProfile(profile.id)}>{profile.fields.displayName ?? profile.id}{disabledIds.includes(profile.id) && <span className="muted"> (Disabled)</span>}</button>)}
        <button className="add-provider" disabled={busy || snapshot?.scope.kind === 'folder'} aria-expanded={showAddChoices} aria-controls="add-provider-choices" onClick={() => { if (dirty) setDirtyBlocked(true); else setShowAddChoices((open) => !open); }}>+ Add provider</button>
        {showAddChoices && <div className="add-provider-choices" id="add-provider-choices"><button onClick={addCustom}>Custom</button>{snapshot?.profiles.filter((profile) => profile.preset).map((profile) => <button key={profile.id} onClick={() => addPreset(profile.id)}>{profile.fields.displayName ?? profile.id} preset</button>)}</div>}
      </div>
      <div className="settings-nav-section">
        <button className="settings-nav-section-button" disabled={busy} aria-current={tab === 'environment' ? 'page' : undefined} onClick={() => { if (dirty) setDirtyBlocked(true); else { setShowAddChoices(false); setTab('environment'); } }}>Environment</button>
      </div>
    </nav>
    <section className="vs-settings-main">
      <div className="settings-toolbar"><h2>{tab === 'defaults' ? 'Session defaults' : tab === 'providers' ? 'Providers' : 'Environment'}</h2>
        <label>Scope <select disabled={busy} className="settings-scope" value={snapshot === undefined ? 'user' : scopeKey(snapshot.scope)} onChange={(event) => changeScope(event.target.value)}>{(snapshot?.availableScopes ?? [{ kind: 'user' }]).map((scope) => <option key={scopeKey(scope)} value={scopeKey(scope)}>{scopeLabel(scope, snapshot?.remoteName)}</option>)}</select></label>
      </div>
      {snapshot?.remoteName !== undefined && snapshot.scope.kind === 'user' && <p className="muted settings-remote-note">{REMOTE_SETTINGS_NOTE}</p>}
      {dirtyBlocked && <div className="settings-error">You have unsaved changes. Save or discard them before changing sections, scope, or provider. <button onClick={discard}>Discard and reload</button></div>}
      {error !== undefined && <div className="settings-error" role="alert">{error}</div>}
      {notice !== undefined && <div className="settings-status" role="status">{notice}</div>}
      {snapshot === undefined ? <p className="muted">Loading settings…</p> : tab === 'defaults' ? <SessionDefaults key={`defaults-${scopeKey(snapshot.scope)}-${editorKey}`} snapshot={snapshot} baseline={baseline} catalogGeneration={catalogGeneration} busy={busy} stale={externalConflict} disabledProfileIds={snapshot.disabledProfileIds ?? []} requestId={requestId} onSend={send} onDirtyChange={setDefaultsDirty} /> : tab === 'environment' || snapshot.scope.kind === 'folder' ? <section className="env-slot"><p className="muted">Profile variables override these variables.</p><EnvironmentEditor key={`general-${editorKey}`} rows={snapshot.environment} scope={snapshot.scope} baseline={baseline} busy={busy} {...(error === undefined ? {} : { error })} requestId={requestId} onSave={(message) => send(message)} onRemove={(message) => send(message)} onDirtyChange={setEnvironmentDirty} /></section> : <section className="profile-form">
        <select className="mobile-provider-select" aria-label="Provider profile" value={selectedId} onChange={(event) => navigateToProfile(event.target.value)}>{newProfile && selectedId !== undefined && <option value={selectedId}>Custom provider</option>}{snapshot.profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.fields.displayName ?? profile.id}{disabledIds.includes(profile.id) ? ' (Disabled)' : ''}</option>)}</select>
        {selectedId === undefined ? <p className="muted">Select a provider.</p> : <>
          <h3 className="profile-heading">{newProfile ? 'Custom provider' : draft.displayName || selectedId}</h3><p className="muted profile-description">{selected?.preset && selected.source === 'inherited' && selected.sourceScope === undefined ? 'Built-in defaults. Saving creates an override here.' : selected?.source === 'inherited' ? `Inherited from ${scopeLabel(selected.sourceScope ?? { kind: 'user' }, snapshot?.remoteName)}. Saving creates an override here.` : 'Configured in this scope.'}</p>
          {!newProfile && <section className="settings-group" aria-label="Profile visibility">
            <label className="field checkbox-field"><input type="checkbox" checked={!selectedDisabled} disabled={busy || dirty || externalConflict} onChange={event => { if (!busy && !dirty && !externalConflict) send({ type: 'setProfileEnabled', requestId: requestId(), scope: snapshot.scope, profileId: selectedId, enabled: event.target.checked, baseline }); }} /> Enabled on this machine</label>
            <p className="muted">This choice stays on this machine. Disabled profiles retain their settings and keys, and existing sessions can still resume.</p>
            <p className="muted">Remove this profile from primary and fallback settings in all available scopes before disabling it.</p>
            <button type="button" className="quiet-action" disabled={busy || dirty} onClick={() => { setShowAddChoices(false); setTab('defaults'); }}>Review primary and fallback settings</button>
          </section>}
          {selected?.source === 'inherited' && !overriding && <div className="settings-status">This provider is inherited. <button onClick={() => setOverriding(true)}>Override here</button></div>}
          {!copilot && <fieldset className="settings-group" disabled={!editable || providerLocked}><legend>Connection</legend><div className="field-grid"><label className="field">Display name<input value={draft.displayName} onChange={(event) => setField('displayName', event.target.value)} /></label><label className="field">Endpoint<input type="url" value={draft.baseUrl} onChange={(event) => setField('baseUrl', event.target.value)} /></label><fieldset className="fieldset-agents field"><legend>Supported agents</legend><div className="harnesses">{(['claude', 'codex'] as AgentProvider[]).map((agent) => <label key={agent}><input type="checkbox" checked={draft.harnesses.includes(agent)} onChange={(event) => setField('harnesses', event.target.checked ? [...draft.harnesses, agent] : draft.harnesses.filter((item) => item !== agent))} /> {agent === 'claude' ? 'Claude' : 'Codex'}</label>)}</div></fieldset><label className="field checkbox-field"><input type="checkbox" checked={draft.noAuth} onChange={(event) => setField('noAuth', event.target.checked)} /> No authentication required (local proxy with no key)</label>{!draft.noAuth && <label className="field">Credential environment variable (optional)<input value={draft.credentialEnvVar} placeholder={credentialPlaceholder(draft.harnesses)} onChange={(event) => setField('credentialEnvVar', event.target.value)} /></label>}</div></fieldset>}
          <fieldset className="settings-group" disabled={!editable || providerLocked}><legend>Models</legend>
            <p className="muted">{newProfile ? 'Save this provider before discovering its models. Enter primary and subagent model IDs manually.' : 'Discovery uses the saved connection settings. Save connection changes before refreshing.'}</p>
            <div className="field-grid">
              <ModelPicker {...liveModels} label="Primary model" value={draft.primaryModel} catalog={availableModels} disabled={!editable || providerLocked} onChange={(id, entry) => chooseModel('primaryModel', id, entry)} />
              <ModelPicker {...liveModels} label="Subagent model" value={draft.subagentModel} catalog={availableModels} disabled={!editable || providerLocked} onChange={(id, entry) => chooseModel('subagentModel', id, entry)} />
            </div>
          </fieldset>
          {copilot && <fieldset className="settings-group" disabled={!editable || providerLocked}><legend>Default models by family</legend>
            <p className="muted">{SLOT_MODEL_HELP}</p>
            <div className="field-grid">{SLOT_MODEL_INPUTS.map(({ key: slot, label, family }) => <SlotModelSelect key={slot} label={label} family={family} value={draft.slotModels?.[slot] ?? ''} catalog={availableModels} onChange={(value) => setSlotModel(slot, value)} />)}</div>
          </fieldset>}
          {!draft.noAuth && !copilot && <fieldset className="settings-group"><legend>API key</legend><p className="key-status">{selected?.credential.description ?? 'Key not configured'}</p><div className="key-row"><input aria-label="API key" disabled={providerLocked} type="password" value={key} onChange={(event) => setKey(event.target.value)} placeholder="Paste API key" /><button disabled={busy || key === '' || profileDirty || environmentDirty} onClick={setProviderKey}>Replace key</button><button className="quiet-action" disabled={busy || profileDirty || environmentDirty} onClick={removeProviderKey}>Remove key</button></div><p className="muted">Shared across workspaces using this profile.</p></fieldset>}
          <div className="actions"><button className="primary" disabled={!editable || providerLocked} onClick={save}>Save profile</button>{dirty && <><span className="dirty">Unsaved changes</span><button disabled={busy} onClick={discard}>Discard changes</button></>}</div>
          <div className="actions">{draft.harnesses.map((provider) => <button className="quiet-action" key={provider} disabled={busy || dirty || selectedDisabled} onClick={() => primary(provider)}>Use as default for {provider === 'claude' ? 'Claude' : 'Codex'}</button>)}{!newProfile && <button className="quiet-action danger" disabled={busy || dirty} onClick={resetOrDelete}>{selected?.preset ? 'Reset overrides' : 'Delete provider'}</button>}</div>
          {!copilot && <AdvancedProfileFields preset={selected?.preset ?? false} fields={draft} localFields={newProfile ? {} : selected?.localFields ?? (selected?.source === 'local' ? selected.fields : {})} disabled={!editable || providerLocked} resetFields={resetFields} onChange={(field, value) => { setResetFields((fields) => fields.filter((item) => item !== field)); setDraft((previous) => ({ ...previous, [field]: value })); }} onReset={(field) => setResetFields((fields) => fields.includes(field) ? fields.filter((item) => item !== field) : [...fields, field])} />}
          <section className="settings-group env-slot"><h4 className="settings-group-title">Environment</h4><p className="muted">Profile variables override general variables.</p><EnvironmentEditor key={`profile-${scopeKey(snapshot.scope)}-${selectedId}-${editorKey}`} rows={selected?.environment ?? []} scope={snapshot.scope} profileId={selectedId} baseline={baseline} busy={busy || profileDirty || key !== ''} {...(error === undefined ? {} : { error })} requestId={requestId} onSave={(message) => send(message)} onRemove={(message) => send(message)} onDirtyChange={setEnvironmentDirty} /></section>
        </>}</section>}
    </section>
  </main>;
}
