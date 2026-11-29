import { useEffect, useMemo, useState } from 'react';

import type { SettingsEnvironmentRow, SettingsScope, SettingsViewMessage } from '@sessionplane/session-view';

type SaveEnvironment = Extract<SettingsViewMessage, { type: 'saveEnvironment' }>;
type RemoveEnvironment = Extract<SettingsViewMessage, { type: 'removeEnvironment' }>;

export interface EnvironmentEditorProps {
  rows: SettingsEnvironmentRow[];
  scope: SettingsScope;
  profileId?: string;
  /** Host-issued revision for this environment layer. A successful save changes it. */
  baseline: string;
  busy?: boolean;
  /** The most recent mutation failure. Kept outside the draft so it survives a retry. */
  error?: string;
  requestId(): string;
  onSave(message: SaveEnvironment): void;
  onRemove(message: RemoveEnvironment): void;
  onDirtyChange?(dirty: boolean): void;
}

interface Draft {
  mode: 'add' | 'edit';
  originalName?: string;
  name: string;
  kind: 'plain' | 'secret';
  value: string;
}

const ENVIRONMENT_VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function draftFor(row: SettingsEnvironmentRow): Draft {
  return {
    mode: 'edit',
    originalName: row.name,
    name: row.name,
    kind: row.kind,
    // A snapshot never contains a secret value, and the input must never retain one.
    value: row.kind === 'plain' ? row.value ?? '' : '',
  };
}

function draftIsDirty(draft: Draft | undefined, rows: SettingsEnvironmentRow[]): boolean {
  if (draft === undefined) return false;
  if (draft.mode === 'add') return draft.name !== '' || draft.value !== '' || draft.kind !== 'plain';
  const row = rows.find((candidate) => candidate.source === 'local' && candidate.name === draft.originalName);
  if (row === undefined) return true;
  if (draft.kind !== row.kind) return true;
  return draft.kind === 'plain' ? draft.value !== (row.value ?? '') : draft.value !== '';
}

function validationError(draft: Draft, rows: SettingsEnvironmentRow[]): string | undefined {
  if (!ENVIRONMENT_VARIABLE.test(draft.name)) return 'Use a valid environment variable name.';
  if (draft.value.includes('\0')) return 'Values cannot contain a NUL character.';
  if (draft.kind === 'secret' && draft.value === '') return 'Enter a secret value.';
  if (draft.mode === 'add' && rows.some((row) => row.source === 'local' && row.name === draft.name)) {
    return 'This variable already exists in this scope.';
  }
  return undefined;
}

function scopeLabel(scope: SettingsScope | undefined): string {
  if (scope === undefined) return 'another scope';
  if (scope.kind === 'user') return 'User';
  if (scope.kind === 'workspace') return 'Workspace';
  return `Folder: ${scope.uri}`;
}

/**
 * Edits one settings layer at a time. Secret values only exist in the password
 * input until a save request is posted; rows contain only secret status.
 */
