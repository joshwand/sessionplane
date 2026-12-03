// The Copilot loopback proxy, exercised against a fake upstream HTTP server.

import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  GITHUB_API_VERSION,
  createCopilotProxy,
  type CopilotProxy,
} from '../src/copilot-proxy.js';

const TOKEN = 'gh-token-123';
const UA = 'SessionPlane/9.9.9 (claude-agent-sdk/1.0.0)';

interface Seen {
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

let upstreamServer: http.Server;
let upstreamBase: string;
let seen: Seen[];
let respond: (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void;
let proxy: CopilotProxy;
let proxyPort: number;
let credential: string;

const messageDelta = (extra: object = {}): string =>
  `event: message_delta\ndata: ${JSON.stringify({
    type: 'message_delta',
    delta: { stop_reason: 'end_turn' },
    usage: { input_tokens: 10, output_tokens: 5 },
    copilot_usage: { total_nano_aiu: 2500 },
    ...extra,
  })}\n\n`;
const START = 'event: message_start\ndata: {"type":"message_start"}\n\n';
const STOP = 'event: message_stop\ndata: {"type":"message_stop"}\n\n';

beforeEach(async () => {
  seen = [];
  respond = (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"ok":true}');
  };
  upstreamServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString();
      seen.push({ url: req.url ?? '', headers: req.headers, body });
      respond(req, res, body);
    });
  });
  await new Promise<void>((r) => upstreamServer.listen(0, '127.0.0.1', () => r()));
  upstreamBase = `http://127.0.0.1:${(upstreamServer.address() as AddressInfo).port}`;
  proxy = createCopilotProxy({
    upstream: { getBaseUrl: () => upstreamBase, getToken: () => TOKEN },
    userAgent: UA,
  });
  proxyPort = await proxy.start();
  credential = proxy.issueCredential('s1');
});

afterEach(async () => {
  await proxy.stop();
  upstreamServer.closeAllConnections();
  await new Promise<void>((r) => upstreamServer.close(() => r()));
});

function call(opts: {
  path?: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  auth?: string | null;
  host?: string;
}): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {
      host: opts.host ?? `127.0.0.1:${proxyPort}`,
      'content-type': 'application/json',
      ...opts.headers,
    };
    const auth = opts.auth === undefined ? credential : opts.auth;
    if (auth !== null) headers['authorization'] = `Bearer ${auth}`;
    const req = http.request(
      { host: '127.0.0.1', port: proxyPort, path: opts.path ?? '/v1/messages', method: opts.method ?? 'POST', headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString() }),
        );
      },
    );
    req.on('error', reject);
    req.end(opts.body ?? '{"model":"claude-haiku-4-5"}');
  });
}

describe('listener and credentials', () => {
  it('binds to loopback on an assigned port', () => {
    expect(proxyPort).toBeGreaterThan(0);
    expect(proxy.baseUrl()).toBe(`http://127.0.0.1:${proxyPort}`);
  });

  it('rejects a missing, wrong or revoked credential and never contacts upstream', async () => {
    expect((await call({ auth: null })).status).toBe(401);
    expect((await call({ auth: 'nope' })).status).toBe(401);
    expect(credential).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await call({})).status).toBe(200);
    proxy.revokeCredential(credential);
    expect((await call({})).status).toBe(401);
    expect(seen).toHaveLength(1);
  });

  it('revokes every credential for a session and keeps sessions separate', async () => {
    const other = proxy.issueCredential('s2');
    const second = proxy.issueCredential('s1');
    proxy.revokeSession('s1');
    expect((await call({ auth: credential })).status).toBe(401);
    expect((await call({ auth: second })).status).toBe(401);
    expect((await call({ auth: other })).status).toBe(200);
  });

  it('rejects a wrong Host and any Origin with 403 before authentication', async () => {
    expect((await call({ host: 'evil.example:80' })).status).toBe(403);
    expect((await call({ host: `127.0.0.1:${proxyPort + 1}` })).status).toBe(403);
    expect((await call({ host: `localhost:${proxyPort}` })).status).toBe(200);
    const withOrigin = await call({ headers: { origin: 'http://evil.example' }, auth: null });
    expect(withOrigin.status).toBe(403);
    expect((await call({ headers: { origin: 'null' } })).status).toBe(403);
  });

  it('answers unknown routes with an Anthropic not_found_error', async () => {
    const res = await call({ path: '/v1/models', method: 'GET' });
    expect(res.status).toBe(404);
    expect(JSON.parse(res.text)).toMatchObject({ type: 'error', error: { type: 'not_found_error' } });
  });
});

