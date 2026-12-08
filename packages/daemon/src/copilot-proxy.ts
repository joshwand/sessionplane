// Loopback proxy between the Claude Agent SDK and the Copilot API (CAPI).
// The SDK child talks Anthropic Messages to 127.0.0.1 with a per-session
// credential; the proxy swaps in the GitHub token, applies the outbound
// header allowlist and relays the response. Bodies, model IDs and
// anthropic-beta values pass through unchanged.

import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';

import { creditsFromNanoAiu, type CopilotSessionUsage as CopilotUsageDelta } from '@sessionplane/protocol';

export type { CopilotUsageDelta };

export const LOOPBACK_HOST = '127.0.0.1';
export const GITHUB_API_VERSION_HEADER = 'X-GitHub-Api-Version';
export const GITHUB_API_VERSION = '2026-01-09';
export const CREDENTIAL_BYTES = 32;
export const UPSTREAM_HEADER_TIMEOUT_MS = 60_000;
export const MAX_REQUEST_BODY_BYTES = 64 * 1024 * 1024;
export const ROUTE_MESSAGES = '/v1/messages';
export const ROUTE_COUNT_TOKENS = '/v1/messages/count_tokens';
export const ROUTE_MODELS = '/v1/models';
export const COUNT_TOKENS_UNSUPPORTED_MESSAGE =
  'Token counting is not available through the Copilot proxy';
const MODELS_UNAVAILABLE_MESSAGE = 'The Copilot model list is unavailable';
/** CAPI does not report release dates; the SDK's list type requires some RFC 3339 timestamp. */
const MODEL_CREATED_AT = '1970-01-01T00:00:00Z';
export const SSE_DONE_SENTINEL = '[DONE]';
export const CONNECTION_LOST_MESSAGE = 'Copilot connection lost';
export const REDIRECT_MESSAGE = 'Unexpected redirect from the Copilot API';
export const MAX_ERROR_TEXT_LENGTH = 500;
export const UPSTREAM_ACCEPT_ENCODING = 'identity';
export const REDACTED = '[redacted]';
export const SIGN_IN_REQUIRED_MESSAGE =
  'GitHub sign-in for Copilot is no longer valid; sign in again from SessionPlane';

/** Upstream response headers copied back to the SDK so retry and tracing hints survive. */
export const FORWARDED_RESPONSE_HEADERS: readonly string[] = [
  'retry-after',
  'request-id',
  'x-request-id',
  'anthropic-request-id',
  'x-github-request-id',
];

/** Matches one SSE line terminator without splitting a CRLF pair. */
const SSE_EOL = String.raw`(?:\r\n|\r(?!\n)|\n)`;
const SSE_FRAME_END = new RegExp(`${SSE_EOL}${SSE_EOL}`);

/** Request headers copied from the SDK request to CAPI; everything else is dropped. */
export const FORWARDED_REQUEST_HEADERS: readonly string[] = [
  'anthropic-version',
  'anthropic-beta',
  'content-type',
  'accept',
];

/** Beta names removed from anthropic-beta; empty unless CAPI starts rejecting one. */
export const ANTHROPIC_BETA_DENYLIST: readonly string[] = [];

const STATUS_ERROR_TYPES: Readonly<Record<number, string>> = {
  400: 'invalid_request_error',
  401: 'authentication_error',
  403: 'permission_error',
  404: 'not_found_error',
  413: 'request_too_large',
  429: 'rate_limit_error',
};
const DEFAULT_ERROR_TYPE = 'api_error';

export interface CopilotUpstream {
  /** CAPI base URL, for example the `endpoints.api` value from discovery. */
  getBaseUrl(): Promise<string> | string;
  /** GitHub token sent as the bearer credential. Never exposed to the SDK child. */
  getToken(): Promise<string> | string;
  /**
   * Called on an upstream 401 with the token that was rejected. Resolves to a
   * different token when a fresh one is available (the request is then retried
   * once), otherwise undefined.
   */
  onUnauthorized?(rejectedToken: string): Promise<string | undefined>;
  /** Called on an upstream 403; the request is not retried. */
  onForbidden?(rejectedToken: string): void;
}

