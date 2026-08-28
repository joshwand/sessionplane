import { randomUUID } from 'node:crypto';

import type { UserContentBlock } from '../attachments.js';
import {
  CodexAppServerTransport,
  type CodexNotification,
  type CodexServerRequest,
  type JsonRpcId,
} from './codex-app-server.js';
import type {
  ModelChoice,
  PermissionDecision,
  Runner,
  RunnerContextUsage,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
  RunnerStatusError,
} from './runner.js';

type TransportFactory = (handlers: {
  onNotification(notification: CodexNotification): void;
  onRequest(request: CodexServerRequest): void;
  onStderr(text: string): void;
  onExit(error: Error): void;
  /** Credential overlay for the child process, from a provider profile. */
  env?: NodeJS.ProcessEnv;
  /** `-c key=value` config overrides for the child, from a provider profile. */
  configOverrides?: readonly string[];
}) => CodexAppServerTransport;

interface PendingApproval {
  rpcId: JsonRpcId;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function stringAt(value: unknown, ...path: string[]): string | undefined {
  let current = value;
  for (const part of path) current = record(current)[part];
  return typeof current === 'string' ? current : undefined;
}

function numberAt(value: unknown, ...path: string[]): number | undefined {
  let current = value;
  for (const part of path) current = record(current)[part];
  return typeof current === 'number' && Number.isFinite(current) ? current : undefined;
}

function approvalPolicy(mode: string | undefined): 'on-request' | 'never' {
  return mode === 'dontAsk' || mode === 'bypassPermissions' ? 'never' : 'on-request';
}

/** Runner adapter for the stable Codex app-server protocol. */
export class CodexRunner implements Runner {
  readonly kind = 'codex-app-server';
  private statusValue: RunnerStatus = 'starting';
  private transport: CodexAppServerTransport | undefined;
  private threadId: string | undefined;
  private turnId: string | undefined;
  private cwd: string | undefined;
  private model: string | undefined;
  private permissionMode: string | undefined;
  private contextUsage: RunnerContextUsage = { usedTokens: 0 };
  private interruptRequested = false;
  private readonly approvals = new Map<string, PendingApproval>();
  /**
   * HTTP status captured off a top-level `error` notification's
   * `codexErrorInfo.responseStreamDisconnected.httpStatusCode`, verified live
   * (TASK-31.4 probe) against a bad OpenRouter key: the app-server emits this
   * shape on 401 responses while retrying, but by the time turn/completed
   * lands the status has already collapsed to codexErrorInfo:"other" with no
   * number left in it. Carried forward for that reason. Reset per turn in
   * send() so a stale status cannot leak onto a later, unrelated turn.
   */
  private lastErrorHttpStatus: number | undefined;

  constructor(
    private readonly events: RunnerEvents,
    private readonly transportFactory: TransportFactory = (handlers) =>
      new CodexAppServerTransport(handlers),
  ) {}

  get status(): RunnerStatus {
    return this.statusValue;
  }

  async start(options: RunnerStartOptions): Promise<string> {
    this.cwd = options.cwd;
    this.model = options.model;
    this.permissionMode = options.permissionMode;
    this.transport = this.transportFactory({
      onNotification: (notification) => this.onNotification(notification),
      onRequest: (request) => this.onRequest(request),
      onStderr: (text) => {
        if (process.env['VSAGENT_DEBUG_RUNNER'] === '1') console.error(`[codex] ${text.trimEnd()}`);
      },
      onExit: (error) => this.setStatus('error', error.message),
      // A profile's credential rides in as an env overlay; the endpoint rides
      // in as -c overrides declaring a model_providers table and selecting it.
      ...(options.profile !== undefined && Object.keys(options.profile.env).length > 0
        ? { env: options.profile.env }
        : {}),
      ...(options.profile !== undefined && options.profile.configOverrides.length > 0
        ? { configOverrides: options.profile.configOverrides }
        : {}),
    });
    try {
      await this.transport.connect();
      const params: Record<string, unknown> = {
        cwd: options.cwd,
        sandbox: 'workspace-write',
        approvalPolicy: approvalPolicy(options.permissionMode),
      };
      if (options.model !== undefined) params['model'] = options.model;
      const result = options.fresh === true
        ? await this.transport.request('thread/start', params)
        : await this.transport.request('thread/resume', { ...params, threadId: options.sessionId });
      this.threadId = stringAt(result, 'thread', 'id') ?? stringAt(result, 'threadId') ?? options.sessionId;
      // A fresh thread's authoritative id did not exist until the response.
      // Let attach() re-key its maps before any status callback addresses it.
      if (options.fresh === true) this.statusValue = 'idle';
      else this.setStatus('idle');
      if (this.model !== undefined) this.events.onModelChanged?.(this.model);
      if (this.permissionMode !== undefined) this.events.onPermissionModeChanged?.(this.permissionMode);
      return this.threadId;
    } catch (error) {
      this.transport?.close();
      this.transport = undefined;
      this.setStatus('error', String(error));
      throw error;
    }
  }

