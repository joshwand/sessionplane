// How a context-window reading is written out. It lives apart from the
// components that draw it because the sidebar's row model reads it too, and a
// pure model module has no business importing a React component to get at a
// string formatter.

import type { ContextUsage } from '@sessionplane/protocol';

/** Token counts at or above this render in thousands ("12k"). */
const TOKENS_PER_KILOTOKEN = 1000;
/** Ratio-to-percentage multiplier for the meter; also the displayed ceiling. */
const PERCENT_SCALE = 100;

export function formatTokens(tokens: number): string {
  if (tokens >= TOKENS_PER_KILOTOKEN) {
    return `${Math.round(tokens / TOKENS_PER_KILOTOKEN)}k`;
  }
  return String(tokens);
}

/** "12k / 200k · 6%", or "12k tokens" when the window size is unknown. */
export function contextMeterText(usage: ContextUsage): string {
  if (usage.maxTokens === undefined || usage.maxTokens <= 0) {
    return `${formatTokens(usage.usedTokens)} tokens`;
  }
  const percentage = Math.min(
    PERCENT_SCALE,
    Math.round((usage.usedTokens / usage.maxTokens) * PERCENT_SCALE),
  );
  return `${formatTokens(usage.usedTokens)} / ${formatTokens(usage.maxTokens)} · ${percentage}%`;
}