/** One entry served by GET /v1/models. */
export interface CopilotListedModel {
  /** Model id in the form the SDK sends back, already dashed. */
  id: string;
  displayName: string;
}

export interface CopilotProxyOptions {
  upstream: CopilotUpstream;
  /**
   * Source for GET /v1/models. Absent or failing means the route answers 502,
   * since the proxy has no catalog of its own.
   */
  models?: () => Promise<readonly CopilotListedModel[]> | readonly CopilotListedModel[];
  /** Value for the outbound User-Agent, e.g. `SessionPlane/1.2.3 (claude-agent-sdk/0.3.283)`. */
  userAgent: string;
  headerTimeoutMs?: number;
  log?: (message: string, fields?: Record<string, unknown>) => void;
  /** Called once per successful /v1/messages response with that response's usage. */
  onUsage?: (sessionId: string, delta: CopilotUsageDelta) => void;
  /** Called when upstream refuses a requested model with `model_not_available_for_integrator`. */
  onModelRefused?: (modelId: string, code: string) => void;
}

export interface CopilotSessionUsage {
  /** Successful (2xx) /v1/messages responses. */
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
  /** Sum of copilot_usage.total_nano_aiu; 1e9 nano-AIU is one GitHub AI credit. */
  totalNanoAiu: number;
  /** Most recent raw copilot_usage object. */
  lastCopilotUsage?: Record<string, unknown>;
}

export interface CopilotProxy {
  /** Starts listening on an OS-assigned loopback port and returns it. */
  start(): Promise<number>;
  stop(): Promise<void>;
  /** Base URL for ANTHROPIC_BASE_URL; only valid after start(). */
  baseUrl(): string;
  /** Issues a fresh credential bound to the session. */
  issueCredential(sessionId: string): string;
  revokeCredential(credential: string): void;
  /** Revokes every credential bound to the session. */
  revokeSession(sessionId: string): void;
  getUsage(sessionId: string): CopilotSessionUsage;
}

function emptyUsage(): CopilotSessionUsage {
  return {
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    totalNanoAiu: 0,
  };
}