  send(text: string, attachments?: readonly UserContentBlock[]): void {
    if (this.transport === undefined || this.threadId === undefined) throw new Error('runner not started');
    if (attachments !== undefined && attachments.length > 0) {
      throw new Error('Codex MVP does not yet support attachments');
    }
    const params: Record<string, unknown> = {
      threadId: this.threadId,
      input: [{ type: 'text', text, text_elements: [] }],
    };
    if (this.cwd !== undefined) params['cwd'] = this.cwd;
    if (this.model !== undefined) params['model'] = this.model;
    params['approvalPolicy'] = approvalPolicy(this.permissionMode);
    this.lastErrorHttpStatus = undefined;
    this.setStatus('running');
    void this.transport.request('turn/start', params).then(
      (result) => {
        this.turnId = stringAt(result, 'turn', 'id') ?? stringAt(result, 'turnId');
        if (this.interruptRequested) void this.interrupt();
      },
      (error) => this.setStatus('error', String(error)),
    );
  }

  async interrupt(): Promise<void> {
    if (this.transport === undefined || this.threadId === undefined) return;
    if (this.turnId === undefined) {
      if (this.statusValue === 'running') this.interruptRequested = true;
      return;
    }
    this.interruptRequested = false;
    await this.transport.request('turn/interrupt', {
      threadId: this.threadId,
      turnId: this.turnId,
    });
    this.setStatus('idle');
  }

  async setPermissionMode(mode: string): Promise<void> {
    this.permissionMode = mode;
    this.events.onPermissionModeChanged?.(mode);
  }

  async setModel(model: string): Promise<void> {
    this.model = model;
    this.events.onModelChanged?.(model);
  }

  async listModels(): Promise<ModelChoice[]> {
    if (this.transport === undefined) throw new Error('runner not started');
    const result = record(await this.transport.request('model/list', {}));
    const data = Array.isArray(result['data']) ? result['data'] : [];
    return data.flatMap((raw): ModelChoice[] => {
      const item = record(raw);
      const value = typeof item['id'] === 'string' ? item['id'] : typeof item['model'] === 'string' ? item['model'] : undefined;
      if (value === undefined) return [];
      const choice: ModelChoice = {
        value,
        displayName: typeof item['displayName'] === 'string' ? item['displayName'] : value,
      };
      if (typeof item['description'] === 'string') choice.description = item['description'];
      return [choice];
    });
  }

  async getContextUsage(): Promise<RunnerContextUsage> {
    return this.contextUsage;
  }

  respondPermission(requestId: string, decision: PermissionDecision): boolean {
    const pending = this.approvals.get(requestId);
    if (pending === undefined || this.transport === undefined) return false;
    this.approvals.delete(requestId);
    this.transport.respond(pending.rpcId, { decision: decision.behavior === 'allow' ? 'accept' : 'decline' });
    this.events.onPermissionResolved(requestId);
    if (this.statusValue === 'needs-input' && this.approvals.size === 0) this.setStatus('running');
    return true;
  }

