// B12: resuming a session that a live Claude Code background agent is driving.
// The claude CLI refuses `--resume` for such a session, and it refuses inside
// the spawned process moments after the SDK hands query() back — too late for
// the resume RPC, which is what produced the unreadable two-step failure
// ("no running agent, send it again", then a silent retry ending on a red dot
// with no text). These tests pin the refusal to the same evidence the CLI's
// own guard reads — the live sessions/<pid>.json record's `kind` — decided
// before any process is spawned, and pin the reason to the two places a user
// can read it: the RPC error and the session record's statusDetail.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { RpcErrorCodes } from '@sessionplane/protocol';

import { DaemonServer } from '../src/server.js';
import type {
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStatus,
} from '../src/runners/runner.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-bg-resume-'));
const claudeDir = join(fixtureRoot, '.claude');
const SESSION = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const JOB_ID = 'f00dcafe';
const NEEDS = 'Which branch should I push to?';

/** Counts the runners the server builds: a refused resume must build none. */
let runnersStarted = 0;
let lastRunner: NoopRunner | undefined;

class NoopRunner implements Runner {
  readonly kind = 'fake';
  status: RunnerStatus = 'starting';
  constructor(readonly events: RunnerEvents) {}
  async start(): Promise<void> {
    runnersStarted += 1;
    this.status = 'idle';
    this.events.onStatus('idle');
  }
  send(): void {}
  async interrupt(): Promise<void> {}
  async setPermissionMode(_mode: string): Promise<void> {}
  respondPermission(_requestId: string, _decision: PermissionDecision): boolean {
    return false;
  }
  async stop(): Promise<void> {
    this.status = 'exited';
    this.events.onStatus('exited');
  }
}

let server: DaemonServer;
let port: number;
let token: string;

/**
 * The CLI writes procStart as `ps lstart` text rendered in UTC; a fixture only
 * validates against the observer's pid check if it is built the same way.
 */
function utcProcStart(pid: number): string {
  return execFileSync('ps', ['-p', String(pid), '-o', 'lstart='], {
    encoding: 'utf8',
    env: { ...process.env, TZ: 'UTC' },
  }).trim();
}

/** Write the jobs/<short>/state.json a background agent keeps updated. */
function writeJobState(state: string, extra: Record<string, unknown> = {}): void {
  const dir = join(claudeDir, 'jobs', JOB_ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ sessionId: SESSION, state, ...extra }));
}

/**
 * The sessions/<pid>.json record the live process keeps. This is the file the
 * CLI's own resume guard reads, so a fixture without one does not describe a
 * running background agent however its job state file reads. `kind` is what
 * separates a bg agent from a terminal someone is typing in.
 */