describe('forwarding and header policy', () => {
  it('forwards messages and count_tokens with body, model and beta unchanged', async () => {
    const body = '{"model":"claude-haiku-4.5","stream":false}';
    const beta = 'context-management-2025-06-27,some-future-beta';
    await call({ body, headers: { 'anthropic-beta': beta, 'anthropic-version': '2023-06-01' } });
    await call({ path: '/v1/messages/count_tokens', body, headers: { 'anthropic-beta': beta } });
    expect(seen.map((s) => s.url)).toEqual(['/v1/messages', '/v1/messages/count_tokens']);
    expect(seen[0]!.body).toBe(body);
    expect(seen[0]!.headers['anthropic-beta']).toBe(beta);
    expect(seen[0]!.headers['anthropic-version']).toBe('2023-06-01');
  });

  it('sends only allowlisted headers plus GitHub auth, API version and SessionPlane identity', async () => {
    await call({
      headers: {
        'x-api-key': 'sdk-key',
        'user-agent': 'claude-cli/1.0 vscode',
        'copilot-integration-id': 'vscode-chat',
        'editor-version': 'vscode/1.0',
        cookie: 'a=b',
        'x-custom': 'leak',
      },
    });
    const h = seen[0]!.headers;
    expect(h['authorization']).toBe(`Bearer ${TOKEN}`);
    expect(h['x-github-api-version']).toBe(GITHUB_API_VERSION);
    expect(GITHUB_API_VERSION).toBe('2026-01-09');
    expect(h['user-agent']).toBe(UA);
    expect(h['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    for (const name of ['x-api-key', 'copilot-integration-id', 'editor-version', 'editor-plugin-version', 'cookie', 'x-custom', 'origin']) {
      expect(h[name]).toBeUndefined();
    }
    expect(JSON.stringify(h)).not.toContain(credential);
  });
});

describe('streaming', () => {
  const sse = (frames: string[]) => (_req: http.IncomingMessage, res: http.ServerResponse) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const f of frames) res.write(f);
    res.end();
  };

  it('relays frames unchanged and drops the trailing [DONE]', async () => {
    respond = sse([START, messageDelta(), STOP, 'data: [DONE]\n\n']);
    const res = await call({ body: '{"stream":true}' });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    expect(res.text).toBe(START + messageDelta() + STOP);
  });

  it('reassembles frames split across chunks', async () => {
    respond = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const all = START + messageDelta() + STOP + 'data: [DONE]\n\n';
      for (let i = 0; i < all.length; i += 7) res.write(all.slice(i, i + 7));
      res.end();
    };
    const res = await call({ body: '{"stream":true}' });
    expect(res.text).toBe(START + messageDelta() + STOP);
  });

  it('emits one error frame when the stream ends without message_stop', async () => {
    respond = sse([START, 'data: [DONE]\n\n']);
    const res = await call({ body: '{"stream":true}' });
    expect(res.text.startsWith(START)).toBe(true);
    expect(res.text.match(/event: error/g)).toHaveLength(1);
    expect(res.text).not.toContain('[DONE]');
    const data = res.text.split('event: error\ndata: ')[1]!.trim();
    expect(JSON.parse(data)).toMatchObject({ type: 'error', error: { type: 'api_error' } });
  });

  it('emits an error frame when the upstream connection drops mid-stream', async () => {
    respond = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(START);
      setTimeout(() => res.socket?.destroy(), 20);
    };
    const res = await call({ body: '{"stream":true}' });
    expect(res.text.match(/event: error/g)).toHaveLength(1);
  });
});

describe('usage capture', () => {
  it('sums usage and copilot_usage from the final message_delta of streams', async () => {
    respond = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(START + messageDelta() + STOP);
    };
    await call({ body: '{"stream":true}' });
    await call({ body: '{"stream":true}' });
    expect(proxy.getUsage('s1')).toMatchObject({
      requests: 2,
      inputTokens: 20,
      outputTokens: 10,
      totalNanoAiu: 5000,
      lastCopilotUsage: { total_nano_aiu: 2500 },
    });
  });

  it('captures usage from non-streaming bodies and passes the body through', async () => {
    const payload = JSON.stringify({
      id: 'm',
      usage: { input_tokens: 3, output_tokens: 4 },
      copilot_usage: { total_nano_aiu: 700 },
    });
    respond = (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(payload);
    };
    const res = await call({});
    expect(res.text).toBe(payload);
    expect(proxy.getUsage('s1')).toMatchObject({ inputTokens: 3, outputTokens: 4, totalNanoAiu: 700 });
    expect(proxy.getUsage('unknown').totalNanoAiu).toBe(0);
  });
});

describe('error conversion', () => {
  const fail = (status: number, body: string, type = 'application/json') =>
    (respond = (_req, res) => {
      res.writeHead(status, { 'content-type': type });
      res.end(body);
    });

  it('converts a CAPI error to an Anthropic envelope keeping message and code', async () => {
    fail(400, JSON.stringify({ error: { message: 'The requested model is not supported.', code: 'model_not_supported', param: 'model', type: 'invalid_request_error' } }));
    const res = await call({});
    expect(res.status).toBe(400);
    const parsed = JSON.parse(res.text);
    expect(parsed.type).toBe('error');
    expect(parsed.error.type).toBe('invalid_request_error');
    expect(parsed.error.message).toContain('The requested model is not supported.');
    expect(parsed.error.message).toContain('model_not_supported');
    expect(parsed.error.code).toBe('model_not_supported');
  });

  it('wraps plain-text bodies as api_error or the status-specific type', async () => {
    fail(400, 'invalid apiVersion', 'text/plain');
    const res = await call({});
    expect(res.status).toBe(400);
    expect(JSON.parse(res.text)).toEqual({
      type: 'error',
      error: { type: 'invalid_request_error', message: 'invalid apiVersion' },
    });
    fail(503, 'upstream down', 'text/plain');
    expect(JSON.parse((await call({})).text).error.type).toBe('api_error');
  });

  it('passes an Anthropic envelope through unchanged', async () => {
    const env = '{"type":"error","error":{"type":"invalid_request_error","message":"bad field"}}';
    fail(400, env);
    expect((await call({})).text).toBe(env);
  });

  it('returns 502 when the upstream is unreachable', async () => {
    const dead = createCopilotProxy({
      upstream: { getBaseUrl: () => 'http://127.0.0.1:1', getToken: () => TOKEN },
      userAgent: UA,
    });
    const port = await dead.start();
    const cred = dead.issueCredential('x');
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port, path: '/v1/messages', method: 'POST', headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${cred}` } },
        (r) => {
          r.resume();
          r.on('end', () => resolve(r.statusCode ?? 0));
        },
      );
      req.on('error', reject);
      req.end('{}');
    });
    await dead.stop();
    expect(status).toBe(502);
  });
});
