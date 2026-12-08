// The Copilot loopback proxy, exercised against a fake upstream HTTP server.

import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  COUNT_TOKENS_UNSUPPORTED_MESSAGE,
  GITHUB_API_VERSION,
  createCopilotProxy,
  type CopilotProxy,
  type CopilotUsageDelta,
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
let logs: string[];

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
  logs = [];
  proxy = createCopilotProxy({
    upstream: { getBaseUrl: () => upstreamBase, getToken: () => TOKEN },
    userAgent: UA,
    log: (m, f) => logs.push(JSON.stringify({ m, f })),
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
    const res = await call({ path: '/v1/unknown', method: 'GET' });
    expect(res.status).toBe(404);
    expect(JSON.parse(res.text)).toMatchObject({ type: 'error', error: { type: 'not_found_error' } });
  });
});

describe('forwarding and header policy', () => {
  it('forwards messages with body, model and beta unchanged', async () => {
    const body = '{"model":"claude-haiku-4.5","stream":false}';
    const beta = 'context-management-2025-06-27,some-future-beta';
    await call({ body, headers: { 'anthropic-beta': beta, 'anthropic-version': '2023-06-01' } });
    expect(seen.map((s) => s.url)).toEqual(['/v1/messages']);
    expect(seen[0]!.body).toBe(body);
    expect(seen[0]!.headers['anthropic-beta']).toBe(beta);
    expect(seen[0]!.headers['anthropic-version']).toBe('2023-06-01');
  });

  it('answers a credentialed count_tokens POST locally with 501 and never calls upstream', async () => {
    const res = await call({ path: '/v1/messages/count_tokens', body: '{"model":"claude-haiku-4.5"}' });
    expect(res.status).toBe(501);
    expect(res.headers['content-type']).toBe('application/json');
    expect(JSON.parse(res.text)).toEqual({
      type: 'error',
      error: { type: 'api_error', message: COUNT_TOKENS_UNSUPPORTED_MESSAGE },
    });
    expect(seen).toHaveLength(0);
  });

  it('rejects an uncredentialed count_tokens POST with 401 before reaching the 501 answer', async () => {
    const res = await call({
      path: '/v1/messages/count_tokens',
      body: '{"model":"claude-haiku-4.5"}',
      auth: null,
    });
    expect(res.status).toBe(401);
    expect(JSON.parse(res.text)).toMatchObject({ error: { type: 'authentication_error' } });
    expect(seen).toHaveLength(0);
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

describe('usage and refusal callbacks', () => {
  const usages: { sessionId: string; delta: CopilotUsageDelta }[] = [];
  const refusals: { modelId: string; code: string }[] = [];

  beforeEach(async () => {
    usages.length = 0;
    refusals.length = 0;
    await proxy.stop();
    proxy = createCopilotProxy({
      upstream: { getBaseUrl: () => upstreamBase, getToken: () => TOKEN },
      userAgent: UA,
      onUsage: (sessionId, delta) => usages.push({ sessionId, delta }),
      onModelRefused: (modelId, code) => refusals.push({ modelId, code }),
    });
    proxyPort = await proxy.start();
    credential = proxy.issueCredential('s1');
  });

  it('fires onUsage once per streaming response with credits from nano-AIU', async () => {
    respond = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(START + messageDelta({ copilot_usage: { total_nano_aiu: 2_500_000_000 } }) + STOP);
    };
    await call({ body: '{"stream":true}' });
    expect(usages).toEqual([
      {
        sessionId: 's1',
        delta: { credits: 2.5, requests: 1, inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0 },
      },
    ]);
  });

  it('fires onUsage for a non-streaming response', async () => {
    respond = (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          usage: { input_tokens: 3, output_tokens: 4, cache_read_input_tokens: 2, cache_creation_input_tokens: 1 },
          copilot_usage: { total_nano_aiu: 500_000_000 },
        }),
      );
    };
    await call({});
    expect(usages).toEqual([
      { sessionId: 's1', delta: { credits: 0.5, requests: 1, inputTokens: 3, outputTokens: 4, cacheReadTokens: 2, cacheCreationTokens: 1 } },
    ]);
  });

  it('does not fire onUsage for an upstream error', async () => {
    respond = (_req, res) => {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end('{}');
    };
    await call({});
    expect(usages).toEqual([]);
  });

  it('fires onModelRefused with the requested model on a 400 carrying the integrator code', async () => {
    respond = (_req, res) => {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'model_not_available_for_integrator', message: 'no' } }));
    };
    const res = await call({ body: '{"model":"claude-opus-9"}' });
    expect(res.status).toBe(400);
    expect(refusals).toEqual([{ modelId: 'claude-opus-9', code: 'model_not_available_for_integrator' }]);
  });

  it('ignores other 400 codes', async () => {
    respond = (_req, res) => {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'invalid_request', message: 'no' } }));
    };
    await call({});
    expect(refusals).toEqual([]);
  });

  it('deletes a session usage entry on revokeSession', async () => {
    respond = (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ usage: { input_tokens: 3, output_tokens: 4 }, copilot_usage: { total_nano_aiu: 700 } }));
    };
    await call({});
    expect(proxy.getUsage('s1').requests).toBe(1);
    proxy.revokeSession('s1');
    expect(proxy.getUsage('s1').requests).toBe(0);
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
    const { status, text } = await new Promise<{ status: number; text: string }>((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port, path: '/v1/messages', method: 'POST', headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${cred}` } },
        (r) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => resolve({ status: r.statusCode ?? 0, text: Buffer.concat(chunks).toString() }));
        },
      );
      req.on('error', reject);
      req.end('{}');
    });
    await dead.stop();
    expect(status).toBe(502);
    expect(JSON.parse(text)).toEqual({ type: 'error', error: { type: 'api_error', message: 'Copilot connection lost' } });
  });
});

describe('review fixes', () => {
  const sseRes = (res: http.ServerResponse, text: string, end = true): void => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(text);
    if (end) res.end();
  };
  const post = (stream = true) => call({ body: stream ? '{"stream":true}' : '{}' });

  it('adds no error frame when the connection drops after message_stop', async () => {
    respond = (_req, res) => {
      sseRes(res, START + messageDelta() + STOP, false);
      setTimeout(() => res.socket?.destroy(), 20);
    };
    const res = await post();
    expect(res.text).toBe(START + messageDelta() + STOP);
  });

  it('relays an upstream error frame without adding its own', async () => {
    const errFrame = 'event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"busy"}}\n\n';
    respond = (_req, res) => sseRes(res, START + errFrame);
    const res = await post();
    expect(res.text).toBe(START + errFrame);
  });

  it('aborts the upstream request when the client disconnects', async () => {
    let upstreamClosed!: () => void;
    const closed = new Promise<void>((r) => (upstreamClosed = r));
    respond = (_req, res) => {
      res.on('close', upstreamClosed);
      sseRes(res, START, false);
    };
    await new Promise<void>((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port: proxyPort, path: '/v1/messages', method: 'POST', headers: { host: `127.0.0.1:${proxyPort}`, authorization: `Bearer ${credential}` } },
        (r) => {
          r.once('data', () => {
            req.destroy();
            resolve();
          });
        },
      );
      req.on('error', () => undefined);
      req.end('{"stream":true}');
      setTimeout(() => reject(new Error('no data')), 3000);
    });
    await closed;
  });

  it('answers 502 when the upstream does not send headers within headerTimeoutMs', async () => {
    const slow = createCopilotProxy({
      upstream: { getBaseUrl: () => upstreamBase, getToken: () => TOKEN },
      userAgent: UA,
      headerTimeoutMs: 50,
    });
    const port = await slow.start();
    respond = () => undefined;
    const cred = slow.issueCredential('x');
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
    await slow.stop();
    expect(status).toBe(502);
  });

  it('refuses redirects instead of following them with the token', async () => {
    let followed = false;
    respond = (req, res) => {
      if (req.url === '/elsewhere') followed = true;
      res.writeHead(302, { location: `${upstreamBase}/elsewhere` });
      res.end();
    };
    const res = await post(false);
    expect(res.status).toBe(502);
    expect(JSON.parse(res.text).error.type).toBe('api_error');
    expect(followed).toBe(false);
  });

  it('forwards the query string unchanged', async () => {
    await call({ path: '/v1/messages?beta=true&x=1' });
    expect(seen[0]!.url).toBe('/v1/messages?beta=true&x=1');
  });

  it('passes retry-after and request ids back on errors and successes', async () => {
    respond = (_req, res) => {
      res.writeHead(429, { 'content-type': 'text/plain', 'retry-after': '7', 'x-request-id': 'abc', 'request-id': 'req_1' });
      res.end('slow down');
    };
    const res = await post(false);
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('7');
    expect(res.headers['x-request-id']).toBe('abc');
    expect(res.headers['request-id']).toBe('req_1');
    expect(JSON.parse(res.text).error.type).toBe('rate_limit_error');
  });

  it('counts message_start input once and only the last message_delta output', async () => {
    const start = `event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 100, cache_read_input_tokens: 40, cache_creation_input_tokens: 5, output_tokens: 1 } } })}\n\n`;
    respond = (_req, res) =>
      sseRes(res, start + messageDelta({ usage: { output_tokens: 3 }, copilot_usage: { total_nano_aiu: 100 } }) + messageDelta({ usage: { output_tokens: 9 }, copilot_usage: { total_nano_aiu: 300 } }) + STOP);
    await post();
    expect(proxy.getUsage('s1')).toMatchObject({
      requests: 1,
      inputTokens: 100,
      cacheReadInputTokens: 40,
      cacheCreationInputTokens: 5,
      outputTokens: 9,
      totalNanoAiu: 300,
    });
  });

  it('counts requests only for 2xx responses', async () => {
    respond = (_req, res) => {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end('boom');
    };
    await post(false);
    expect(proxy.getUsage('s1').requests).toBe(0);
  });

  it('logs the outbound request id and the beta names a 400 mentions, never the token', async () => {
    respond = (_req, res) => {
      res.writeHead(400, { 'content-type': 'text/plain' });
      res.end('unsupported beta feature-x-2025-01-01');
    };
    await call({ headers: { 'anthropic-beta': 'feature-x-2025-01-01,other-beta' } });
    const joined = logs.join('\n');
    expect(joined).toContain(seen[0]!.headers['x-request-id'] as string);
    expect(joined).toContain('feature-x-2025-01-01');
    expect(joined).not.toContain('other-beta');
    expect(joined).not.toContain(TOKEN);
    expect(joined).not.toContain(credential);
  });

  it('truncates and scrubs plain-text and HTML error bodies', async () => {
    const html = `<html><body>${'x'.repeat(2000)} Bearer abc.def-123 https://api.example.com/path?secret=1 gho_ABCdef123</body></html>`;
    respond = (_req, res) => {
      res.writeHead(502, { 'content-type': 'text/html' });
      res.end(html);
    };
    const msg = JSON.parse((await post(false)).text).error.message as string;
    expect(msg.length).toBeLessThanOrEqual(504);
    expect(msg).not.toContain('<html>');
    const short = JSON.parse(
      (await (async () => {
        respond = (_req, res) => {
          res.writeHead(400, { 'content-type': 'text/plain' });
          res.end('Bearer abc.def-123 https://api.example.com/path?secret=1 gho_ABCdef123');
        };
        return post(false);
      })()).text,
    ).error.message as string;
    expect(short).toBe('Bearer [redacted] https://api.example.com/path [redacted]');
  });

  it('handles {"error":"string"} and numeric codes', async () => {
    respond = (_req, res) => {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end('{"error":"plain reason"}');
    };
    expect(JSON.parse((await post(false)).text).error.message).toBe('plain reason');
    respond = (_req, res) => {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end('{"error":{"message":"bad","code":42}}');
    };
    const e = JSON.parse((await post(false)).text).error;
    expect(e.message).toBe('bad (42)');
    expect(e.code).toBe('42');
  });

  it('frames CRLF and bare-CR streams and joins multi-line data fields', async () => {
    const crlf = START.replace(/\n/g, '\r\n') + messageDelta().replace(/\n/g, '\r\n') + STOP.replace(/\n/g, '\r\n');
    respond = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (let i = 0; i < crlf.length; i += 5) res.write(crlf.slice(i, i + 5));
      res.end();
    };
    const res = await post();
    expect(res.text).toBe(crlf);
    const cr = STOP.replace(/\n/g, '\r');
    respond = (_req, res) => sseRes(res, START.replace(/\n/g, '\r') + cr);
    const res2 = await post();
    expect(res2.text).toBe(START.replace(/\n/g, '\r') + cr);
    expect(res2.text).not.toContain('event: error');
    const multi = 'event: message_stop\ndata: {"type":\ndata: "message_stop"}\n\n';
    respond = (_req, res) => sseRes(res, multi);
    expect((await post()).text).toBe(multi);
  });

  it('shares one listener between concurrent start() calls', async () => {
    const p = createCopilotProxy({ upstream: { getBaseUrl: () => upstreamBase, getToken: () => TOKEN }, userAgent: UA });
    const [a, b] = await Promise.all([p.start(), p.start()]);
    expect(a).toBe(b);
    await p.stop();
  });
});

describe('upstream header set', () => {
  it('sends exactly the allowlisted and proxy-added headers', async () => {
    await call({
      headers: {
        accept: 'application/json',
        'anthropic-beta': 'b1',
        'anthropic-version': '2023-06-01',
        'x-api-key': 'k',
        'accept-language': 'en',
        'sec-fetch-mode': 'cors',
      },
    });
    const names = Object.keys(seen[0]!.headers).filter((n) => !['host', 'connection', 'content-length'].includes(n));
    expect(names.sort()).toEqual(
      ['accept', 'accept-encoding', 'anthropic-beta', 'anthropic-version', 'authorization', 'content-type', 'user-agent', 'x-github-api-version', 'x-request-id'].sort(),
    );
    expect(seen[0]!.headers['accept-encoding']).toBe('identity');
  });

  it('sends no accept when the SDK sent none', async () => {
    await call({});
    expect(seen[0]!.headers['accept']).toBeUndefined();
  });
});
