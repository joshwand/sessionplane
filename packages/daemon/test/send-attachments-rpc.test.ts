// sessions.send with attachments, over the real RPC path.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { RpcErrorCodes, type TurnTokenEstimate } from '@sessionplane/protocol';

import { DaemonServer } from '../src/server.js';
import type { UserContentBlock } from '../src/attachments.js';
import type {
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-send-attach-'));
const SESSION = 'dddddddd-1111-2222-3333-444444444444';

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([length, body, checksum]);
}

function makePng(width: number, height: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const raw = Buffer.concat(Array.from({ length: height }, () => Buffer.alloc(1 + width * 3)));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const png = makePng(300, 150);

interface SentTurn {
  text: string;
  attachments: readonly UserContentBlock[] | undefined;
}

class CapturingRunner implements Runner {
  readonly kind = 'capture';
  status: RunnerStatus = 'starting';
  readonly turns: SentTurn[] = [];
  constructor(readonly events: RunnerEvents) {}

  async start(_options: RunnerStartOptions): Promise<void> {
    this.status = 'idle';
    this.events.onStatus('idle');
  }

  send(text: string, attachments?: readonly UserContentBlock[]): void {
    this.turns.push({ text, attachments });
    this.status = 'running';
    this.events.onStatus('running');
  }

  async setPermissionMode(_mode: string): Promise<void> {}

  respondPermission(_requestId: string, _decision: PermissionDecision): boolean {
    return false;
  }

  async interrupt(): Promise<void> {
    this.status = 'idle';
    this.events.onStatus('idle');
  }

  async stop(): Promise<void> {
    this.status = 'exited';
    this.events.onStatus('exited');
  }
}

let server: DaemonServer;
let port: number;
let token: string;
let lastRunner: CapturingRunner | undefined;

beforeAll(async () => {
  const projectDir = join(fixtureRoot, '.claude', 'projects', '-Users-test-attach');
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(
    join(projectDir, `${SESSION}.jsonl`),
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      parentUuid: null,
      sessionId: SESSION,
      cwd: '/Users/test/attach',
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: 'hello' },
    }) + '\n',
  );
  server = new DaemonServer({
    claudeDir: join(fixtureRoot, '.claude'),
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    stateDir: join(fixtureRoot, '.sessionplane'),
  });
  server.runnerFactory = (events) => {
    lastRunner = new CapturingRunner(events);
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
      if (response.error) throw Object.assign(new Error(response.error.message), { code: response.error.code });
      return response.result as T;
    },
  };
}

describe('sessions.send with attachments', () => {
  it('sends a plain string exactly as before when no attachments are given', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    const result = await client.call<{ ok: true; attachedTokens?: TurnTokenEstimate }>('sessions.send', {
      sessionId: SESSION,
      text: 'no attachments here',
    });
    expect(result).toEqual({ ok: true });
    expect(lastRunner?.turns.at(-1)).toEqual({ text: 'no attachments here', attachments: undefined });
    client.close();
  });

  it('treats an empty attachments array as no attachments', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    const result = await client.call<{ ok: true; attachedTokens?: TurnTokenEstimate }>('sessions.send', {
      sessionId: SESSION,
      text: 'still nothing',
      attachments: [],
    });
    expect(result).toEqual({ ok: true });
    expect(lastRunner?.turns.at(-1)?.attachments).toBeUndefined();
    client.close();
  });

  it('hands the runner the prose plus validated blocks and reports a token estimate', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    const result = await client.call<{ ok: true; attachedTokens?: TurnTokenEstimate }>('sessions.send', {
      sessionId: SESSION,
      text: 'what is in this screenshot?',
      attachments: [
        { kind: 'image', mediaType: 'image/png', data: png.toString('base64'), name: 'shot.png' },
        { kind: 'text', text: 'const x = 1;', name: 'main.ts:1' },
      ],
    });
    expect(result.ok).toBe(true);
    expect(result.attachedTokens).toEqual({
      tokens: Math.ceil((300 * 150) / 750) + Math.ceil('const x = 1;'.length / 4),
      partial: false,
    });
    const turn = lastRunner?.turns.at(-1);
    expect(turn?.text).toBe('what is in this screenshot?');
    expect(turn?.attachments).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png.toString('base64') } },
      { type: 'document', title: 'main.ts:1', source: { type: 'text', media_type: 'text/plain', data: 'const x = 1;' } },
    ]);
    client.close();
  });

  it('rejects a bad attachment with InvalidParams and never reaches the runner', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    const before = lastRunner?.turns.length ?? 0;
    await expect(
      client.call('sessions.send', {
        sessionId: SESSION,
        text: 'here you go',
        attachments: [{ kind: 'image', mediaType: 'image/png', data: 'bm90LWEtcG5n' }],
      }),
    ).rejects.toMatchObject({ code: RpcErrorCodes.InvalidParams });
    expect(lastRunner?.turns.length).toBe(before);
    client.close();
  });

  it('rejects an attachments value that is not an array', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    await expect(
      client.call('sessions.send', { sessionId: SESSION, text: 'hi', attachments: 'nope' }),
    ).rejects.toMatchObject({ code: RpcErrorCodes.InvalidParams });
    client.close();
  });

  it('refuses a non-string payload with InvalidParams rather than an internal error', async () => {
    // decodeBase64 used to call data.replace on whatever arrived, so a number
    // escaped as a TypeError past the InvalidParams mapping.
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    await expect(
      client.call('sessions.send', {
        sessionId: SESSION,
        text: 'hi',
        attachments: [{ kind: 'image', mediaType: 'image/png', data: 42 }],
      }),
    ).rejects.toMatchObject({ code: RpcErrorCodes.InvalidParams });
    client.close();
  });

  it('refuses a non-string turn text with InvalidParams', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    await expect(
      client.call('sessions.send', { sessionId: SESSION, text: 7 }),
    ).rejects.toMatchObject({ code: RpcErrorCodes.InvalidParams });
    client.close();
  });

  it('carries an attachment-only turn with no prose', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    const result = await client.call<{ ok: true; attachedTokens?: TurnTokenEstimate }>('sessions.send', {
      sessionId: SESSION,
      text: '',
      attachments: [{ kind: 'image', mediaType: 'image/png', data: png.toString('base64') }],
    });
    expect(result.ok).toBe(true);
    const turn = lastRunner?.turns.at(-1);
    expect(turn?.text).toBe('');
    expect(turn?.attachments).toHaveLength(1);
    client.close();
  });

  it('rejects a bad attachment the same way whether or not the session is attached', async () => {
    const client = await connect();
    await expect(
      client.call('sessions.send', {
        sessionId: 'ffffffff-0000-0000-0000-000000000000',
        text: 'hi',
        attachments: [{ kind: 'image', mediaType: 'image/tiff', data: 'AAAA' }],
      }),
    ).rejects.toMatchObject({ code: RpcErrorCodes.InvalidParams });
    client.close();
  });
});