function writeProcessRecord(kind: string, status: string, waitingFor?: string): void {
  const dir = join(claudeDir, 'sessions');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${process.pid}.json`),
    JSON.stringify({
      pid: process.pid,
      sessionId: SESSION,
      status,
      kind,
      procStart: utcProcStart(process.pid),
      ...(waitingFor === undefined ? {} : { waitingFor }),
    }),
  );
}

/** Drop the live process record: the agent's process is gone. */
function clearProcessRecord(): void {
  rmSync(join(claudeDir, 'sessions', `${process.pid}.json`), { force: true });
}

/**
 * A live background agent, as one really appears on disk: both files present,
 * the process record naming itself 'bg'.
 */
async function liveBackgroundAgent(state: string, waitingFor?: string): Promise<void> {
  writeJobState(state, waitingFor === undefined ? {} : { needs: waitingFor });
  writeProcessRecord('bg', state === 'blocked' ? 'waiting' : 'busy', waitingFor);
  await server.observer.refresh();
}

beforeAll(async () => {
  const projectDir = join(claudeDir, 'projects', '-Users-test-bg');
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(
    join(projectDir, `${SESSION}.jsonl`),
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      parentUuid: null,
      sessionId: SESSION,
      cwd: '/Users/test/bg',
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: 'kick off the background job' },
    }) + '\n',
  );
  server = new DaemonServer({
    claudeDir,
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    stateDir: join(fixtureRoot, '.sessionplane'),
  });
  server.runnerFactory = (events) => {
    lastRunner = new NoopRunner(events);
    return lastRunner;
  };
  const info = await server.listen();
  port = info.port;
  token = info.token;
});

afterAll(async () => {
  await server.close();
  rmSync(fixtureRoot, { recursive: true, force: true });
});

beforeEach(async () => {
  // These tests share one server, so a case that successfully attached has to
  // hand the session back before the next one asks to resume it.
  await lastRunner?.stop();
  lastRunner = undefined;
  runnersStarted = 0;
});

interface Client {
  notifications: { method: string; params: Record<string, unknown> }[];
  close(): void;
  call<T>(method: string, params?: unknown): Promise<T>;
}

async function connect(): Promise<Client> {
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
  const notifications: { method: string; params: Record<string, unknown> }[] = [];
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) pending.get(m.id)?.(m);
    else notifications.push({ method: m.method, params: m.params });
  });
  return {
    notifications,
    close: () => socket.close(),
    async call<T>(method: string, params: unknown = {}): Promise<T> {
      const id = nextId++;
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      const response = await new Promise<{
        result?: unknown;
        error?: { code: number; message: string };
      }>((resolve) => pending.set(id, resolve));
      if (response.error) {
        const error = new Error(response.error.message) as Error & { code: number };
        error.code = response.error.code;
        throw error;
      }
      return response.result as T;
    },
  };
}

async function eventually(check: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  expect(check()).toBe(true);
}

async function detailOf(client: Client): Promise<string | undefined> {
  const listed = await client.call<{ sessionId: string; statusDetail?: string }[]>(
    'sessions.list',
    {},
  );
  return listed.find((s) => s.sessionId === SESSION)?.statusDetail;
}

describe('resuming a session a background agent owns', () => {
  it('refuses before spawning anything, and says why', async () => {
    const client = await connect();
    await liveBackgroundAgent('blocked', NEEDS);

    const error = await client.call('sessions.resume', { sessionId: SESSION }).then(
      () => undefined,
      (e: Error & { code: number }) => e,
    );
    expect(error).toBeDefined();
    expect(error!.code).toBe(RpcErrorCodes.SessionBusyElsewhere);
    // The four things the reader needs: that it is a background agent, which
    // job, what it is stuck on, and how to get at it.
    expect(error!.message).toContain('background agent');
    expect(error!.message).toContain(JOB_ID);
    expect(error!.message).toContain('blocked');
    expect(error!.message).toContain(NEEDS);
    expect(error!.message).toContain('claude agents');
    // No runner: the point of deciding this up front is that the CLI never
    // gets spawned only to reject the resume from inside.
    expect(runnersStarted).toBe(0);
    client.close();
  });

  it('puts the same reason on the session record for the banner and tooltip', async () => {
    const client = await connect();
    await liveBackgroundAgent('working');
    await client.call('sessions.resume', { sessionId: SESSION }).catch(() => undefined);

    await eventually(() =>
      client.notifications.some(
        (n) =>
          n.method === 'session.updated' &&
          (n.params as { session: { sessionId: string; statusDetail?: string } }).session
            .sessionId === SESSION &&
          (n.params as { session: { statusDetail?: string } }).session.statusDetail !== undefined,
      ),
    );
    const detail = await detailOf(client);
    expect(detail).toContain('background agent');
    expect(detail).toContain(JOB_ID);
    client.close();
  });

  it('refuses a retry the same way instead of accepting it silently', async () => {
    const client = await connect();
    await liveBackgroundAgent('working');
    for (const attempt of [1, 2, 3]) {
      const error = await client.call('sessions.resume', { sessionId: SESSION }).then(
        () => undefined,
        (e: Error & { code: number }) => e,
      );
      expect(error, `attempt ${attempt}`).toBeDefined();
      expect(error!.code).toBe(RpcErrorCodes.SessionBusyElsewhere);
      // Every attempt gets the full reason, not a thinner one the second time.
      expect(error!.message).toContain('background agent');
      expect(error!.message).toContain(JOB_ID);
    }
    expect(runnersStarted).toBe(0);
    // And the send that follows a refused resume finds no runner to swallow it.
    const sendError = await client.call('sessions.send', { sessionId: SESSION, text: 'hi' }).then(
      () => undefined,
      (e: Error & { code: number }) => e,
    );
    expect(sendError?.code).toBe(RpcErrorCodes.NotAttached);
    client.close();
  });

  it('withdraws the reason and resumes once the agent is gone', async () => {
    const client = await connect();
    await liveBackgroundAgent('blocked', NEEDS);
    await client.call('sessions.resume', { sessionId: SESSION }).catch(() => undefined);
    expect(await detailOf(client)).toBeDefined();

    // The job finished. Nothing else happened, and in particular the user did
    // not have to try again for the banner to come down.
    clearProcessRecord();
    writeJobState('done');
    await server.observer.refresh();
    await eventually(() =>
      client.notifications.some(
        (n) =>
          n.method === 'session.updated' &&
          (n.params as { session: { sessionId: string; statusDetail?: string } }).session
            .sessionId === SESSION &&
          (n.params as { session: { statusDetail?: string } }).session.statusDetail === undefined,
      ),
    );
    expect(await detailOf(client)).toBeUndefined();

    await client.call('sessions.resume', { sessionId: SESSION });
    expect(runnersStarted).toBe(1);
    client.close();
  });

  it('resumes a session whose agent died with its state file frozen mid-run', async () => {
    // Only the live process heartbeats jobs/<short>/state.json, so a crashed
    // agent leaves it reading 'working' for good. The CLI resumes such a
    // session without complaint — it consults the session record, not the job
    // — and refusing on the stale word would wedge the session permanently.
    const client = await connect();
    clearProcessRecord();
    writeJobState('working');
    await server.observer.refresh();

    await client.call('sessions.resume', { sessionId: SESSION });
    expect(runnersStarted).toBe(1);
    expect(await detailOf(client)).toBeUndefined();
    client.close();
  });

  it('leaves an interactive terminal session to the existing busy-elsewhere rule', async () => {
    // A user's own terminal is not a background agent, so it gets neither the
    // bg wording nor the bg reasoning; the one-live-driver rule still refuses
    // it while it is mid-turn, as it always has.
    const client = await connect();
    rmSync(join(claudeDir, 'jobs', JOB_ID), { recursive: true, force: true });
    writeProcessRecord('interactive', 'busy');
    await server.observer.refresh();

    const error = await client.call('sessions.resume', { sessionId: SESSION }).then(
      () => undefined,
      (e: Error & { code: number }) => e,
    );
    expect(error?.code).toBe(RpcErrorCodes.SessionBusyElsewhere);
    expect(error!.message).toContain('busy in another process');
    expect(error!.message).not.toContain('background agent');
    expect(runnersStarted).toBe(0);
    client.close();
  });
});
