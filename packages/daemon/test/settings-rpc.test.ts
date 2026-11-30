// sessions.settings over the full RPC path, against fixture settings files.
//
// The user tier is pointed at the fixture by CLAUDE_CONFIG_DIR, which the
// daemon sets around the resolve call; the first test characterizes that the
// SDK honors it, since everything else here depends on it. The managed policy
// tier reads real system locations and cannot be pointed at a fixture, so
// assertions only ever look for fixture keys.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { mangleProjectPath } from '@sessionplane/transcript';

import { DaemonServer } from '../src/server.js';
import type {
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';

const fixtureRoot = realpathSync(mkdtempSync(join(tmpdir(), 'sessionplane-settings-')));
const CLAUDE_DIR = join(fixtureRoot, '.claude');
const CHAIN_PROJECT = join(fixtureRoot, 'chain');
const MODE_PROJECT = join(fixtureRoot, 'mode');
const CHAIN_SESSION = 'aaaaaaaa-5555-6666-7777-888888888888';
const MODE_SESSION = 'bbbbbbbb-5555-6666-7777-888888888888';
const UNKNOWN_SESSION = 'cccccccc-5555-6666-7777-888888888888';
const RUNNER_MODEL = 'runner-chosen-model';
const RUNNER_MODE = 'acceptEdits';
const REDACTED = '<redacted>';

interface SettingsEntry {
  key: string;
  value: unknown;
  source: string;
  path?: string;
}

interface SettingsResult {
  cwd: string;
  entries: SettingsEntry[];
  overrides: { model?: string; permissionMode?: string };
}

/** Reports a model and permission mode on start so runnerState has overrides. */
class FakeRunner implements Runner {
  readonly kind = 'fake';
  status: RunnerStatus = 'starting';
  startOptions: RunnerStartOptions | undefined;
  constructor(readonly events: RunnerEvents) {}
  async start(options: RunnerStartOptions): Promise<void> {
    this.startOptions = options;
    this.status = 'idle';
    this.events.onStatus('idle');
    this.events.onModelChanged?.(RUNNER_MODEL);
    this.events.onPermissionModeChanged?.(RUNNER_MODE);
  }
  async setPermissionMode(): Promise<void> {}
  send(): void {}
  respondPermission(): boolean {
    return false;
  }
  async interrupt(): Promise<void> {}
  async stop(): Promise<void> {
    this.status = 'exited';
  }
}

/** One-line transcript so the session service discovers a cold session at `cwd`. */
function writeTranscript(sessionId: string, cwd: string): void {
  const dir = join(CLAUDE_DIR, 'projects', mangleProjectPath(cwd));
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${sessionId}.jsonl`),
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      parentUuid: null,
      sessionId,
      cwd,
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: 'hello' },
    }) + '\n',
  );
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2));
}

let server: DaemonServer;
let port: number;
let token: string;

beforeAll(async () => {
  mkdirSync(CLAUDE_DIR, { recursive: true });
  writeJson(join(CLAUDE_DIR, 'settings.json'), {
    model: 'user-model',
    includeCoAuthoredBy: false,
    env: { USER_ONLY: 'from-user' },
    permissions: { allow: ['Read(//tmp/**)'], defaultMode: 'plan' },
  });

  mkdirSync(join(CHAIN_PROJECT, '.claude'), { recursive: true });
  writeJson(join(CHAIN_PROJECT, '.claude', 'settings.json'), {
    model: 'project-model',
    permissions: { allow: ['Bash(ls:*)'], defaultMode: 'bypassPermissions' },
    env: { PLAIN_VALUE: 'visible', MY_SECRET: 'do-not-show' },
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo hi' }] }] },
  });
  writeJson(join(CHAIN_PROJECT, '.claude', 'settings.local.json'), { model: 'local-model' });

  mkdirSync(join(MODE_PROJECT, '.claude'), { recursive: true });
  writeJson(join(MODE_PROJECT, '.claude', 'settings.json'), {
    permissions: { defaultMode: 'plan' },
  });

  writeTranscript(CHAIN_SESSION, CHAIN_PROJECT);
  writeTranscript(MODE_SESSION, MODE_PROJECT);

  server = new DaemonServer({
    claudeDir: CLAUDE_DIR,
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    stateDir: join(fixtureRoot, '.sessionplane'),
  });
  server.runnerFactory = (events) => new FakeRunner(events);
  const info = await server.listen();
  port = info.port;
  token = info.token;
});

afterAll(async () => {
  await server.close();
  rmSync(fixtureRoot, { recursive: true, force: true });
});

async function connect() {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  let nextId = 1;
  const pending = new Map<
    number,
    (v: { result?: unknown; error?: { code: number; message: string } }) => void
  >();
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) pending.get(m.id)?.(m);
  });
  return {
    close: () => socket.close(),
    async call<T>(method: string, params: unknown = {}): Promise<T> {
      const id = nextId++;
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      const response = await new Promise<{
        result?: unknown;
        error?: { code: number; message: string };
      }>((resolve) => pending.set(id, resolve));
      if (response.error) throw new Error(`${response.error.code}: ${response.error.message}`);
      return response.result as T;
    },
  };
}

function find(entries: SettingsEntry[], key: string): SettingsEntry | undefined {
  return entries.find((e) => e.key === key);
}

function all(entries: SettingsEntry[], key: string): SettingsEntry[] {
  return entries.filter((e) => e.key === key);
}

describe('sessions.settings', () => {
  it('characterization: the SDK resolves the user tier from CLAUDE_CONFIG_DIR', async () => {
    const client = await connect();
    const result = await client.call<SettingsResult>('sessions.settings', {
      sessionId: CHAIN_SESSION,
    });
    // includeCoAuthoredBy exists only in the fixture user-tier file, so seeing
    // it attributed to that path proves the override reached the SDK.
    const coAuthored = find(result.entries, 'includeCoAuthoredBy');
    expect(coAuthored).toBeDefined();
    expect(coAuthored?.source).toBe('user');
    expect(coAuthored?.path).toBe(join(CLAUDE_DIR, 'settings.json'));
    client.close();
  });

  it('reports the winning tier per key: local beats project beats user', async () => {
    const client = await connect();
    const { cwd, entries } = await client.call<SettingsResult>('sessions.settings', {
      sessionId: CHAIN_SESSION,
    });
    expect(cwd).toBe(CHAIN_PROJECT);

    const model = find(entries, 'model');
    expect(model?.value).toBe('local-model');
    expect(model?.source).toBe('local');
    expect(model?.path).toBe(join(CHAIN_PROJECT, '.claude', 'settings.local.json'));

    const hooks = find(entries, 'hooks');
    expect(hooks?.value).toEqual({ PreToolUse: 1 });
    expect(hooks?.source).toBe('project');
    expect(hooks?.path).toBe(join(CHAIN_PROJECT, '.claude', 'settings.json'));
    client.close();
  });

  it('splits concatenated permission lists across their contributing tiers', async () => {
    const client = await connect();
    const { entries } = await client.call<SettingsResult>('sessions.settings', {
      sessionId: CHAIN_SESSION,
    });
    const allowRows = all(entries, 'permissions.allow');
    expect(allowRows).toContainEqual({
      key: 'permissions.allow',
      value: ['Read(//tmp/**)'],
      source: 'user',
      path: join(CLAUDE_DIR, 'settings.json'),
    });
    expect(allowRows).toContainEqual({
      key: 'permissions.allow',
      value: ['Bash(ls:*)'],
      source: 'project',
      path: join(CHAIN_PROJECT, '.claude', 'settings.json'),
    });
    client.close();
  });

  it('falls back to the highest trusted tier when the winning tier escalates', async () => {
    const client = await connect();
    // CHAIN_PROJECT's project-tier settings.json sets defaultMode to the
    // escalating 'bypassPermissions', which filterEscalatingDefaultMode
    // rejects since a repo-committed file may not set it. The user tier's
    // 'plan' should surface instead of the row disappearing entirely.
    const escalating = await client.call<SettingsResult>('sessions.settings', {
      sessionId: CHAIN_SESSION,
    });
    const fallback = find(escalating.entries, 'permissions.defaultMode');
    expect(fallback?.value).toBe('plan');
    expect(fallback?.source).toBe('user');
    expect(fallback?.path).toBe(join(CLAUDE_DIR, 'settings.json'));

    const safe = await client.call<SettingsResult>('sessions.settings', {
      sessionId: MODE_SESSION,
    });
    const mode = find(safe.entries, 'permissions.defaultMode');
    expect(mode?.value).toBe('plan');
    expect(mode?.source).toBe('project');
    expect(mode?.path).toBe(join(MODE_PROJECT, '.claude', 'settings.json'));
    client.close();
  });

  it('redacts env values by variable name and attributes each to its own tier', async () => {
    const client = await connect();
    const { entries } = await client.call<SettingsResult>('sessions.settings', {
      sessionId: CHAIN_SESSION,
    });
    expect(find(entries, 'env.MY_SECRET')?.value).toBe(REDACTED);
    expect(find(entries, 'env.PLAIN_VALUE')?.value).toBe('visible');
    expect(find(entries, 'env.PLAIN_VALUE')?.source).toBe('project');
    expect(find(entries, 'env.USER_ONLY')?.value).toBe('from-user');
    expect(find(entries, 'env.USER_ONLY')?.source).toBe('user');
    client.close();
  });

  it('reports no overrides for a cold session and the runner facts once attached', async () => {
    const client = await connect();
    const cold = await client.call<SettingsResult>('sessions.settings', {
      sessionId: MODE_SESSION,
    });
    expect(cold.overrides).toEqual({});

    await client.call('sessions.resume', { sessionId: MODE_SESSION });
    const warm = await client.call<SettingsResult>('sessions.settings', {
      sessionId: MODE_SESSION,
    });
    expect(warm.overrides).toEqual({ model: RUNNER_MODEL, permissionMode: RUNNER_MODE });
    client.close();
  });

  it('resolves the fixture user tier correctly under concurrent calls', async () => {
    // The server dispatches RPCs without awaiting the handler, so two
    // sessions.settings calls landing back to back race through the
    // CLAUDE_CONFIG_DIR override inside readEffectiveSettings. Both must
    // still see the fixture's user tier rather than one another's env state.
    const client = await connect();
    const [chain, mode] = await Promise.all([
      client.call<SettingsResult>('sessions.settings', { sessionId: CHAIN_SESSION }),
      client.call<SettingsResult>('sessions.settings', { sessionId: MODE_SESSION }),
    ]);
    expect(find(chain.entries, 'includeCoAuthoredBy')?.value).toBe(false);
    expect(find(chain.entries, 'includeCoAuthoredBy')?.source).toBe('user');
    expect(find(mode.entries, 'permissions.defaultMode')?.value).toBe('plan');
    expect(find(mode.entries, 'permissions.defaultMode')?.source).toBe('project');
    client.close();
  });

  it('rejects an unknown session', async () => {
    const client = await connect();
    await expect(
      client.call('sessions.settings', { sessionId: UNKNOWN_SESSION }),
    ).rejects.toThrow(/-32000/);
    client.close();
  });
});
