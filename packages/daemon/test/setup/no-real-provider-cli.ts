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
//    VSAGENT_CLAUDE_EXECUTABLE/VSAGENT_CODEX_EXECUTABLE -- so tests that
//    point those env vars (or CodexAppServerTransport.spawnProcess) at a
//    fixture script keep working: their fixture is a different path, and its
//    basename ('fake-codex-app-server.mjs') is neither 'claude' nor 'codex'.
//    Spawns of node itself, git, ps, or any other tool are untouched.

import { execFileSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { basename, delimiter, join } from 'node:path';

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

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();

  function guard(command: string): void {
    const provider = realProviderNamed(command);
    if (provider === undefined) return;
    throw new Error(
      `TASK-110 guard: a daemon test tried to spawn the real ${provider} CLI (${command}). ` +
        'Daemon tests must never launch a real provider CLI: inject DaemonServerOptions.modelListFetchers, ' +
        'point VSAGENT_CLAUDE_EXECUTABLE/VSAGENT_CODEX_EXECUTABLE or CodexAppServerTransport.spawnProcess at a ' +
        'fixture, or mock the SDK/transport the way fetch-claude-model-list.test.ts and codex-runner.test.ts do.',
    );
  }

  return {
    ...actual,
    spawn: ((...args: Parameters<typeof actual.spawn>) => {
      guard(String(args[0]));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (actual.spawn as any)(...args);
    }) as typeof actual.spawn,
    execFile: ((...args: Parameters<typeof actual.execFile>) => {
      guard(String(args[0]));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (actual.execFile as any)(...args);
    }) as typeof actual.execFile,
    execFileSync: ((...args: Parameters<typeof actual.execFileSync>) => {
      guard(String(args[0]));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (actual.execFileSync as any)(...args);
    }) as typeof actual.execFileSync,
  };
});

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

/** Mirrors findClaudeExecutable() in runners/claude-sdk.ts. */
function resolveRealClaudePath(): string | undefined {
  const override = process.env['VSAGENT_CLAUDE_EXECUTABLE'];
  if (override !== undefined) {
    try {
      accessSync(override, constants.X_OK);
      return override;
    } catch {
      // fall through to PATH resolution
    }
  }
  try {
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
  const name = process.env['VSAGENT_CODEX_EXECUTABLE'] ?? 'codex';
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

guardState.claude = resolveRealClaudePath();
guardState.codex = resolveRealCodexPath();
guardState.armed = true;