  async stop(): Promise<void> {
    for (const [requestId, pending] of this.approvals) {
      this.transport?.respond(pending.rpcId, { decision: 'decline' });
      this.events.onPermissionResolved(requestId);
    }
    this.approvals.clear();
    this.transport?.close();
    this.transport = undefined;
    this.setStatus('exited');
  }

  private setStatus(status: RunnerStatus, detail?: string, error?: RunnerStatusError): void {
    if (status === this.statusValue) return;
    this.statusValue = status;
    this.events.onStatus(status, detail, error);
  }

  private onRequest(request: CodexServerRequest): void {
    if (request.method !== 'item/commandExecution/requestApproval' &&
        request.method !== 'item/fileChange/requestApproval') {
      this.transport?.respondError(request.id, -32601, `unsupported server request: ${request.method}`);
      return;
    }
    const requestId = randomUUID();
    this.approvals.set(requestId, { rpcId: request.id });
    this.setStatus('needs-input');
    this.events.onPermissionRequest({
      requestId,
      toolName: request.method.includes('commandExecution') ? 'commandExecution' : 'fileChange',
      input: request.params ?? {},
    });
  }

  private onNotification(notification: CodexNotification): void {
    const params = notification.params;
    switch (notification.method) {
      case 'turn/started':
        this.turnId = stringAt(params, 'turn', 'id') ?? stringAt(params, 'turnId');
        this.setStatus('running');
        if (this.interruptRequested) void this.interrupt();
        break;
      case 'turn/completed': {
        const turnStatus = stringAt(params, 'turn', 'status');
        this.turnId = undefined;
        this.interruptRequested = false;
        if (turnStatus === 'failed') {
          // turn.error.codexErrorInfo is a Rust untagged enum: a bare string
          // for named variants (observed live: "other"), an object for
          // variants that carry data (observed live:
          // { responseStreamDisconnected: { httpStatusCode } }). Only the
          // string form survives to turn/completed for the case verified
          // live; the object form's httpStatusCode is captured earlier, off
          // the `error` notification, by onNotification's 'error' case.
          const errorType = stringAt(params, 'turn', 'error', 'codexErrorInfo');
          const structuredError: RunnerStatusError = {};
          if (this.lastErrorHttpStatus !== undefined) {
            structuredError.httpStatus = this.lastErrorHttpStatus;
          }
          if (errorType !== undefined) structuredError.errorType = errorType;
          this.setStatus(
            'error',
            stringAt(params, 'turn', 'error', 'message') ?? 'Codex turn failed',
            structuredError,
          );
        } else {
          this.setStatus('idle');
        }
        break;
      }
      case 'item/agentMessage/delta': {
        const delta = stringAt(params, 'delta');
        if (delta !== undefined) this.events.onDelta('text', delta);
        break;
      }
      case 'item/reasoning/textDelta':
      case 'item/reasoning/summaryTextDelta': {
        const delta = stringAt(params, 'delta');
        if (delta !== undefined) this.events.onDelta('thinking', delta);
        break;
      }
      case 'error': {
        // Retry-in-progress notification (TASK-31.4 live probe, bad
        // OpenRouter key): carries the HTTP status turn/completed's own
        // error field will have already lost by the time it arrives.
        const status = numberAt(
          params,
          'error',
          'codexErrorInfo',
          'responseStreamDisconnected',
          'httpStatusCode',
        );
        if (status !== undefined) this.lastErrorHttpStatus = status;
        break;
      }
      case 'thread/tokenUsage/updated': {
        const usedTokens = numberAt(params, 'tokenUsage', 'total', 'totalTokens') ??
          numberAt(params, 'tokenUsage', 'totalTokens') ?? 0;
        const maxTokens = numberAt(params, 'tokenUsage', 'modelContextWindow');
        this.contextUsage = { usedTokens, ...(maxTokens === undefined ? {} : { maxTokens }) };
        this.events.onContextUsage?.(this.contextUsage);
        break;
      }
      default:
        break;
    }
  }
}
