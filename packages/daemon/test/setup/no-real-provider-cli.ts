// TASK-110: constructing a DaemonServer with no DaemonServerOptions.modelListFetchers
// override makes it compute the real, gated startup fetchers
// (server.ts computeDefaultModelListFetchers) on listen(). On a machine where
// claude/codex are installed and authenticated, that spawns the real CLIs --
// with the developer's own user settings, hooks, and credentials -- from
// every one of the ~41 daemon test files that construct a server this way.
// Only model-list-startup-fetch.test.ts injects its own fakes.
//
// This setup file (wired in via vitest.config.ts's `test.setupFiles`, so it
// runs before every daemon test file) makes that default safe in two ways:
//
// 1. It replaces the two startup fetchers from model-list-fetch.js with
//    no-op stand-ins that resolve to an empty model list and never touch a
//    real process, network socket, or credential. Tests that inject their
//    own fetchers via DaemonServerOptions.modelListFetchers are unaffected --
//    server.ts always prefers modelListFetcherOverrides over the computed
//    default. Tests about the fetchers themselves (fetch-claude-model-list.test.ts)
//    mock the SDK's query() directly rather than importing this module, so
//    they are unaffected too.
//
// 2. As a second line of defense for any path that reaches for the real
//    executable directly (not through model-list-fetch.js), it wraps
//    node:child_process's spawn/execFile/execFileSync so that launching the
//    *real*, installed `claude` or `codex` binary throws immediately with a
//    loud, specific error instead of silently succeeding. It only matches the
//    executables findClaudeExecutable()/findCodexExecutable() resolve from
//    the ambient environment at setup time -- before any test overrides
//    SESSIONPLANE_CLAUDE_EXECUTABLE/SESSIONPLANE_CODEX_EXECUTABLE -- so tests that
//    point those env vars (or CodexAppServerTransport.spawnProcess) at a
//    fixture script keep working: their fixture is a different path, and its
//    basename ('fake-codex-app-server.mjs') is neither 'claude' nor 'codex'.
//    Spawns of node itself, git, ps, or any other tool are untouched.

import { accessSync, constants } from 'node:fs';
import { basename, delimiter, join } from 'node:path';
import { promisify } from 'node:util';

import { vi } from 'vitest';

vi.mock('../../src/model-list-fetch.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/model-list-fetch.js')>();
  return {
    ...actual,
    fetchClaudeModelListAtStartup: vi.fn(async () => []),
    fetchCodexModelListAtStartup: vi.fn(async () => []),
  };
});

/**
 * Disarmed until the real executable paths below are resolved, so that
 * resolving them (which itself calls the mocked execFileSync, see below)
 * cannot trip the guard on its own bootstrap.
 */
const guardState: { armed: boolean; claude: string | undefined; codex: string | undefined } = {
  armed: false,
  claude: undefined,
  codex: undefined,
};

function realProviderNamed(command: string): string | undefined {
  if (!guardState.armed) return undefined;
  if (command === guardState.claude || (guardState.claude !== undefined && basename(command) === 'claude')) {
    return 'claude';
  }
  if (command === guardState.codex || (guardState.codex !== undefined && basename(command) === 'codex')) {
    return 'codex';
  }
  return undefined;
}

/**
 * Shared by both mocks below -- '@anthropic-ai/claude-agent-sdk' imports the
 * bare `"child_process"` specifier rather than `"node:child_process"`
 * (confirmed by reading its bundled core.mjs), and vitest's module
 * interceptor treats the two specifiers as distinct mock registrations, so a
 * guard registered on only one of them lets the SDK's own spawn straight
 * through. Both need the exact same wrapping.
 */
