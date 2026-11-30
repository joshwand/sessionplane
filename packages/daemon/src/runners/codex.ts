import { randomUUID } from 'node:crypto';
import type { TaskSummary } from '@sessionplane/protocol';
import { codexUserInput, codexPermissionPolicies, codexContextUsage, CodexTaskTracker } from '../codex-session-features.js';

import type { ThreadSettingsUpdateParams } from '../generated/codex/v2/ThreadSettingsUpdateParams.js';
import type { TurnSettingsUpdateParams } from '../generated/codex/v2/TurnSettingsUpdateParams.js';
import type { ServerRequest } from '../generated/codex/ServerRequest.js';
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
  method: string;
  params: unknown;
}

interface NamingGeneration {
  helperThreadId?: string;
  helperTurnId?: string;
  text: string;
  settled: boolean;
  cancelled: boolean;
  resolve(): void;
  reject(error: Error): void;
  abort(error: Error): void;
}

const NAMING_TIMEOUT_MS = 90_000;
const NAMING_PROMPT = 'Create a short, specific title for this conversation. Return only the requested JSON title. Do not use tools, ask questions, read files, or make changes.';
const NAMING_INSTRUCTIONS = 'This is an ephemeral, read-only naming task. Return only a JSON object matching the output schema. Do not perform work, call tools, ask for input, or modify files.';

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/**
 * Shared by CodexRunner.listModels() (a live thread's own transport) and the
 * startup catalog fetch in model-list-fetch.ts (a disposable transport with
 * no thread at all): 'model/list' answers the same shape either way, so both
 * parse it identically.
 */
