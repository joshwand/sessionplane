// How a resolved provider profile reaches each substrate.
//
// Claude: through the SDK's Options.env, which REPLACES the child environment,
// so the overlay must arrive already merged onto the daemon's own env — and an
// unprofiled session must leave the option unset entirely, or the child loses
// PATH and HOME. Codex: the credential as an env overlay on the child process,
// the endpoint as `-c` config overrides after the app-server subcommand.

import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import { describe, expect, it, vi } from 'vitest';

import { appServerArgs, CodexAppServerTransport } from '../src/runners/codex-app-server.js';
import { CodexRunner } from '../src/runners/codex.js';
import { resolveProfile } from '../src/provider-profile.js';
import type { RunnerEvents } from '../src/runners/runner.js';
import { OPENROUTER_PRESET } from '@sessionplane/protocol';

const queryCalls: { options: Record<string, unknown> }[] = [];

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    query: (args: { options: Record<string, unknown> }) => {
      queryCalls.push(args);
      // The runner iterates the handle in its consume loop; an immediately
      // finished stream keeps start() honest without a live process.
      return (async function* () {})();
    },
  };
});

const { ClaudeSdkRunner } = await import('../src/runners/claude-sdk.js');

const noopEvents: RunnerEvents = {
  onStatus: () => {},
  onDelta: () => {},
  onPermissionRequest: () => {},
  onPermissionResolved: () => {},
};

const SECRET = 'sk-wiring-test-secret';

function resolved(harness: 'claude' | 'codex') {
  return resolveProfile({ harness, profile: OPENROUTER_PRESET, secret: SECRET, ambient: {} });
}

describe('ClaudeSdkRunner profile wiring', () => {
  it('launches with the profile env merged onto the inherited environment', async () => {
    queryCalls.length = 0;
    const runner = new ClaudeSdkRunner(noopEvents);
    await runner.start({ sessionId: 's1', cwd: '/tmp', fresh: true, profile: resolved('claude') });
    const env = queryCalls[0]?.options['env'] as Record<string, string>;
    expect(env['ANTHROPIC_BASE_URL']).toBe('https://openrouter.ai/api');
    expect(env['ANTHROPIC_AUTH_TOKEN']).toBe(SECRET);
    expect(env['ANTHROPIC_API_KEY']).toBe('');
    // Options.env replaces the child environment, so the merge must have
    // carried the daemon's own PATH or the child could not exec anything.
    expect(env['PATH']).toBe(process.env['PATH']);
    await runner.stop();
  });

  it('leaves Options.env unset for an unprofiled session', async () => {
    queryCalls.length = 0;
    const runner = new ClaudeSdkRunner(noopEvents);
    await runner.start({ sessionId: 's2', cwd: '/tmp', fresh: true });
    expect(queryCalls[0]?.options).not.toHaveProperty('env');
    await runner.stop();
  });
});

class FakeProcess extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  constructor() {
    super();
    let buffer = '';
    this.stdin.on('data', (chunk) => {
      buffer += String(chunk);
      for (;;) {
        const newline = buffer.indexOf('\n');
        if (newline < 0) break;
        const message = JSON.parse(buffer.slice(0, newline)) as Record<string, unknown>;
        buffer = buffer.slice(newline + 1);
        if (message['method'] === 'initialize') {
          this.stdout.write(`${JSON.stringify({ id: message['id'], result: {} })}\n`);
        }
        if (message['method'] === 'thread/start') {
          this.stdout.write(
            `${JSON.stringify({ id: message['id'], result: { thread: { id: 't1' } } })}\n`,
          );
        }
      }
    });
  }
  kill(): boolean {
    return true;
  }
}

describe('CodexRunner profile wiring', () => {
  function capture(): {
    runner: CodexRunner;
    seen: { env?: NodeJS.ProcessEnv; configOverrides?: readonly string[] }[];
  } {
    const seen: { env?: NodeJS.ProcessEnv; configOverrides?: readonly string[] }[] = [];
    const runner = new CodexRunner(noopEvents, (handlers) => {
      seen.push({
        ...(handlers.env !== undefined ? { env: handlers.env } : {}),
        ...(handlers.configOverrides !== undefined
          ? { configOverrides: handlers.configOverrides }
          : {}),
      });
      return new CodexAppServerTransport({
        spawnProcess: () => new FakeProcess() as never,
        ...handlers,
      });
    });
    return { runner, seen };
  }

  it('hands the transport the credential env and the -c overrides', async () => {
    const { runner, seen } = capture();
    await runner.start({ sessionId: 's3', cwd: '/tmp', fresh: true, profile: resolved('codex') });
    expect(seen[0]?.env).toEqual({ OPENROUTER_API_KEY: SECRET });
    expect(seen[0]?.configOverrides).toEqual([
      'model_providers.openrouter.name=OpenRouter',
      'model_providers.openrouter.base_url=https://openrouter.ai/api/v1',
      'model_providers.openrouter.env_key=OPENROUTER_API_KEY',
      'model_providers.openrouter.wire_api=responses',
      'model_provider=openrouter',
    ]);
    await runner.stop();
  });

  it('passes neither for an unprofiled session', async () => {
    const { runner, seen } = capture();
    await runner.start({ sessionId: 's4', cwd: '/tmp', fresh: true });
    expect(seen[0]).toEqual({});
    await runner.stop();
  });
});

describe('appServerArgs', () => {
  it('renders overrides as -c flags after the subcommand', () => {
    expect(appServerArgs(['a=1', 'b=2'])).toEqual(['app-server', '-c', 'a=1', '-c', 'b=2']);
    expect(appServerArgs()).toEqual(['app-server']);
    expect(appServerArgs([])).toEqual(['app-server']);
  });
});
