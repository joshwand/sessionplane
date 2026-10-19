import { useEffect, useId, useState } from 'react';
import type { CatalogDiscoveryError, CatalogDiscoverySource, ModelCatalogEntry } from '@vsagent/protocol';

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

/** Catalog updates are read-only; only an explicit choice emits a model change. */
export function ModelPicker(props: ModelPickerProps): JSX.Element {
  const id = useId();
  const [search, setSearch] = useState('');
  const [manual, setManual] = useState(props.value);
  useEffect(() => { setManual(props.value); }, [props.value]);
  const query = search.trim().toLowerCase();
  const entries = [...new Map(props.catalog.map(entry => [entry.id, entry])).values()];
  const visible = entries.filter(entry => entry.id === props.value || `${entry.id} ${entry.displayName ?? ''}`.toLowerCase().includes(query));
  const missing = props.value !== '' && !entries.some(entry => entry.id === props.value);
  const choose = (value: string): void => props.onChange(value, entries.find(entry => entry.id === value));
  const manualId = manual.trim();
  const canApply = !props.disabled && (manualId !== '' || props.allowEmpty === true);
  return <div className="field wide" role="group" aria-label={`${props.label} picker`}>
    <label htmlFor={`${id}-search`}>Search {props.label.toLowerCase()}</label>
    <input id={`${id}-search`} type="search" value={search} disabled={props.disabled} onChange={event => setSearch(event.target.value)} />
    <label htmlFor={`${id}-select`}>{props.label}</label>
    <select id={`${id}-select`} value={props.value} disabled={props.disabled} aria-describedby={`${id}-status`} onChange={event => choose(event.target.value)}>
      <option value="" disabled={!props.allowEmpty}>{props.emptyLabel ?? (props.allowEmpty ? 'Use default model' : 'Choose a model')}</option>
      {missing && <option value={props.value}>{props.value} (saved/manual ID)</option>}
      {visible.map(entry => <option key={entry.id} value={entry.id}>{entry.displayName ? `${entry.displayName} — ${entry.id}` : entry.id}</option>)}
    </select>
    {query !== '' && visible.filter(entry => entry.id !== props.value).length === 0 && <p className="muted">No other matching models. Your current selection is retained.</p>}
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