export function parseCodexModelList(result: unknown): ModelChoice[] {
  const data = Array.isArray(record(result)['data']) ? record(result)['data'] as unknown[] : [];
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

/** Resume returns a live thread snapshot; absent legacy status kept the old idle fallback. */
function resumedThreadStatus(result: unknown): RunnerStatus | undefined {
  const status = record(record(result)['thread'])['status'];
  const type = stringAt(status, 'type');
  if (type === 'idle') return 'idle';
  if (type !== 'active') return undefined;
  const flags = record(status)['activeFlags'];
  return Array.isArray(flags) && flags.length > 0 ? 'needs-input' : 'running';
}


// Compile-time inventory makes protocol additions an explicit review point.
export const codexServerRequestMethods = {
  'item/commandExecution/requestApproval': true, 'item/fileChange/requestApproval': true,
  'item/permissions/requestApproval': true, 'item/tool/requestUserInput': true,
  'mcpServer/elicitation/request': true, 'item/tool/call': true,
  'account/chatgptAuthTokens/refresh': true, 'attestation/generate': true,
  'currentTime/read': true, applyPatchApproval: true, execCommandApproval: true,
} satisfies Record<ServerRequest['method'], true>;

function permissionResponse(pending: PendingApproval, decision: PermissionDecision): unknown {
  const allow = decision.behavior === 'allow';
  switch (pending.method) {
    case 'item/permissions/requestApproval':
      return { permissions: allow ? record(pending.params)['permissions'] ?? {} : {}, scope: 'turn' };
    case 'item/tool/requestUserInput': {
      const input = record(decision.updatedInput);
      const answers: Record<string, { answers: string[] }> = {};
      const questions = record(pending.params)['questions'];
      if (allow && Array.isArray(questions)) for (const raw of questions) {
        const question = record(raw);
        if (typeof question['id'] !== 'string') continue;
        const answerMap = record(input['answers']);
        const answer = answerMap[question['id']] ?? answerMap[String(question['question'])];
        const values = record(answer)['answers'];
        if (typeof answer === 'string') answers[question['id']] = { answers: [answer] };
        else if (Array.isArray(values) && values.every((value) => typeof value === 'string')) answers[question['id']] = { answers: values };
      }
      return { answers };
    }
    case 'applyPatchApproval':
    case 'execCommandApproval':
      return { decision: allow ? 'approved' : { denied: { rejection: decision.message ?? 'User declined' } } };
    default:
      return { decision: allow ? 'accept' : 'decline' };
  }
}

/** Runner adapter for the stable Codex app-server protocol. */
export class CodexRunner implements Runner {
  readonly kind = 'codex-app-server';
  private statusValue: RunnerStatus = 'starting';
  /** Status notifications received while a resume RPC is in flight win over its snapshot. */
  private statusGeneration = 0;
  private transport: CodexAppServerTransport | undefined;
  private threadId: string | undefined;
  private turnId: string | undefined;
  private cwd: string | undefined;
  private model: string | undefined;
  private permissionMode: string | undefined;
  private permissionPolicies: Pick<ReturnType<typeof codexPermissionPolicies>, 'approvalPolicy' | 'approvalsReviewer' | 'sandboxPolicy'> | undefined;
  private permissionUpdates: Promise<void> = Promise.resolve();
  private contextUsage: RunnerContextUsage = { usedTokens: 0 };
  private interruptRequested = false;
  /** The compact RPC was accepted locally but has not entered Codex turn lifecycle. */
  private compactStarting = false;
  /** A native compaction turn owns the thread until its terminal lifecycle event. */
  private compactActive = false;
  /** An ephemeral structured-output turn is choosing a title for this thread. */
  private naming: NamingGeneration | undefined;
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
  private readonly taskTracker = new CodexTaskTracker();
  private trackedTasks: TaskSummary[] = [];
  private lastErrorHttpStatus: number | undefined;

  constructor(
    private readonly events: RunnerEvents,
    private readonly transportFactory: TransportFactory = (handlers) =>
      new CodexAppServerTransport(handlers),
  ) {}

  get status(): RunnerStatus {
    return this.statusValue;
  }

  /**
   * Codex's `status` is never elevated by background task tracking the way
   * Claude's is, so this mirrors it; it exists so callers can key dispatch
   * decisions off a capability rather than the provider's identity.
   * `sendsAfterInterruptAck` is deliberately left unset (false): the turn
   * stays live in the app-server past the interrupt acknowledgement until
   * its own `turn/completed` notification (decision 6.3.B).
   */
  get turnActive(): boolean {
    return this.statusValue === 'running' || this.statusValue === 'needs-input';
  }

  async start(options: RunnerStartOptions): Promise<string> {
    this.threadId = options.sessionId;
    this.cwd = options.cwd;
    this.model = options.model;
    this.permissionMode = options.permissionMode;
    const policies = options.fresh === true || options.permissionMode !== undefined
      ? codexPermissionPolicies(options.permissionMode, options.cwd) : undefined;
    this.permissionPolicies = policies === undefined ? undefined : {
      approvalPolicy: policies.approvalPolicy,
      approvalsReviewer: policies.approvalsReviewer,
      sandboxPolicy: policies.sandboxPolicy,
    };
    this.transport = this.transportFactory({
      onNotification: (notification) => this.onNotification(notification),
      onRequest: (request) => this.onRequest(request),
      onStderr: (text) => {
        if (process.env['SESSIONPLANE_DEBUG_RUNNER'] === '1') console.error(`[codex] ${text.trimEnd()}`);
      },
      onExit: (error) => {
        this.naming?.abort(error);
        this.setStatus('error', error.message);
      },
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
      };
      // A catalog entry has no permission settings. Omission lets Codex restore
      // its effective configuration instead of resetting a cold resume to Manual.
      if (policies !== undefined) Object.assign(params, {
        sandbox: policies.sandbox,
        approvalPolicy: policies.approvalPolicy,
        approvalsReviewer: policies.approvalsReviewer,
      });
      if (options.model !== undefined) params['model'] = options.model;
      const statusBeforeResume = this.statusGeneration;
      const result = options.fresh === true
        ? await this.transport.request('thread/start', params)
        : await this.transport.request('thread/resume', { ...params, threadId: options.sessionId, excludeTurns: true });
      const effective = record(result);
      if (effective['approvalPolicy'] !== undefined && effective['approvalsReviewer'] !== undefined && effective['sandbox'] !== undefined) {
        // Keep the complete sandbox, including custom roots and network policy.
        this.permissionPolicies = {
          approvalPolicy: effective['approvalPolicy'] as NonNullable<typeof this.permissionPolicies>['approvalPolicy'],
          approvalsReviewer: effective['approvalsReviewer'] as NonNullable<typeof this.permissionPolicies>['approvalsReviewer'],
          sandboxPolicy: effective['sandbox'] as NonNullable<typeof this.permissionPolicies>['sandboxPolicy'],
        };
        const { approvalPolicy, approvalsReviewer, sandboxPolicy } = this.permissionPolicies;
        this.permissionMode = sandboxPolicy.type === 'dangerFullAccess' && approvalPolicy === 'never' ? 'bypassPermissions'
          : sandboxPolicy.type === 'readOnly' && approvalPolicy === 'never' ? 'plan'
          : sandboxPolicy.type === 'workspaceWrite' ? (approvalPolicy === 'on-request' ? (approvalsReviewer === 'auto_review' ? 'auto' : 'acceptEdits')
            : approvalPolicy === 'never' ? 'dontAsk' : approvalPolicy === 'untrusted' ? 'default' : undefined) : undefined;
      }
      this.threadId = stringAt(result, 'thread', 'id') ?? stringAt(result, 'threadId') ?? options.sessionId;
      if (record(record(result)['thread'])['tokenUsage'] !== undefined) {
        this.contextUsage = codexContextUsage(record(record(result)['thread'])['tokenUsage']);
        this.events.onContextUsage?.(this.contextUsage);
      }
      // A fresh thread's authoritative id did not exist until the response.
      // Let attach() re-key its maps before any status callback addresses it.
      if (options.fresh === true) this.statusValue = 'idle';
      // A resume response snapshots the thread at request time. Notifications
      // can arrive before it resolves, so never overwrite their newer state.
      else if (this.statusGeneration === statusBeforeResume) this.setStatus(resumedThreadStatus(result) ?? 'idle');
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
    // Ordinary send recovery stays unchanged, but native compaction owns the
    // thread from its request through turn/completed.
    if (this.compactActive || this.naming !== undefined) throw new Error('runner is busy');
    const input = codexUserInput(text, attachments);
    this.lastErrorHttpStatus = undefined;
    this.setStatus('running');
    // A send following a picker change must wait for that change's server acknowledgement.
    void this.permissionUpdates.then(async () => {
      if (this.transport === undefined || this.threadId === undefined) throw new Error('runner stopped');
      const policies = this.permissionPolicies;
      const params: Record<string, unknown> = {
        threadId: this.threadId, input,
        ...policies,
      };
      if (this.cwd !== undefined) params['cwd'] = this.cwd;
      if (this.model !== undefined) params['model'] = this.model;
      const result = await this.transport.request('turn/start', params);
      this.turnId = stringAt(result, 'turn', 'id') ?? stringAt(result, 'turnId');
      // A mode change can finish before turn/start returns its authoritative id.
      const reviewer = this.permissionPolicies?.approvalsReviewer;
      if (this.turnId !== undefined && reviewer !== undefined && reviewer !== policies?.approvalsReviewer) {
        await this.transport.request('turn/settings/update', {
          threadId: this.threadId, turnId: this.turnId, approvalsReviewer: reviewer,
        } satisfies TurnSettingsUpdateParams);
      }
      if (this.interruptRequested) await this.interrupt();
    }).catch((error) => this.setStatus('error', String(error)));
  }

  async compact(): Promise<void> {
    const transport = this.transport;
    const threadId = this.threadId;
    if (transport === undefined || threadId === undefined) throw new Error('runner not started');
    if (this.statusValue !== 'idle' || this.naming !== undefined) throw new Error('runner is busy');
    // The app-server acknowledges this request before it publishes the native
    // turn lifecycle. Mark it busy now so a second compact or ordinary send
    // cannot race into that gap. turn/completed remains authoritative for idle.
    this.lastErrorHttpStatus = undefined;
    this.compactStarting = true;
    this.compactActive = true;
    this.setStatus('running');
    try {
      await transport.request('thread/compact/start', { threadId });
    } catch (error) {
      // A rejected request normally has no lifecycle to restore idle state.
      // If lifecycle has already started, it owns status and interruption.
      if (this.compactStarting && this.turnId === undefined && this.status === 'running') {
        this.compactStarting = false;
        this.compactActive = false;
        this.interruptRequested = false;
        this.setStatus('idle');
      }
      throw error;
    }
  }

  async rename(name?: string): Promise<void> {
    const transport = this.transport;
    const threadId = this.threadId;
    if (transport === undefined || threadId === undefined) throw new Error('runner not started');
    if (this.statusValue !== 'idle' || this.naming !== undefined) throw new Error('runner is busy');
    if (name === undefined || name.trim().length === 0) {
      await this.generateName(transport, threadId);
      return;
    }
    // This edits persisted thread metadata. It deliberately does not start a
    // turn or synthesize a chat item; thread/name/updated is authoritative.
    await transport.request('thread/name/set', { threadId, name });
  }

  async interrupt(): Promise<void> {
    if (this.transport === undefined || this.threadId === undefined) return;
    if (this.naming !== undefined) {
      const naming = this.naming;
      naming.abort(new Error('name generation interrupted'));
      if (naming.helperThreadId !== undefined && naming.helperTurnId !== undefined) {
        void this.transport.request('turn/interrupt', { threadId: naming.helperThreadId, turnId: naming.helperTurnId }).catch(() => undefined);
      }
      return;
    }
    if (this.turnId === undefined) {
      if (this.statusValue === 'running') this.interruptRequested = true;
      return;
    }
    this.interruptRequested = false;
    await this.transport.request('turn/interrupt', {
      threadId: this.threadId,
      turnId: this.turnId,
    });
    // The turn remains live until its terminal notification. Reporting idle
    // from the request acknowledgement lets a replacement turn race the old
    // turn/completed notification and corrupt the active turn id.
  }

  setPermissionMode(mode: string): Promise<void> {
    const update = this.permissionUpdates.then(async () => {
      const transport = this.transport;
      const threadId = this.threadId;
      if (transport === undefined || threadId === undefined) throw new Error('runner not started');
      const previous = this.permissionPolicies ?? codexPermissionPolicies(this.permissionMode, this.cwd);
      const policies = codexPermissionPolicies(mode, this.cwd);
      const settings = (value: typeof previous): ThreadSettingsUpdateParams => ({
        threadId, approvalPolicy: value.approvalPolicy,
        approvalsReviewer: value.approvalsReviewer, sandboxPolicy: value.sandboxPolicy,
      });
      await transport.request('thread/settings/update', settings(policies));
      const turnId = this.turnId;
      if (turnId !== undefined && previous.approvalsReviewer !== policies.approvalsReviewer) {
        try {
          await transport.request('turn/settings/update', {
            threadId, turnId, approvalsReviewer: policies.approvalsReviewer,
          } satisfies TurnSettingsUpdateParams);
        } catch (error) {
          // Completion racing the update is fine: the next turn has the new settings.
          if (this.turnId === turnId) {
            await transport.request('thread/settings/update', settings(previous)).catch(() => undefined);
            throw error;
          }
        }
      }
      this.permissionMode = mode;
      this.permissionPolicies = { approvalPolicy: policies.approvalPolicy, approvalsReviewer: policies.approvalsReviewer, sandboxPolicy: policies.sandboxPolicy };
      this.events.onPermissionModeChanged?.(mode);
      if (turnId !== undefined) {
        this.events.onNotice?.('Approval policy and sandbox changes take effect on the next turn. Stop this turn and continue to apply the selected mode fully.');
      }
      if (this.approvals.size > 0) {
        this.events.onNotice?.('The new permission mode applies to subsequent actions. Already pending approvals still need a response.');
      }
    });
    this.permissionUpdates = update.catch(() => undefined);
    return update;
  }

  async setModel(model: string): Promise<void> {
    this.model = model;
    this.events.onModelChanged?.(model);
  }

  async listModels(): Promise<ModelChoice[]> {
    if (this.transport === undefined) throw new Error('runner not started');
    return parseCodexModelList(await this.transport.request('model/list', {}));
  }

  tasks(): TaskSummary[] { return this.trackedTasks; }

  async getContextUsage(): Promise<RunnerContextUsage> {
    return this.contextUsage;
  }

  respondPermission(requestId: string, decision: PermissionDecision): boolean {
    const pending = this.approvals.get(requestId);
    if (pending === undefined || this.transport === undefined) return false;
    this.approvals.delete(requestId);
    this.transport.respond(pending.rpcId, permissionResponse(pending, decision));
    this.events.onPermissionResolved(requestId);
    if (this.statusValue === 'needs-input' && this.approvals.size === 0) this.setStatus('running');
    return true;
  }

  async stop(): Promise<void> {
    this.naming?.abort(new Error('runner stopped'));
    for (const [requestId, pending] of this.approvals) {
      this.transport?.respond(pending.rpcId, permissionResponse(pending, { behavior: 'deny' }));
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
    this.statusGeneration++;
    this.events.onStatus(status, detail, error);
  }

  private onRequest(request: CodexServerRequest): void {
    const requestThreadId = stringAt(request.params, 'threadId');
    if (requestThreadId !== undefined && requestThreadId === this.naming?.helperThreadId) {
      // A title is never allowed to wait for or act through the attached session.
      this.transport?.respondError(request.id, -32000, 'Ephemeral title generation cannot request input or execute tools.');
      return;
    }
    if (requestThreadId !== undefined && this.threadId !== undefined && requestThreadId !== this.threadId) return;
    switch (request.method) {
      case 'item/commandExecution/requestApproval':
      case 'item/fileChange/requestApproval':
      case 'item/permissions/requestApproval':
      case 'item/tool/requestUserInput':
      case 'applyPatchApproval':
      case 'execCommandApproval': {
        const requestId = randomUUID();
        this.approvals.set(requestId, { rpcId: request.id, method: request.method, params: request.params });
        this.setStatus('needs-input');
        const toolName = request.method === 'item/tool/requestUserInput' ? 'AskUserQuestion'
          : request.method === 'item/commandExecution/requestApproval' ? 'commandExecution'
          : request.method === 'item/fileChange/requestApproval' ? 'fileChange' : request.method;
        const input = request.method === 'item/tool/requestUserInput'
          ? { ...record(request.params), questions: (Array.isArray(record(request.params)['questions'])
            ? record(request.params)['questions'] as unknown[] : []).map((raw) => ({
              ...record(raw), options: Array.isArray(record(raw)['options']) ? record(raw)['options'] : [], multiSelect: false,
            })) } : request.params ?? {};
        this.events.onPermissionRequest({ requestId, toolName, input });
        return;
      }
      case 'mcpServer/elicitation/request':
        this.transport?.respond(request.id, { action: 'decline', content: null, _meta: null });
        this.events.onNotice?.('An MCP server requested a form or browser interaction that this client does not support. The request was declined. Use the Codex CLI to complete that interaction.');
        return;
      case 'item/tool/call':
        this.transport?.respond(request.id, { success: false, contentItems: [
          { type: 'inputText', text: 'This client has no registered dynamic tool executor.' },
        ] });
        return;
      case 'currentTime/read':
        this.transport?.respond(request.id, { currentTimeAt: Math.floor(Date.now() / 1000) });
        return;
      case 'account/chatgptAuthTokens/refresh':
        this.transport?.respondError(request.id, -32000, 'This client cannot refresh externally managed ChatGPT tokens; sign in with Codex.');
        return;
      case 'attestation/generate':
        this.transport?.respondError(request.id, -32000, 'Client attestation is unavailable.');
        return;
      default:
        // Future capabilities fail closed without pretending to implement them.
        this.transport?.respondError(request.id, -32000, `Client safely declined unsupported server request: ${request.method}`);
    }
  }

  private onNotification(notification: CodexNotification): void {
    const params = notification.params;
    const notifiedThreadId = stringAt(params, 'threadId') ?? stringAt(params, 'thread', 'id');
    const naming = this.naming;
    if (naming?.helperThreadId !== undefined && notifiedThreadId === naming.helperThreadId) {
      this.onNamingNotification(notification, naming);
      return;
    }
    // A child lifecycle event names the child thread, so process known task ids
    // before the parent-thread notification filter.
    if ((notification.method === 'thread/deleted' || notification.method === 'thread/archived') && notifiedThreadId !== undefined) {
      const tasks = this.taskTracker.remove(notifiedThreadId);
      if (tasks !== undefined) { this.trackedTasks = tasks; this.events.onTasksChanged?.(tasks); }
      return;
    }
    if (notifiedThreadId !== undefined && this.threadId !== undefined && notifiedThreadId !== this.threadId) return;
    switch (notification.method) {
      case 'serverRequest/resolved': {
        const rpcId = record(params)['requestId'];
        for (const [requestId, pending] of this.approvals) if (pending.rpcId === rpcId) {
          this.approvals.delete(requestId); this.events.onPermissionResolved(requestId);
        }
        if (this.statusValue === 'needs-input' && this.approvals.size === 0) this.setStatus('running');
        break;
      }
      case 'item/started':
      case 'item/completed': {
        const tasks = this.taskTracker.update(record(params)['item']);
        if (tasks !== undefined) { this.trackedTasks = tasks; this.events.onTasksChanged?.(tasks); }
        break;
      }
      case 'turn/started':
        this.compactStarting = false;
        this.turnId = stringAt(params, 'turn', 'id') ?? stringAt(params, 'turnId');
        this.setStatus('running');
        if (this.interruptRequested) void this.interrupt();
        break;
      case 'turn/completed': {
        const completedId = stringAt(params, 'turn', 'id');
        if (completedId !== undefined && this.turnId !== undefined && completedId !== this.turnId) return;
        this.compactStarting = false;
        this.compactActive = false;
        for (const [requestId, pending] of this.approvals) {
          this.transport?.respond(pending.rpcId, permissionResponse(pending, { behavior: 'deny' }));
          this.events.onPermissionResolved(requestId);
        }
        this.approvals.clear();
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
        if (record(params)['willRetry'] === false) {
          this.setStatus('error', stringAt(params, 'error', 'message') ?? 'Codex error',
            { ...(status === undefined ? {} : { httpStatus: status }) });
        }
        break;
      }
      case 'thread/tokenUsage/updated': {
        this.contextUsage = codexContextUsage(record(params)['tokenUsage']);
        this.events.onContextUsage?.(this.contextUsage);
        break;
      }
      default:
        break;
    }
  }

  private async generateName(transport: CodexAppServerTransport, threadId: string): Promise<void> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let rejectAbort!: (error: Error) => void;
    const aborted = new Promise<never>((_, reject) => { rejectAbort = reject; });
    const withinDeadline = <T>(operation: Promise<T>): Promise<T> => Promise.race([operation, aborted]);
    let naming!: NamingGeneration;
    const completion = new Promise<void>((resolve, reject) => {
      naming = { text: '', settled: false, cancelled: false, resolve: () => resolve(), reject: (error) => {
        naming.cancelled = true;
        if (naming.settled) return;
        naming.settled = true;
        reject(error);
      }, abort: (error) => { naming.cancelled = true; naming.reject(error); rejectAbort(error); } };
      timeout = setTimeout(() => {
        const error = new Error('name generation timed out');
        naming.abort(error);
      }, NAMING_TIMEOUT_MS);
      // A terminal notification resolves this operation once, even if the request reply races it.
      naming.resolve = () => {
        if (naming.settled) return;
        naming.settled = true;
        resolve();
      };
    });
    // The fork/start requests below can outlive the deadline. Keep their late
    // rejections observed so they cannot become process-level unhandled errors.
    void completion.catch(() => undefined);
    this.naming = naming;
    this.setStatus('running');
    try {
      const forkRequest = transport.request('thread/fork', {
        threadId, ephemeral: true, excludeTurns: true,
        approvalPolicy: 'never', sandbox: 'read-only',
        ...(this.model === undefined ? {} : { model: this.model }),
        baseInstructions: NAMING_INSTRUCTIONS, developerInstructions: NAMING_INSTRUCTIONS,
      });
      void forkRequest.then((result) => {
        const lateThreadId = stringAt(result, 'thread', 'id') ?? stringAt(result, 'threadId');
        if (lateThreadId !== undefined && (this.naming !== naming || naming.cancelled)) {
          void transport.request('thread/unsubscribe', { threadId: lateThreadId }).catch(() => undefined);
        }
      }, () => undefined);
      const forked = record(await withinDeadline(forkRequest));
      const helperThreadId = stringAt(forked, 'thread', 'id') ?? stringAt(forked, 'threadId');
      if (helperThreadId === undefined) throw new Error('Codex did not return an ephemeral naming thread');
      naming.helperThreadId = helperThreadId;
      if (this.naming !== naming || naming.cancelled) throw new Error('name generation was cancelled');
      const startRequest = transport.request('turn/start', {
        threadId: helperThreadId,
        input: [{ type: 'text', text: NAMING_PROMPT }],
        approvalPolicy: 'never', sandboxPolicy: { type: 'readOnly', networkAccess: false },
        outputSchema: {
          type: 'object', additionalProperties: false, required: ['title'],
          properties: { title: { type: 'string', minLength: 1 } },
        },
      });
      void startRequest.then((result) => {
        const lateTurnId = stringAt(result, 'turn', 'id') ?? stringAt(result, 'turnId');
        if (this.naming !== naming || naming.cancelled) {
          if (lateTurnId !== undefined) void transport.request('turn/interrupt', { threadId: helperThreadId, turnId: lateTurnId }).catch(() => undefined);
          void transport.request('thread/unsubscribe', { threadId: helperThreadId }).catch(() => undefined);
        }
      }, () => undefined);
      const started = record(await withinDeadline(startRequest));
      if (this.naming !== naming || naming.cancelled) throw new Error('name generation was cancelled');
      const turnId = stringAt(started, 'turn', 'id') ?? stringAt(started, 'turnId');
      if (turnId === undefined) throw new Error('Codex did not return a naming turn');
      if (naming.helperTurnId !== undefined && naming.helperTurnId !== turnId) throw new Error('Codex completed an unexpected naming turn');
      naming.helperTurnId = turnId;
      await withinDeadline(completion);
      const title = this.parseGeneratedTitle(naming.text);
      if (this.naming !== naming || naming.cancelled) throw new Error('name generation was cancelled');
      await withinDeadline(transport.request('thread/name/set', { threadId, name: title }));
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
      const helperThreadId = naming.helperThreadId;
      this.naming = undefined;
      if (helperThreadId !== undefined) void transport.request('thread/unsubscribe', { threadId: helperThreadId }).catch(() => undefined);
      // Do not resurrect a stopped or failed runner after a helper lifecycle ends.
      if (this.statusValue === 'running') this.setStatus('idle');
    }
  }

  private onNamingNotification(notification: CodexNotification, naming: NamingGeneration): void {
    const params = notification.params;
    const turnId = stringAt(params, 'turnId') ?? stringAt(params, 'turn', 'id');
    if (notification.method === 'turn/started' && turnId !== undefined) {
      if (naming.helperTurnId === undefined) naming.helperTurnId = turnId;
      return;
    }
    if (turnId !== undefined && naming.helperTurnId !== undefined && turnId !== naming.helperTurnId) return;
    if (notification.method === 'item/agentMessage/delta') {
      const delta = stringAt(params, 'delta');
      if (delta !== undefined) naming.text += delta;
      return;
    }
    if (notification.method === 'item/completed') {
      const item = record(record(params)['item']);
      if (stringAt(item, 'type') === 'agentMessage') {
        const text = stringAt(item, 'text') ?? (Array.isArray(item['content'])
          ? item['content'].map((part) => stringAt(part, 'text') ?? '').join('') : undefined);
        if (text !== undefined) naming.text = text;
      }
      return;
    }
    if (notification.method === 'turn/completed') {
      const status = stringAt(params, 'turn', 'status');
      if (status !== 'completed') naming.reject(new Error(`name generation ${status ?? 'failed'}`));
      else naming.resolve();
    }
  }

  private parseGeneratedTitle(text: string): string {
    let value: unknown;
    try { value = JSON.parse(text); } catch { throw new Error('Codex returned an invalid generated title'); }
    const title = stringAt(value, 'title')?.trim();
    if (title === undefined || title.length === 0) throw new Error('Codex returned a blank generated title');
    if (title.length > 200) throw new Error('Codex returned an overlong generated title');
    return title;
  }
}
