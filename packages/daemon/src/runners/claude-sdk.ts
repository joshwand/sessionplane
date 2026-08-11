// ClaudeSdkRunner: hosts one long-lived Agent SDK query() per attached session.
// Streaming input keeps the session alive across turns; the SDK persists to the
// same ~/.claude transcript the rest of the system reads.

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';

import { query, type Options, type PermissionResult, type Query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

import type {
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from './runner.js';

const PERMISSION_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * The SDK's own native CLI binary is resolved relative to the SDK module path,
 * which breaks inside a single-file bundle. Fall back to the user's installed
 * `claude` — required for a populated ~/.claude anyway, and it keeps the CLI
 * version identical to what the user runs in their terminal.
 */
let resolvedClaudePath: string | null | undefined;
function findClaudeExecutable(): string | undefined {
  if (resolvedClaudePath !== undefined) return resolvedClaudePath ?? undefined;
  const override = process.env['VSAGENT_CLAUDE_EXECUTABLE'];
  if (override !== undefined && existsSync(override)) {
    resolvedClaudePath = override;
    return override;
  }
  try {
    const found = execFileSync('/bin/sh', ['-lc', 'command -v claude'], {
      encoding: 'utf8',
      timeout: 10_000,
    }).trim();
    resolvedClaudePath = found.length > 0 ? found : null;
  } catch {
    resolvedClaudePath = null;
  }
  return resolvedClaudePath ?? undefined;
}

class AsyncQueue<T> implements AsyncIterable<T> {
  private readonly values: T[] = [];
  private waiter: ((value: IteratorResult<T>) => void) | undefined;
  private closed = false;

  push(value: T): void {
    if (this.closed) return;
    if (this.waiter !== undefined) {
      const resolve = this.waiter;
      this.waiter = undefined;
      resolve({ value, done: false });
    } else {
      this.values.push(value);
    }
  }

  close(): void {
    this.closed = true;
    if (this.waiter !== undefined) {
      const resolve = this.waiter;
      this.waiter = undefined;
      resolve({ value: undefined as never, done: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: (): Promise<IteratorResult<T>> => {
        const value = this.values.shift();
        if (value !== undefined) return Promise.resolve({ value, done: false });
        if (this.closed) return Promise.resolve({ value: undefined as never, done: true });
        return new Promise((resolve) => {
          this.waiter = resolve;
        });
      },
    };
  }
}

interface PendingPermission {
  resolve: (result: PermissionResult) => void;
  timer: ReturnType<typeof setTimeout>;
  input: Record<string, unknown>;
}

export class ClaudeSdkRunner implements Runner {
  readonly kind = 'claude-sdk';
  private statusValue: RunnerStatus = 'starting';
  private readonly input = new AsyncQueue<SDKUserMessage>();
  private queryHandle: Query | undefined;
  private readonly pendingPermissions = new Map<string, PendingPermission>();
  private consumeLoop: Promise<void> | undefined;

  constructor(private readonly events: RunnerEvents) {}

  get status(): RunnerStatus {
    return this.statusValue;
  }

  private setStatus(status: RunnerStatus, detail?: string): void {
    if (this.statusValue === status) return;
    this.statusValue = status;
    this.events.onStatus(status, detail);
  }

  async start(options: RunnerStartOptions): Promise<void> {
    const sdkOptions: Options = {
      ...(options.fresh === true
        ? { sessionId: options.sessionId }
        : { resume: options.sessionId }),
      cwd: options.cwd,
      includePartialMessages: true,
      canUseTool: (toolName, input, { signal }) => this.onCanUseTool(toolName, input, signal),
      // Load the same setting sources the interactive CLI would, so hooks,
      // skills, and permissions behave identically.
      settingSources: ['user', 'project', 'local'],
    };
    if (options.model !== undefined) sdkOptions.model = options.model;
    const mode = options.permissionMode as Exclude<Options['permissionMode'], undefined> | undefined;
    if (mode !== undefined) sdkOptions.permissionMode = mode;
    const claudePath = findClaudeExecutable();
    if (claudePath !== undefined) sdkOptions.pathToClaudeCodeExecutable = claudePath;

    this.queryHandle = query({ prompt: this.input, options: sdkOptions });
    this.consumeLoop = this.consume(this.queryHandle);
    this.setStatus('idle');
  }

  private async consume(handle: Query): Promise<void> {
    const debug = process.env['VSAGENT_DEBUG_RUNNER'] === '1';
    try {
      for await (const message of handle) {
        if (debug) {
          const eventType =
            message.type === 'stream_event'
              ? `:${(message.event as { type?: string }).type}`
              : '';
          const detail =
            message.type === 'system' ? ` ${JSON.stringify(message).slice(0, 300)}` : '';
          console.error(`[runner] ${message.type}${eventType}${detail}`);
        }
        switch (message.type) {
          case 'stream_event': {
            const event = message.event as {
              type?: string;
              delta?: { type?: string; text?: string; thinking?: string };
            };
            if (event.type === 'content_block_delta') {
              if (event.delta?.type === 'text_delta' && typeof event.delta.text === 'string') {
                this.events.onDelta('text', event.delta.text);
              } else if (
                event.delta?.type === 'thinking_delta' &&
                typeof event.delta.thinking === 'string'
              ) {
                this.events.onDelta('thinking', event.delta.thinking);
              }
            } else if (event.type === 'message_start') {
              this.setStatus('running');
            }
            break;
          }
          case 'assistant':
          case 'user':
            // Persisted to the transcript; SessionFeed delivers them.
            break;
          case 'result':
            this.setStatus('idle');
            break;
          case 'system':
            if (message.subtype === 'init') this.setStatus('idle');
            break;
          default:
            break;
        }
      }
      this.setStatus('exited');
    } catch (error) {
      this.setStatus('error', String(error));
    }
  }

  send(text: string): void {
    this.setStatus('running');
    this.input.push({
      type: 'user',
      message: { role: 'user', content: text },
      parent_tool_use_id: null,
    } as SDKUserMessage);
  }

  private onCanUseTool(
    toolName: string,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<PermissionResult> {
    const requestId = randomUUID();
    this.setStatus('needs-input');
    return new Promise<PermissionResult>((resolve) => {
      const finish = (result: PermissionResult): void => {
        const pending = this.pendingPermissions.get(requestId);
        if (pending !== undefined) {
          clearTimeout(pending.timer);
          this.pendingPermissions.delete(requestId);
        }
        this.events.onPermissionResolved(requestId);
        if (this.statusValue === 'needs-input') this.setStatus('running');
        resolve(result);
      };
      const timer = setTimeout(() => {
        finish({
          behavior: 'deny',
          message: 'vsagent: permission request timed out with no user response',
        });
      }, PERMISSION_TIMEOUT_MS);
      this.pendingPermissions.set(requestId, { resolve: finish, timer, input });
      signal.addEventListener('abort', () =>
        finish({ behavior: 'deny', message: 'aborted', interrupt: true } as PermissionResult),
      );
      this.events.onPermissionRequest({ requestId, toolName, input });
    });
  }

  respondPermission(requestId: string, decision: PermissionDecision): boolean {
    const pending = this.pendingPermissions.get(requestId);
    if (pending === undefined) return false;
    if (decision.behavior === 'allow') {
      pending.resolve({
        behavior: 'allow',
        updatedInput: (decision.updatedInput ?? pending.input) as Record<string, unknown>,
      });
    } else {
      pending.resolve({
        behavior: 'deny',
        message: decision.message ?? 'denied by user',
      });
    }
    return true;
  }

  async setPermissionMode(mode: string): Promise<void> {
    if (this.queryHandle === undefined) throw new Error('runner not started');
    await this.queryHandle.setPermissionMode(
      mode as Parameters<Query['setPermissionMode']>[0],
    );
  }

  async interrupt(): Promise<void> {
    await this.queryHandle?.interrupt();
    this.setStatus('idle');
  }

  async stop(): Promise<void> {
    for (const [requestId, pending] of this.pendingPermissions) {
      clearTimeout(pending.timer);
      pending.resolve({ behavior: 'deny', message: 'runner stopped' });
      this.events.onPermissionResolved(requestId);
    }
    this.pendingPermissions.clear();
    this.input.close();
    try {
      await this.queryHandle?.interrupt();
    } catch {
      // Already finished.
    }
    this.setStatus('exited');
    await this.consumeLoop?.catch(() => undefined);
  }
}
