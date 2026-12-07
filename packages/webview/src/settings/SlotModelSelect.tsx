import { useState } from 'react';
import type { ModelCatalogEntry } from '@sessionplane/protocol';

export const SLOT_DEFAULT_LABEL = 'Default (first enabled model of this family)';
export const SLOT_OTHER_LABEL = 'Other...';
export const SLOT_CUSTOM_ID_SUFFIX = 'custom model ID';
const DEFAULT_VALUE = '\u0000default';
const OTHER_VALUE = '\u0000other';

export interface SlotModelSelectProps {
  label: string;
  /** Lowercase family name used to list matching models first. */
  family: string;
  value: string;
  /** Catalog entries; unavailable ones are not offered. */
  catalog: readonly ModelCatalogEntry[];
  onChange(value: string): void;
}

function entryLabel(entry: ModelCatalogEntry): string {
  return entry.displayName !== undefined && entry.displayName !== entry.id ? `${entry.displayName} (${entry.id})` : entry.id;
}

/** Select of enabled catalog models with a default option and an Other option that reveals a free-text ID input. */
export function SlotModelSelect(props: SlotModelSelectProps): JSX.Element {
  const [otherChosen, setOtherChosen] = useState(false);
  const enabled = props.catalog.filter(entry => entry.unavailable === undefined);
  const matches = (entry: ModelCatalogEntry): boolean => `${entry.id} ${entry.displayName ?? ''}`.toLowerCase().includes(props.family);
  const ordered = [...enabled.filter(matches), ...enabled.filter(entry => !matches(entry))];
  const inCatalog = enabled.some(entry => entry.id === props.value);
  const other = otherChosen || (props.value !== '' && !inCatalog);
  const selected = other ? OTHER_VALUE : props.value === '' ? DEFAULT_VALUE : props.value;
  const choose = (next: string): void => {
    if (next === OTHER_VALUE) { setOtherChosen(true); return; }
    setOtherChosen(false);
    props.onChange(next === DEFAULT_VALUE ? '' : next);
  };
  return <div className="field">
    <label>{props.label}
      <select value={selected} onChange={event => choose(event.target.value)}>
        <option value={DEFAULT_VALUE}>{SLOT_DEFAULT_LABEL}</option>
        {ordered.map(entry => <option key={entry.id} value={entry.id}>{entryLabel(entry)}</option>)}
        <option value={OTHER_VALUE}>{SLOT_OTHER_LABEL}</option>
      </select>
    </label>
    {other && <label>{props.label} {SLOT_CUSTOM_ID_SUFFIX}
      <input value={props.value} onChange={event => props.onChange(event.target.value)} />
    </label>}
  </div>;
}