export function EnvironmentEditor(props: EnvironmentEditorProps): JSX.Element {
  const [draft, setDraft] = useState<Draft>();
  const [validation, setValidation] = useState<string>();
  const localRows = useMemo(() => props.rows.filter((row) => row.source === 'local'), [props.rows]);
  const inheritedRows = useMemo(() => props.rows.filter((row) => row.source === 'inherited'), [props.rows]);
  const dirty = draftIsDirty(draft, props.rows);

  // A new host baseline means a successful mutation or a clean external refresh.
  // Do not use an error result to reset the draft: the user should be able to retry.
  useEffect(() => {
    setDraft(undefined);
    setValidation(undefined);
  }, [props.baseline]);

  useEffect(() => {
    props.onDirtyChange?.(dirty);
  }, [dirty, props.onDirtyChange]);

  useEffect(() => () => props.onDirtyChange?.(false), [props.onDirtyChange]);

  const beginAdd = () => {
    setValidation(undefined);
    setDraft({ mode: 'add', name: '', kind: 'plain', value: '' });
  };
  const cancel = () => {
    setValidation(undefined);
    // Clearing the complete draft also clears a typed secret after cancel.
    setDraft(undefined);
  };
  const save = () => {
    if (draft === undefined) return;
    const problem = validationError(draft, props.rows);
    if (problem !== undefined) {
      setValidation(problem);
      return;
    }
    setValidation(undefined);
    props.onSave({
      type: 'saveEnvironment',
      requestId: props.requestId(),
      scope: props.scope,
      ...(props.profileId === undefined ? {} : { profileId: props.profileId }),
      name: draft.name,
      kind: draft.kind,
      value: draft.value,
      baseline: props.baseline,
    });
    // Never retain a submitted secret for an outcome, retry, or a later row edit.
    if (draft.kind === 'secret') setDraft((current) => current === undefined ? current : { ...current, value: '' });
  };
  const remove = (name: string) => {
    props.onRemove({
      type: 'removeEnvironment',
      requestId: props.requestId(),
      scope: props.scope,
      ...(props.profileId === undefined ? {} : { profileId: props.profileId }),
      name,
      baseline: props.baseline,
    });
  };

  return (
    <section className="environment-editor" data-environment-editor="true">
      <div className="environment-editor-heading">
        <p>Changes apply when the next runner starts or restarts.</p>
      </div>
      {props.error !== undefined && <p className="environment-editor-error" role="alert">{props.error}</p>}
      <div className="environment-editor-table" role="table" aria-label="Environment variables">
        <div className="environment-editor-header" role="row">
          <span role="columnheader">Variable</span><span role="columnheader">Value</span><span role="columnheader">Actions</span>
        </div>
        {localRows.map((row) => (
          <div className="environment-editor-row" role="row" key={`local:${row.name}`}>
            <span role="cell">{row.name}</span>
            <span role="cell">{row.kind === 'secret' ? (row.secretStatus === 'missing' ? 'Secret missing' : 'Secret saved') : row.value}</span>
            <span role="cell">
              <button type="button" disabled={props.busy || dirty} onClick={() => { setValidation(undefined); setDraft(draftFor(row)); }}>{row.kind === 'secret' && row.secretStatus === 'missing' ? 'Set value' : row.kind === 'secret' ? 'Replace' : 'Edit'}</button>
              <button type="button" disabled={props.busy || dirty} onClick={() => remove(row.name)}>Remove</button>
            </span>
            {row.shadowedPlain && <p className="environment-editor-note">A secret in this scope takes precedence over a plain value with this name.</p>}
          </div>
        ))}
        {localRows.length === 0 && <p className="environment-editor-empty">No variables are set in this scope.</p>}
      </div>
      {inheritedRows.length > 0 && (
        <div className="environment-editor-inherited">
          <h4>Inherited</h4>
          {inheritedRows.map((row) => (
            <div className="environment-editor-row" key={`inherited:${row.name}`}>
              <span>{row.name}</span>
              <span>{row.kind === 'secret' ? (row.secretStatus === 'missing' ? 'Secret missing' : 'Secret saved') : row.value}</span>
              <span><button type="button" disabled={props.busy || dirty} onClick={() => { setValidation(undefined); setDraft({ mode: 'add', name: row.name, kind: row.kind, value: row.kind === 'plain' ? row.value ?? '' : '' }); }}>Override here</button></span>
              <p className="environment-editor-source">Inherited from {scopeLabel(row.sourceScope)}.</p>
            </div>
          ))}
        </div>
      )}
      {draft === undefined ? (
        <button className="quiet-action environment-add" type="button" disabled={props.busy || dirty} onClick={beginAdd}>Add variable</button>
      ) : (
        <form className="environment-editor-form" onSubmit={(event) => { event.preventDefault(); save(); }}>
          <label>Variable
            <input value={draft.name} disabled={draft.mode === 'edit' || props.busy} onChange={(event) => setDraft({ ...draft, name: event.target.value })} autoComplete="off" />
          </label>
          <label className="secret-toggle"><input type="checkbox" checked={draft.kind === 'secret'} disabled={props.busy} onChange={(event) => setDraft({ ...draft, kind: event.target.checked ? 'secret' : 'plain', value: '' })} /> Secret</label>
          <label>Value
            <input type={draft.kind === 'secret' ? 'password' : 'text'} value={draft.value} disabled={props.busy} onChange={(event) => setDraft({ ...draft, value: event.target.value })} autoComplete="off" />
          </label>
          {validation !== undefined && <p className="environment-editor-error" role="alert">{validation}</p>}
          <div className="environment-editor-actions"><button className="primary" type="submit" disabled={props.busy}>Save</button><button className="quiet-action" type="button" disabled={props.busy} onClick={cancel}>Cancel</button></div>
        </form>
      )}
    </section>
  );
}
