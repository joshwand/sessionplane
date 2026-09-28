// Real (non-test) fetchers for the startup model-list catalog fetch (TASK-97
// AC #3): server.ts calls one of these, in the background after listen(),
// for each provider that has nothing in modelListCache/model-list-cache.json
// yet. Each fetch runs a short-lived, disposable process purely to read that
// provider's model catalog -- no session is created and no profile is
// applied -- and is bounded by STARTUP_MODEL_LIST_FETCH_TIMEOUT_MS so a
// wedged CLI cannot run forever in the background. server.ts already never
// awaits these before returning from listen(), so this bound only protects
// the background fetch itself, never daemon startup.

import { homedir } from 'node:os';

import type { ModelChoice } from './runners/runner.js';
import { fetchClaudeModelList } from './runners/claude-sdk.js';
import { CodexAppServerTransport } from './runners/codex-app-server.js';
import { parseCodexModelList } from './runners/codex.js';

/** Bounds each provider's startup model-list fetch. */
export const STARTUP_MODEL_LIST_FETCH_TIMEOUT_MS = 20_000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * Claude: fetchClaudeModelList started in the user's home directory rather
 * than any session's folder -- the same "private parking directory, never
 * the session's own" pattern the SDK's own prewarm() spare-process pool
 * documents. See fetchClaudeModelList's own comment for why this makes no
 * turn and no Anthropic API call, why only 'user' settings are loaded, and
 * why it never persists a session transcript.
 *
 * The timeout is passed straight into fetchClaudeModelList rather than
 * wrapped around it here: that function's own abortController is what
 * actually tears the CLI child process down on expiry (Options.abortController:
 * "the query will stop and clean up resources"), so the bound has to live
 * inside it. Wrapping only the outer promise in a race, as this used to do,
 * left `await handle.supportedModels()` permanently pending on a timeout --
 * its `finally` (input.close()/interrupt()/drain) never ran, and the CLI
 * child process leaked for the rest of the daemon's lifetime.
 */
export function fetchClaudeModelListAtStartup(): Promise<ModelChoice[]> {
  return fetchClaudeModelList(homedir(), STARTUP_MODEL_LIST_FETCH_TIMEOUT_MS);
}

/**
 * Codex: one 'model/list' app-server request over a fresh transport with no
 * thread ever created -- the same request CodexRunner.listModels() makes on
 * a live thread's own transport, parsed with the same shared helper.
 *
 * Unlike the Claude path, wrapping the outer promise in withTimeout here is
 * safe: on expiry this function's own `await` rejects at the bound, which
 * runs the `finally` below immediately -- `transport.close()` sends SIGTERM
 * to the app-server child right away (codex-app-server.ts) and also rejects
 * any still-pending `request()` promise via its internal `fail()`, so
 * nothing is left dangling either as a live process or an unsettled promise.
 */
export async function fetchCodexModelListAtStartup(): Promise<ModelChoice[]> {
  const transport = new CodexAppServerTransport();
  try {
    return await withTimeout(
      (async () => {
        await transport.connect();
        return parseCodexModelList(await transport.request('model/list', {}));
      })(),
      STARTUP_MODEL_LIST_FETCH_TIMEOUT_MS,
      'codex startup model list fetch',
    );
  } finally {
    transport.close();
  }
}
