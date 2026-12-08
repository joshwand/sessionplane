import { useEffect, useId, useMemo, useState } from 'react';
import type { CatalogDiscoveryError, CatalogDiscoverySource, ModelCatalogEntry } from '@sessionplane/protocol';

import { ModelCombobox, type ModelComboboxItem } from '../ModelCombobox.js';

export interface ModelPickerProps {
  label: string;
  value: string;
  catalog: readonly ModelCatalogEntry[];
  loading?: boolean;
  source?: CatalogDiscoverySource;
  error?: CatalogDiscoveryError;
  disabled?: boolean;
  allowEmpty?: boolean;
  emptyLabel?: string;
  /** Starred IDs; listed first. Stars render only with `onToggleStar`. */
  starred?: readonly string[];
  onToggleStar?(id: string, starred: boolean): void;
  onChange(id: string, entry?: ModelCatalogEntry): void;
  onRefresh(): void;
}

const sourceLabels: Record<CatalogDiscoverySource, string> = {
  live: 'Live model catalog.', cached: 'Cached model catalog.',
  stale: 'Stale cached model catalog. Models remain selectable.',
  fallback: 'Using saved or shipped models.',
};
const errorLabels: Record<CatalogDiscoveryError, string> = {
  auth: 'Model discovery authentication failed.', timeout: 'Model discovery timed out.',
  unsupported: 'Model discovery is unsupported for this provider.',
  unavailable: 'Model discovery is unavailable.',
};

const MISSING_LABEL = 'saved/manual ID';
const SAVED_LABEL = 'saved ID';

function toItem(entry: ModelCatalogEntry): ModelComboboxItem {
  return {
    id: entry.id,
    ...(entry.displayName !== undefined ? { displayName: entry.displayName } : {}),
    ...(entry.contextLength !== undefined ? { contextLength: entry.contextLength } : {}),
    ...(entry.pricing !== undefined ? { pricing: entry.pricing } : {}),
    ...(entry.unavailable !== undefined ? { unavailable: entry.unavailable } : {}),
  };
}

/** Catalog updates are read-only; only an explicit choice emits a model change. */
export function ModelPicker(props: ModelPickerProps): JSX.Element {
  const id = useId();
  const [manual, setManual] = useState(props.value);
  useEffect(() => { setManual(props.value); }, [props.value]);
  const entries = useMemo(() => [...new Map(props.catalog.map(entry => [entry.id, entry])).values()], [props.catalog]);
  const items = useMemo(() => {
    const starredIds = [...new Set(props.starred ?? [])];
    const byId = new Map(entries.map(entry => [entry.id, entry]));
    // The selected missing value is left to the combobox, which marks it with the saved/manual label.
    const first = starredIds.filter(starredId => byId.has(starredId) || starredId !== props.value)
      .map(starredId => { const entry = byId.get(starredId); return entry ? toItem(entry) : { id: starredId, saved: true }; });
    const starredSet = new Set(starredIds);
    return [...first, ...entries.filter(entry => !starredSet.has(entry.id)).map(toItem)];
  }, [entries, props.starred, props.value]);
  const emptyOption = useMemo(() => props.allowEmpty === true
    ? { label: props.emptyLabel ?? 'Use default model', selectable: true }
    : { label: props.emptyLabel ?? 'Choose a model', selectable: false }, [props.allowEmpty, props.emptyLabel]);
  const choose = (value: string): void => props.onChange(value, entries.find(entry => entry.id === value));
  const manualId = manual.trim();
  const canApply = !props.disabled && (manualId !== '' || props.allowEmpty === true);
  return <div className="field wide" role="group" aria-label={`${props.label} picker`}>
    <label htmlFor={`${id}-combobox`}>{props.label}</label>
    <ModelCombobox id={`${id}-combobox`} label={props.label} items={items} value={props.value} onSelect={choose} disabled={props.disabled === true} emptyOption={emptyOption} ariaDescribedBy={`${id}-status`} missingLabel={MISSING_LABEL} savedLabel={SAVED_LABEL} {...(props.onToggleStar && !props.disabled ? { starred: props.starred ?? [], onToggleStar: props.onToggleStar } : {})} />
    <p id={`${id}-status`} className="muted" role="status">
      {props.loading ? 'Loading models. ' : ''}
      {props.source ? `${sourceLabels[props.source]} ` : ''}
      {props.error ? `${errorLabels[props.error]} ` : ''}
      Enter a model ID manually if needed.
    </p>
    <label htmlFor={`${id}-manual`}>Manual {props.label.toLowerCase()} ID</label>
    <input id={`${id}-manual`} value={manual} disabled={props.disabled} onChange={event => setManual(event.target.value)} onKeyDown={event => {
      if (event.key === 'Enter') { event.preventDefault(); if (canApply) choose(manualId); }
    }} />
    <div className="actions">
      <button type="button" disabled={!canApply} aria-label={`Use ${props.label.toLowerCase()} ID`} onClick={() => choose(manualId)}>Use model ID</button>
      <button type="button" disabled={props.disabled || props.loading} aria-label={`Refresh ${props.label.toLowerCase()} catalog`} onClick={props.onRefresh}>Refresh</button>
    </div>
  </div>;
}