export function anthropicErrorBody(type: string, message: string, code?: string): string {
  const error: Record<string, unknown> = { type, message };
  if (code !== undefined) error['code'] = code;
  return JSON.stringify({ type: 'error', error });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeErrorText(text: string): string {
  const cleaned = text
    .replace(/<[^>]*>/g, ' ')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, `Bearer ${REDACTED}`)
    .replace(/\b(?:gh[opusr]_|github_pat_)[A-Za-z0-9_]+/g, REDACTED)
    .replace(/(https?:\/\/[^\s"'<>?]*)\?[^\s"'<>]*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > MAX_ERROR_TEXT_LENGTH ? `${cleaned.slice(0, MAX_ERROR_TEXT_LENGTH)}...` : cleaned;
}

/**
 * Converts an upstream error body to an Anthropic envelope. Anthropic
 * envelopes pass through; CAPI `{error:{message,code}}`, `{error:"text"}` and
 * plain text are wrapped, keeping CAPI's message and code.
 */
export function convertErrorBody(status: number, text: string): string {
  const fallbackType = STATUS_ERROR_TYPES[status] ?? DEFAULT_ERROR_TYPE;
  const parsed = parseJson(text);
  if (isRecord(parsed)) {
    const err = parsed['error'];
    if (parsed['type'] === 'error' && isRecord(err)) return text;
    if (typeof err === 'string' && err.length > 0) {
      return anthropicErrorBody(fallbackType, sanitizeErrorText(err));
    }
    if (isRecord(err) && typeof err['message'] === 'string') {
      const rawCode = err['code'];
      const code =
        typeof rawCode === 'string' && rawCode.length > 0
          ? rawCode
          : typeof rawCode === 'number'
            ? String(rawCode)
            : undefined;
      const message = sanitizeErrorText(err['message']);
      return anthropicErrorBody(fallbackType, code !== undefined ? `${message} (${code})` : message, code);
    }
  }
  const plain = sanitizeErrorText(text);
  return anthropicErrorBody(fallbackType, plain.length > 0 ? plain : `Copilot API returned HTTP ${status}`);
}

function sseErrorFrame(message: string): string {
  return `event: error\ndata: ${anthropicErrorBody(DEFAULT_ERROR_TYPE, message)}\n\n`;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

interface ResponseUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
  nanoAiu: number;
  copilot?: Record<string, unknown>;
  hasStartInput: boolean;
  seen: boolean;
}

function newResponseUsage(): ResponseUsage {
  return { input: 0, output: 0, cacheRead: 0, cacheCreation: 0, nanoAiu: 0, hasStartInput: false, seen: false };
}

function takeTokens(r: ResponseUsage, usage: unknown, fromStart: boolean): void {
  if (!isRecord(usage)) return;
  r.seen = true;
  if (fromStart || !r.hasStartInput) {
    r.input = num(usage['input_tokens']);
    r.cacheRead = num(usage['cache_read_input_tokens']);
    r.cacheCreation = num(usage['cache_creation_input_tokens']);
    if (fromStart) r.hasStartInput = true;
  }
  if (!fromStart || r.output === 0) r.output = num(usage['output_tokens']);
}

/** Reads one response's usage: a whole body, a message_start or a message_delta. */
function absorbUsage(r: ResponseUsage, event: unknown): void {
  if (!isRecord(event)) return;
  if (event['type'] === 'message_start') {
    const message = event['message'];
    if (isRecord(message)) takeTokens(r, message['usage'], true);
    return;
  }
  takeTokens(r, event['usage'], false);
  const copilot = event['copilot_usage'];
  if (isRecord(copilot)) {
    r.seen = true;
    r.nanoAiu = num(copilot['total_nano_aiu']);
    r.copilot = copilot;
  }
}

/** The usage one response added, in the protocol's session usage shape. */
function usageDeltaOf(r: ResponseUsage): CopilotUsageDelta {
  return {
    credits: creditsFromNanoAiu(r.nanoAiu),
    requests: 1,
    inputTokens: r.input,
    outputTokens: r.output,
    cacheReadTokens: r.cacheRead,
    cacheCreationTokens: r.cacheCreation,
  };
}

function commitUsage(target: CopilotSessionUsage, r: ResponseUsage, onDelta?: (delta: CopilotUsageDelta) => void): void {
  onDelta?.(usageDeltaOf(r));
  if (!r.seen) return;
  target.inputTokens += r.input;
  target.outputTokens += r.output;
  target.cacheReadInputTokens += r.cacheRead;
  target.cacheCreationInputTokens += r.cacheCreation;
  target.totalNanoAiu += r.nanoAiu;
  if (r.copilot) target.lastCopilotUsage = r.copilot;
}

/** Upstream error code that marks a model the integrator may not use. */
export const MODEL_REFUSED_CODE = 'model_not_available_for_integrator';

function errorCodeOf(text: string): string | undefined {
  const parsed = parseJson(text);
  if (!isRecord(parsed)) return undefined;
  const error = parsed['error'];
  if (!isRecord(error)) return undefined;
  return typeof error['code'] === 'string' ? error['code'] : undefined;
}

function requestedModelOf(body: Buffer): string | undefined {
  const parsed = parseJson(body.toString('utf8'));
  return isRecord(parsed) && typeof parsed['model'] === 'string' ? parsed['model'] : undefined;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function sseFrameData(frame: string): string {
  return frame
    .split(/\r\n|\r|\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).replace(/^ /, ''))
    .join('\n');
}

const NULL_BODY_STATUSES: readonly number[] = [101, 204, 205, 304];

/**
 * POSTs through node:http(s) so the request carries exactly the given
 * headers (fetch adds accept-language, sec-fetch-mode and others). Redirects
 * are never followed; the caller sees the 3xx response.
 */
function upstreamRequest(
  url: string,
  headers: Record<string, string>,
  body: Buffer,
  signal: AbortSignal,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const transport = target.protocol === 'https:' ? https : http;
    const req = transport.request(target, { method: 'POST', headers }, (incoming) => {
      const responseHeaders = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (value === undefined) continue;
        for (const v of Array.isArray(value) ? value : [value]) responseHeaders.append(name, v);
      }
      const status = incoming.statusCode ?? 502;
      const stream = NULL_BODY_STATUSES.includes(status)
        ? null
        : (Readable.toWeb(incoming) as unknown as ReadableStream<Uint8Array>);
      if (stream === null) incoming.resume();
      resolve(new Response(stream, { status, headers: responseHeaders }));
    });
    const onAbort = (): void => {
      req.destroy(new Error('aborted'));
    };
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    req.on('error', reject);
    req.on('close', () => signal.removeEventListener('abort', onAbort));
    req.end(body);
  });
}

