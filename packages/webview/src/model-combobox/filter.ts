import type { ModelPricing, ModelShortlist, ModelUnavailable } from '@sessionplane/protocol';

/** Neutral model shape shared by every host of the combobox. */
export interface ModelComboboxItem {
  id: string;
  displayName?: string;
  description?: string;
  contextLength?: number;
  pricing?: ModelPricing;
  /** Why the model cannot be chosen; the row is listed greyed out and is not selectable. */
  unavailable?: ModelUnavailable;
  /** An ID the catalog no longer contains; listed with the saved-ID suffix and muted style. */
  saved?: boolean;
}

/** One listed row; `missing` marks the synthetic row for a value absent from the catalog. */
export interface ComboboxRow {
  kind: 'empty' | 'item' | 'footer';
  id: string;
  item?: ModelComboboxItem;
  missing?: boolean;
  /** An ID listed from the shortlist that the catalog does not contain. */
  saved?: boolean;
  /** Footer rows: size of the full catalog. */
  total?: number;
}

/** ID of the non-selectable "Type to search all N models" row. */
export const FOOTER_ROW_ID = '__model-combobox-footer__';

const THOUSAND = 1_000;
const MILLION = 1_000_000;
const PRICE_MAX_FRACTION_DIGITS = 4;
const CREDIT_FORMAT = new Intl.NumberFormat('en-US', { maximumFractionDigits: PRICE_MAX_FRACTION_DIGITS, useGrouping: false });
const PRICE_FORMAT = new Intl.NumberFormat('en-US', { maximumFractionDigits: PRICE_MAX_FRACTION_DIGITS, useGrouping: false });

/** First occurrence of each ID wins, in catalog order. */
export function dedupeItems(items: readonly ModelComboboxItem[]): ModelComboboxItem[] {
  const seen = new Set<string>();
  const out: ModelComboboxItem[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

function trimNumber(value: number): string {
  return String(Math.round(value * 10) / 10);
}

/** Compact token count: 200000 -> "200K", 1000000 -> "1M". */
export function formatContextLength(tokens: number): string {
  const thousands = trimNumber(tokens / THOUSAND);
  if (tokens >= MILLION || Number(thousands) >= THOUSAND) return `${trimNumber(tokens / MILLION)}M`;
  if (tokens >= THOUSAND) return `${thousands}K`;
  return String(tokens);
}

function formatPrice(dollars: number): string {
  if (dollars === 0) return 'free';
  return `$${PRICE_FORMAT.format(dollars)}`;
}

/** "$3 / $15 per M tokens" (input / output); a zero price reads "free". */
export function formatPricing(pricing: ModelPricing): string {
  const usd = `${formatPrice(pricing.inputPerMillionTokens)} / ${formatPrice(pricing.outputPerMillionTokens)}`;
  if (pricing.credits === undefined) return `${usd} per M tokens`;
  return `${usd} per M (${CREDIT_FORMAT.format(pricing.credits.inputPerMillionTokens)} / ${CREDIT_FORMAT.format(pricing.credits.outputPerMillionTokens)} credits)`;
}

/** True when the row is an item whose model is listed but cannot be chosen. */
export function isUnavailableRow(row: ComboboxRow): boolean {
  return row.kind === 'item' && row.item?.unavailable !== undefined;
}

/** Reason text for an unavailable model: its message, else its code. */
export function unavailableReason(unavailable: ModelUnavailable): string {
  return unavailable.message !== undefined && unavailable.message !== '' ? unavailable.message : unavailable.code;
}

/** Stable partition that moves unavailable item rows after every other row except the footer. */
function unavailableLast(rows: ComboboxRow[]): ComboboxRow[] {
  const footer = rows.filter(row => row.kind === 'footer');
  const rest = rows.filter(row => row.kind !== 'footer');
  return [...rest.filter(row => !isUnavailableRow(row)), ...rest.filter(isUnavailableRow), ...footer];
}

/** Case-insensitive substring match over ID and display name. */
export function matchesQuery(item: ModelComboboxItem, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === '') return true;
  return item.id.toLowerCase().includes(needle) || (item.displayName ?? '').toLowerCase().includes(needle);
}

export interface BuildRowsInput {
  items: readonly ModelComboboxItem[];
  value: string;
  query: string;
  emptyOption?: { label: string; selectable: boolean };
  /** With an empty query, list only these IDs (in order) followed by a footer row. */
  shortlistIds?: readonly string[];
}

export interface BuiltRows {
  rows: ComboboxRow[];
  /** True when a query is active and nothing but the retained current selection remains. */
  noOtherMatches: boolean;
  /** Index of the first matching row that is neither the empty option nor the retained current/missing row; 0 if none. */
  firstMatchIndex: number;
}

/** Rows for the listbox: optional empty row, the current value (always kept), then matches in catalog order. */
export function buildRows({ items, value, query, emptyOption, shortlistIds }: BuildRowsInput): BuiltRows {
  const unique = dedupeItems(items);
  const rows: ComboboxRow[] = [];
  if (emptyOption !== undefined) rows.push({ kind: 'empty', id: '' });
  if (shortlistIds !== undefined && query.trim() === '') {
    const byId = new Map(unique.map(item => [item.id, item]));
    const ids = [...new Set([...(value !== '' ? [value] : []), ...shortlistIds])];
    for (const id of ids) {
      const item = byId.get(id);
      if (item !== undefined) rows.push({ kind: 'item', id, item });
      else rows.push(id === value ? { kind: 'item', id, missing: true } : { kind: 'item', id, saved: true });
    }
    rows.push({ kind: 'footer', id: FOOTER_ROW_ID, total: unique.length });
    return { rows: unavailableLast(rows), noOtherMatches: false, firstMatchIndex: 0 };
  }
  if (value !== '' && !unique.some(item => item.id === value)) rows.push({ kind: 'item', id: value, missing: true });
  let others = 0;
  for (const item of unique) {
    if (item.id === value) rows.push({ kind: 'item', id: item.id, item });
    else if (matchesQuery(item, query)) { rows.push({ kind: 'item', id: item.id, item }); if (item.unavailable === undefined) others += 1; }
  }
  const sorted = unavailableLast(rows);
  const firstMatchIndex = sorted.findIndex(row => row.kind === 'item' && row.item !== undefined && row.id !== value && !isUnavailableRow(row));
  return { rows: sorted, noOtherMatches: query.trim() !== '' && others === 0, firstMatchIndex: Math.max(0, firstMatchIndex) };
}

/** Shortlist with `modelId` starred (appended, deduped) or unstarred; recents are untouched. */
export function applyStar(shortlist: ModelShortlist, modelId: string, starred: boolean): ModelShortlist {
  const rest = shortlist.starred.filter(id => id !== modelId);
  return { ...shortlist, starred: starred ? [...rest, modelId] : rest };
}
