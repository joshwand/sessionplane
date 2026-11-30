// Opt-in Enter-to-visible latency tracing. Marks are wall-clock milliseconds
// logged as one JSON line per hop, keyed by the client message id.

/** Environment variable that enables latency tracing in the extension host. */
export const LATENCY_TRACE_ENV = 'SESSIONPLANE_TRACE_LATENCY';

export const LATENCY_TRACE_ENABLED = process.env[LATENCY_TRACE_ENV] === '1';

/** One JSON log line for a hop's marks. */
export function formatLatencyTrace(
  hop: 'webview' | 'extension',
  id: string,
  marks: Record<string, number>,
  outcome?: 'ok' | 'retried' | 'failed',
  appendedItemId?: string,
): string {
  return `latency-trace ${JSON.stringify({ hop, id, marks, ...(outcome !== undefined ? { outcome } : {}), ...(appendedItemId !== undefined ? { appendedItemId } : {}) })}`;
}