export function createCopilotProxy(options: CopilotProxyOptions): CopilotProxy {
  const { upstream, userAgent } = options;
  const headerTimeoutMs = options.headerTimeoutMs ?? UPSTREAM_HEADER_TIMEOUT_MS;
  const log = options.log ?? (() => undefined);
  const credentials = new Map<string, string>();
  const usageBySession = new Map<string, CopilotSessionUsage>();
  let server: http.Server | undefined;
  let startPromise: Promise<number> | undefined;
  let port = 0;

  function usageFor(sessionId: string): CopilotSessionUsage {
    let u = usageBySession.get(sessionId);
    if (!u) {
      u = emptyUsage();
      usageBySession.set(sessionId, u);
    }
    return u;
  }

  function lookupSession(presented: string): string | undefined {
    const a = Buffer.from(presented);
    let found: string | undefined;
    for (const [credential, sessionId] of credentials) {
      const b = Buffer.from(credential);
      if (a.length === b.length && timingSafeEqual(a, b)) found = sessionId;
    }
    return found;
  }

  function sendError(res: http.ServerResponse, status: number, type: string, message: string): void {
    if (res.headersSent) {
      res.end();
      return;
    }
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(anthropicErrorBody(type, message));
  }

  function hostAllowed(host: string | undefined): boolean {
    return host === `${LOOPBACK_HOST}:${port}` || host === `localhost:${port}`;
  }

  function bearer(req: http.IncomingMessage): string | undefined {
    const h = req.headers.authorization;
    return typeof h === 'string' && h.startsWith('Bearer ') ? h.slice(7) : undefined;
  }

  class BodyTooLarge extends Error {}

  function readBody(req: http.IncomingMessage): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      let settled = false;
      const settle = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        fn();
      };
      req.on('data', (c: Buffer) => {
        if (settled) return;
        size += c.length;
        if (size > MAX_REQUEST_BODY_BYTES) {
          settle(() => reject(new BodyTooLarge()));
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => settle(() => resolve(Buffer.concat(chunks))));
      req.on('error', (err) => settle(() => reject(err)));
      req.on('close', () => settle(() => reject(new Error('request closed before the body completed'))));
    });
  }

  function outboundHeaders(req: http.IncomingMessage, token: string, requestId: string): Record<string, string> {
    const headers: Record<string, string> = {};
    for (const name of FORWARDED_REQUEST_HEADERS) {
      const value = req.headers[name];
      if (typeof value !== 'string') continue;
      if (name === 'anthropic-beta' && ANTHROPIC_BETA_DENYLIST.length > 0) {
        const kept = value
          .split(',')
          .map((b) => b.trim())
          .filter((b) => b.length > 0 && !ANTHROPIC_BETA_DENYLIST.includes(b));
        if (kept.length > 0) headers[name] = kept.join(',');
        continue;
      }
      headers[name] = value;
    }
    headers['authorization'] = `Bearer ${token}`;
    headers[GITHUB_API_VERSION_HEADER] = GITHUB_API_VERSION;
    headers['X-Request-Id'] = requestId;
    headers['user-agent'] = userAgent;
    headers['accept-encoding'] = UPSTREAM_ACCEPT_ENCODING;
    return headers;
  }

  function passthroughHeaders(upstreamRes: Response, base: Record<string, string>): Record<string, string> {
    const out = { ...base };
    for (const name of FORWARDED_RESPONSE_HEADERS) {
      const value = upstreamRes.headers.get(name);
      if (value !== null) out[name] = value;
    }
    return out;
  }

  async function relayStream(
    upstreamRes: Response,
    res: http.ServerResponse,
    sessionUsage: CopilotSessionUsage,
    onDelta: (delta: CopilotUsageDelta) => void,
    aborted: () => boolean,
  ): Promise<void> {
    res.writeHead(
      upstreamRes.status,
      passthroughHeaders(upstreamRes, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }),
    );
    res.socket?.setNoDelay(true);
    let sawStop = false;
    let sawDone = false;
    let sawUpstreamError = false;
    const responseUsage = newResponseUsage();

    const write = async (chunk: string): Promise<void> => {
      if (res.destroyed || res.writableEnded) return;
      if (!res.write(chunk)) {
        await new Promise<void>((resolve) => {
          const done = (): void => {
            res.off('drain', done);
            res.off('close', done);
            resolve();
          };
          res.once('drain', done);
          res.once('close', done);
        });
      }
    };

    const handleFrame = async (frame: string, terminator: string): Promise<void> => {
      const data = sseFrameData(frame).trim();
      if (data === SSE_DONE_SENTINEL) {
        sawDone = true;
        return;
      }
      const parsed = parseJson(data);
      if (isRecord(parsed)) {
        if (parsed['type'] === 'message_stop') sawStop = true;
        if (parsed['type'] === 'error') sawUpstreamError = true;
        absorbUsage(responseUsage, parsed);
      }
      if (/^event:\s*error\s*$/m.test(frame)) sawUpstreamError = true;
      await write(frame + terminator);
    };

    let lost = false;
    try {
      const reader = upstreamRes.body?.getReader();
      if (reader) {
        const decoder = new TextDecoder();
        let buffer = '';
        const drain = async (final: boolean): Promise<void> => {
          for (;;) {
            const m = SSE_FRAME_END.exec(buffer);
            if (!m) break;
            const end = m.index + m[0].length;
            // A trailing bare CR may be the first half of a CRLF split across chunks.
            if (!final && end === buffer.length && buffer.endsWith('\r')) break;
            const frame = buffer.slice(0, m.index);
            buffer = buffer.slice(end);
            await handleFrame(frame, m[0]);
          }
        };
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          await drain(false);
        }
        buffer += decoder.decode();
        await drain(true);
        if (buffer.trim().length > 0) await handleFrame(buffer, '\n\n');
      }
    } catch (err) {
      lost = true;
      log('copilot proxy stream failed', { error: err instanceof Error ? err.message : String(err) });
    }
    commitUsage(sessionUsage, responseUsage, onDelta);
    if (aborted()) return;
    if (!sawStop && !sawUpstreamError) {
      if (sawDone && !lost) log('copilot proxy stream ended with [DONE] before message_stop');
      await write(sseErrorFrame(CONNECTION_LOST_MESSAGE));
    }
    res.end();
  }

  function betaNamesIn(text: string, betaHeader: string | undefined): string[] {
    if (betaHeader === undefined) return [];
    return betaHeader
      .split(',')
      .map((b) => b.trim())
      .filter((b) => b.length > 0 && text.includes(b));
  }

  async function forward(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    sessionId: string,
    route: string,
    search: string,
  ): Promise<void> {
    const controller = new AbortController();
    let clientGone = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientGone = true;
        controller.abort();
      }
    });
    let body: Buffer;
    try {
      body = await readBody(req);
    } catch (err) {
      if (err instanceof BodyTooLarge) {
        res.once('finish', () => req.destroy());
        sendError(res, 413, 'request_too_large', 'Request body too large');
      }
      return;
    }
    const requestId = randomUUID();
    const timer = setTimeout(() => controller.abort(), headerTimeoutMs);
    let upstreamRes: Response;
    try {
      const send = async (): Promise<{ res: Response; token: string }> => {
        const [baseUrl, token] = await Promise.all([upstream.getBaseUrl(), upstream.getToken()]);
        const url = baseUrl.replace(/\/+$/, '') + route + search;
        log('copilot proxy request', { requestId, route, sessionId });
        const res = await upstreamRequest(url, outboundHeaders(req, token, requestId), body, controller.signal);
        return { res, token };
      };
      let first = await send();
      if (first.res.status === 401) {
        void first.res.body?.cancel();
        const fresh = upstream.onUnauthorized ? await upstream.onUnauthorized(first.token) : undefined;
        if (fresh !== undefined && fresh !== first.token) {
          log('copilot proxy retrying after 401 with a new token', { requestId });
          first = await send();
        }
        if (first.res.status === 401) {
          void first.res.body?.cancel();
          clearTimeout(timer);
          sendError(res, 401, 'authentication_error', SIGN_IN_REQUIRED_MESSAGE);
          return;
        }
      }
      if (first.res.status === 403) upstream.onForbidden?.(first.token);
      upstreamRes = first.res;
    } catch (err) {
      clearTimeout(timer);
      if (clientGone) return;
      log('copilot proxy upstream request failed', { requestId, error: err instanceof Error ? err.message : String(err) });
      sendError(res, 502, DEFAULT_ERROR_TYPE, CONNECTION_LOST_MESSAGE);
      return;
    }
    clearTimeout(timer);
    if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
      void upstreamRes.body?.cancel();
      log('copilot proxy refused a redirect', { requestId, status: upstreamRes.status });
      sendError(res, 502, DEFAULT_ERROR_TYPE, REDIRECT_MESSAGE);
      return;
    }
    const usage = usageFor(sessionId);
    try {
      if (!upstreamRes.ok) {
        const text = await upstreamRes.text();
        if (upstreamRes.status === 400) {
          const betas = betaNamesIn(text, typeof req.headers['anthropic-beta'] === 'string' ? req.headers['anthropic-beta'] : undefined);
          if (betas.length > 0) log('copilot proxy 400 names anthropic-beta values', { requestId, betas });
          if (options.onModelRefused !== undefined && errorCodeOf(text) === MODEL_REFUSED_CODE) {
            const modelId = requestedModelOf(body);
            if (modelId !== undefined) options.onModelRefused(modelId, MODEL_REFUSED_CODE);
          }
        }
        res.writeHead(upstreamRes.status, passthroughHeaders(upstreamRes, { 'content-type': 'application/json' }));
        res.end(convertErrorBody(upstreamRes.status, text));
        return;
      }
      const onDelta = (delta: CopilotUsageDelta): void => options.onUsage?.(sessionId, delta);
      if (route === ROUTE_MESSAGES) usage.requests += 1;
      const contentType = upstreamRes.headers.get('content-type') ?? 'application/json';
      if (contentType.startsWith('text/event-stream')) {
        await relayStream(upstreamRes, res, usage, route === ROUTE_MESSAGES ? onDelta : () => undefined, () => clientGone);
        return;
      }
      const text = await upstreamRes.text();
      if (route === ROUTE_MESSAGES) {
        const r = newResponseUsage();
        absorbUsage(r, parseJson(text));
        commitUsage(usage, r, onDelta);
      }
      res.writeHead(upstreamRes.status, passthroughHeaders(upstreamRes, { 'content-type': contentType }));
      res.end(text);
    } catch (err) {
      if (clientGone) return;
      log('copilot proxy response failed', { requestId, error: err instanceof Error ? err.message : String(err) });
      sendError(res, 502, DEFAULT_ERROR_TYPE, CONNECTION_LOST_MESSAGE);
    }
  }

  /** Anthropic models-list shape: `data[]` of `{type, id, display_name, created_at}` plus paging fields. */
  async function listModels(res: http.ServerResponse): Promise<void> {
    let listed: readonly CopilotListedModel[];
    try {
      if (options.models === undefined) throw new Error('no model source');
      listed = await options.models();
    } catch {
      sendError(res, 502, DEFAULT_ERROR_TYPE, MODELS_UNAVAILABLE_MESSAGE);
      return;
    }
    const data = listed.map((model) => ({
      type: 'model',
      id: model.id,
      display_name: model.displayName,
      created_at: MODEL_CREATED_AT,
    }));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        data,
        has_more: false,
        first_id: data[0]?.id ?? null,
        last_id: data[data.length - 1]?.id ?? null,
      }),
    );
  }

  function handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    if (!hostAllowed(req.headers.host) || req.headers.origin !== undefined) {
      sendError(res, 403, 'permission_error', 'Forbidden');
      return;
    }
    const presented = bearer(req);
    const sessionId = presented !== undefined ? lookupSession(presented) : undefined;
    if (sessionId === undefined) {
      sendError(res, 401, 'authentication_error', 'Invalid or missing credential');
      return;
    }
    const target = req.url ?? '';
    const q = target.indexOf('?');
    const route = q === -1 ? target : target.slice(0, q);
    const search = q === -1 ? '' : target.slice(q);
    if (req.method === 'POST' && route === ROUTE_COUNT_TOKENS) {
      sendError(res, 501, 'api_error', COUNT_TOKENS_UNSUPPORTED_MESSAGE);
      return;
    }
    if (req.method === 'POST' && route === ROUTE_MESSAGES) {
      void forward(req, res, sessionId, route, search);
      return;
    }
    if (req.method === 'GET' && route === ROUTE_MODELS) {
      void listModels(res);
      return;
    }
    sendError(res, 404, 'not_found_error', `No route for ${req.method ?? ''} ${route}`);
  }

  return {
    start() {
      startPromise ??= (async () => {
        const s = http.createServer(handle);
        await new Promise<void>((resolve, reject) => {
          s.once('error', reject);
          s.listen(0, LOOPBACK_HOST, () => resolve());
        });
        port = (s.address() as AddressInfo).port;
        server = s;
        return port;
      })().catch((err: unknown) => {
        startPromise = undefined;
        throw err;
      });
      return startPromise;
    },
    async stop() {
      const s = server;
      server = undefined;
      startPromise = undefined;
      credentials.clear();
      if (!s) return;
      s.closeAllConnections();
      await new Promise<void>((resolve) => s.close(() => resolve()));
    },
    baseUrl() {
      return `http://${LOOPBACK_HOST}:${port}`;
    },
    issueCredential(sessionId) {
      const credential = randomBytes(CREDENTIAL_BYTES).toString('base64url');
      credentials.set(credential, sessionId);
      return credential;
    },
    revokeCredential(credential) {
      credentials.delete(credential);
    },
    revokeSession(sessionId) {
      for (const [credential, id] of credentials) if (id === sessionId) credentials.delete(credential);
      usageBySession.delete(sessionId);
    },
    getUsage(sessionId) {
      return { ...(usageBySession.get(sessionId) ?? emptyUsage()) };
    },
  };
}