function guardedChildProcess(
  actual: typeof import('node:child_process'),
): typeof import('node:child_process') {
  function guard(command: string): void {
    const provider = realProviderNamed(command);
    if (provider === undefined) return;
    throw new Error(
      `TASK-110 guard: a daemon test tried to spawn the real ${provider} CLI (${command}). ` +
        'Daemon tests must never launch a real provider CLI: inject DaemonServerOptions.modelListFetchers, ' +
        'point SESSIONPLANE_CLAUDE_EXECUTABLE/SESSIONPLANE_CODEX_EXECUTABLE or CodexAppServerTransport.spawnProcess at a ' +
        'fixture, or mock the SDK/transport the way fetch-claude-model-list.test.ts and codex-runner.test.ts do.',
    );
  }

  // worktree.ts does `promisify(execFile)` and destructures the resolved
  // `{ stdout, stderr }`. Node's real execFile carries a
  // `util.promisify.custom` implementation that returns exactly that shape;
  // a plain wrapper function without it falls back to promisify's generic
  // single-callback-argument handling and silently resolves with just
  // stdout, which broke every git-backed worktree test the first time this
  // guard shipped. Carrying the custom symbol over keeps promisify(execFile)
  // working the same as the unwrapped function.
  const execFileMock = ((...args: Parameters<typeof actual.execFile>) => {
    guard(String(args[0]));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (actual.execFile as any)(...args);
  }) as typeof actual.execFile;
  const promisifyCustom = (actual.execFile as unknown as Record<symbol, unknown>)[promisify.custom];
  if (promisifyCustom !== undefined) {
    (execFileMock as unknown as Record<symbol, unknown>)[promisify.custom] = promisifyCustom;
  }

  return {
    ...actual,
    spawn: ((...args: Parameters<typeof actual.spawn>) => {
      guard(String(args[0]));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (actual.spawn as any)(...args);
    }) as typeof actual.spawn,
    execFile: execFileMock,
    execFileSync: ((...args: Parameters<typeof actual.execFileSync>) => {
      guard(String(args[0]));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (actual.execFileSync as any)(...args);
    }) as typeof actual.execFileSync,
  };
}

vi.mock('node:child_process', async (importOriginal) => guardedChildProcess(await importOriginal()));
vi.mock('child_process', async (importOriginal) => guardedChildProcess(await importOriginal()));

// Deliberately reimplemented here rather than imported from
// runners/claude-sdk.js / runners/codex-executable.js: importing either of
// those from this setup file would pull in '@anthropic-ai/claude-agent-sdk'
// (claude-sdk.js imports it at module scope) before a test file's own
// `vi.mock('@anthropic-ai/claude-agent-sdk', ...)` gets a chance to register
// -- vi.mock only intercepts a module's *first* import, and this setup file
// runs first. fetch-claude-model-list.test.ts hit exactly that: its SDK mock
// silently stopped applying once this setup file imported claude-sdk.js for
// findClaudeExecutable(). Resolving the paths locally, using only node:fs and
// node:child_process, avoids importing any daemon source module here at all.

/**
 * Mirrors findClaudeExecutable() in runners/claude-sdk.ts. Imports
 * node:child_process dynamically, at call time, rather than statically at
 * the top of this file: a static import from a module this same file also
 * calls vi.mock() on trips vitest's hoisting (vi.mock calls, and the mocked
 * module's own bindings, are hoisted above all imports, including this
 * file's own), which surfaced as "Cannot access '__vi_import_N__' before
 * initialization" the first time this guard shipped.
 */
async function resolveRealClaudePath(): Promise<string | undefined> {
  const override = process.env['SESSIONPLANE_CLAUDE_EXECUTABLE'];
  if (override !== undefined) {
    try {
      accessSync(override, constants.X_OK);
      return override;
    } catch {
      // fall through to PATH resolution
    }
  }
  try {
    const { execFileSync } = await import('node:child_process');
    const found = execFileSync('/bin/sh', ['-lc', 'command -v claude'], {
      encoding: 'utf8',
      timeout: 10_000,
    }).trim();
    return found.length > 0 ? found : undefined;
  } catch {
    return undefined;
  }
}

/** Mirrors resolveCodexExecutable()/findExecutable() in runners/codex-executable.ts. */
function resolveRealCodexPath(): string | undefined {
  const name = process.env['SESSIONPLANE_CODEX_EXECUTABLE'] ?? 'codex';
  if (name.includes('/') || name.includes('\\')) {
    try {
      accessSync(name, constants.X_OK);
      return name;
    } catch {
      return undefined;
    }
  }
  for (const dir of (process.env['PATH'] ?? '').split(delimiter)) {
    if (dir === '') continue;
    const full = join(dir, name);
    try {
      accessSync(full, constants.X_OK);
      return full;
    } catch {
      // try the next PATH entry
    }
  }
  return undefined;
}

guardState.claude = await resolveRealClaudePath();
guardState.codex = resolveRealCodexPath();
guardState.armed = true;
