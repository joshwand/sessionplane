import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import { describe, expect, it, vi } from 'vitest';

import {
  CodexAppServerTransport,
  type CodexProcess,
} from '../src/runners/codex-app-server.js';
import { CodexRunner } from '../src/runners/codex.js';
import type { RunnerEvents, RunnerStatus } from '../src/runners/runner.js';

class FakeProcess extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly messages: Record<string, unknown>[] = [];
  killed = false;
  private buffer = '';
  failResume = false;
  deferTurn = false;
  deferFork = false;
  deferCompact = false;
  failCompact = false;
  deferSettings = false;
  failSettings = false;
  failTurnSettings = false;
  resumeSettings: Record<string, unknown> = {};
  resumeThreadStatus: Record<string, unknown> | undefined;
  resumeNotification: Record<string, unknown> | undefined;

  constructor() {
    super();
    this.stdin.on('data', (chunk) => {
      this.buffer += String(chunk);
      for (;;) {
        const newline = this.buffer.indexOf('\n');
        if (newline < 0) break;
        const line = this.buffer.slice(0, newline);
        this.buffer = this.buffer.slice(newline + 1);
        const message = JSON.parse(line) as Record<string, unknown>;
        this.messages.push(message);
        this.autoRespond(message);
      }
    });
  }

  kill(): boolean {
    this.killed = true;
    return true;
  }

  send(message: object): void {
    this.stdout.write(`${JSON.stringify(message)}\n`);
  }

  private autoRespond(message: Record<string, unknown>): void {
    if (message['method'] === 'initialize') this.send({ id: message['id'], result: {} });
    if (message['method'] === 'thread/start') {
      this.send({ id: message['id'], result: { thread: { id: 'new-thread' } } });
    }
    if (message['method'] === 'thread/resume') {
      if (this.resumeNotification !== undefined) this.send(this.resumeNotification);
      this.send(this.failResume
        ? { id: message['id'], error: { code: -32000, message: 'resume failed' } }
        : { id: message['id'], result: { thread: { id: 'old-thread', ...(this.resumeThreadStatus === undefined ? {} : { status: this.resumeThreadStatus }) }, ...this.resumeSettings } });
    }
    if (message['method'] === 'thread/fork' && !this.deferFork) {
      this.send({ id: message['id'], result: { thread: { id: 'naming-thread' } } });
    }
    if (message['method'] === 'turn/start' && !this.deferTurn) {
      this.send({ id: message['id'], result: { turn: { id: 'turn-1' } } });
    }
    if (message['method'] === 'thread/compact/start' && !this.deferCompact) {
      this.send(this.failCompact
        ? { id: message['id'], error: { code: -32601, message: 'compact unsupported' } }
        : { id: message['id'], result: {} });
    }
    if (message['method'] === 'thread/name/set') this.send({ id: message['id'], result: {} });
    if (message['method'] === 'turn/interrupt') this.send({ id: message['id'], result: {} });
    if (message['method'] === 'thread/settings/update' && !this.deferSettings) {
      this.send(this.failSettings ? { id: message['id'], error: { code: -32601, message: 'settings unsupported' } } : { id: message['id'], result: {} });
    }
    if (message['method'] === 'turn/settings/update') {
      this.send(this.failTurnSettings ? { id: message['id'], error: { code: -32601, message: 'live settings unsupported' } } : { id: message['id'], result: { status: 'applied' } });
    }
    if (message['method'] === 'model/list') {
      this.send({
        id: message['id'],
        result: { data: [{ id: 'gpt-5', displayName: 'GPT-5', description: 'A model' }] },
      });
    }
  }
}

function tick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

describe('CodexAppServerTransport', () => {
  it('performs the initialize handshake and handles split JSONL notifications', async () => {
    const child = new FakeProcess();
    const notifications: string[] = [];
    const transport = new CodexAppServerTransport({
      spawnProcess: () => child as unknown as CodexProcess,
      onNotification: ({ method }) => notifications.push(method),
    });

    await transport.connect();
    expect(child.messages.slice(0, 2)).toMatchObject([
      { id: 1, method: 'initialize', params: { clientInfo: { name: 'sessionplane' } } },
      { method: 'initialized' },
    ]);
    child.stdout.write('{"method":"turn/sta');
    child.stdout.write('rted","params":{}}\n');
    await tick();
    expect(notifications).toEqual(['turn/started']);
  });

  it('shares a concurrent handshake and ignores malformed JSON values', async () => {
    const child = new FakeProcess();
    const transport = new CodexAppServerTransport({ spawnProcess: () => child as unknown as CodexProcess });
    await Promise.all([transport.connect(), transport.connect()]);
    expect(child.messages.filter((message) => message['method'] === 'initialize')).toHaveLength(1);
    child.stdout.write('null\n[]\n42\n');
    await expect(transport.request('model/list', {})).resolves.toMatchObject({ data: expect.any(Array) });
    transport.close();
  });

  it('reports version skew while allowing a compatible handshake', async () => {
    const child = new FakeProcess();
    // Intercept initialize before the fake's ordinary empty response.
    const original = child.send.bind(child);
    child.send = (message: object) => {
      const value = message as { id?: number; result?: unknown };
      original(value.id === 1 ? { id: 1, result: { userAgent: 'codex/0.154.0' } } : message);
    };
    const transport = new CodexAppServerTransport({ spawnProcess: () => child as unknown as CodexProcess });
    await transport.connect();
    expect(transport.versionWarning).toContain('0.154.0');
    expect(transport.versionWarning).toContain('0.153.3');
    transport.close();
  });

  it('rejects pending and subsequent requests after the child exits', async () => {
    const child = new FakeProcess();
    const transport = new CodexAppServerTransport({ spawnProcess: () => child as unknown as CodexProcess });
    await transport.connect();
    const pending = transport.request('pending');
    child.emit('exit', 1, null);
    await expect(pending).rejects.toThrow('exited');
    await expect(transport.request('after-exit')).rejects.toThrow('not connected');
  });

  it('turns JSON-RPC errors into rejected requests', async () => {
    const child = new FakeProcess();
    const transport = new CodexAppServerTransport({ spawnProcess: () => child as unknown as CodexProcess });
    await transport.connect();
    const request = transport.request('unknown');
    const sent = child.messages.at(-1)!;
    child.send({ id: sent['id'], error: { code: -32601, message: 'no such method' } });
    await expect(request).rejects.toMatchObject({ code: -32601, message: expect.stringContaining('no such method') });
  });
});

describe('CodexRunner', () => {
  function setup(): {
    runner: CodexRunner;
    child: FakeProcess;
    statuses: RunnerStatus[];
    deltas: [string, string][];
    contexts: unknown[];
    notices: string[];
    permissions: { requestId: string; toolName: string; input: unknown }[];
  } {
    const child = new FakeProcess();
    const statuses: RunnerStatus[] = [];
    const deltas: [string, string][] = [];
    const contexts: unknown[] = [];
    const notices: string[] = [];
    const permissions: { requestId: string; toolName: string; input: unknown }[] = [];
    const events: RunnerEvents = {
      onNotice: message => notices.push(message),
      onStatus: (status) => statuses.push(status),
      onDelta: (channel, text) => deltas.push([channel, text]),
      onPermissionRequest: (request) => permissions.push(request),
      onPermissionResolved: () => undefined,
      onContextUsage: (usage) => contexts.push(usage),
    };
    const runner = new CodexRunner(events, (handlers) =>
      new CodexAppServerTransport({ spawnProcess: () => child as unknown as CodexProcess, ...handlers }),
    );
    return { runner, child, statuses, deltas, contexts, permissions, notices };
  }

  it('compacts the authoritative thread and waits for native lifecycle before another turn', async () => {
    const { runner, child, statuses } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    child.deferCompact = true;
    const compacting = runner.compact();
    const request = child.messages.findLast(message => message['method'] === 'thread/compact/start')!;
    expect(request['params']).toEqual({ threadId: 'old-thread' });
    expect(runner.status).toBe('running');
    expect(() => runner.send('must wait')).toThrow('runner is busy');
    expect(child.messages.filter(message => message['method'] === 'turn/start')).toHaveLength(0);
    child.send({ method: 'turn/started', params: { threadId: 'old-thread', turn: { id: 'compact-turn' } } });
    await tick();
    // Compaction keeps the thread exclusive after it receives a turn id too.
    expect(() => runner.send('must still wait')).toThrow('runner is busy');
    child.send({ method: 'turn/completed', params: { threadId: 'old-thread', turn: { id: 'older-turn', status: 'completed' } } });
    await tick();
    // A stale terminal event belongs to an older turn and cannot unlock compact.
    expect(runner.status).toBe('running');
    expect(() => runner.send('must wait after stale completion')).toThrow('runner is busy');
    // A terminal lifecycle notification may arrive before the request reply.
    child.send({ method: 'turn/completed', params: { threadId: 'old-thread', turn: { id: 'compact-turn', status: 'completed' } } });
    await tick();
    expect(runner.status).toBe('idle');
    child.send({ id: request['id'], result: {} });
    await compacting;
    expect(runner.status).toBe('idle');
    expect(statuses.slice(-2)).toEqual(['running', 'idle']);
  });

  it('keeps transport exit during compact startup as an error', async () => {
    const { runner, child } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    child.deferCompact = true;
    const compacting = runner.compact();
    child.emit('exit', 1, null);
    await expect(compacting).rejects.toThrow('exited');
    expect(runner.status).toBe('error');
  });

  it('compacts the authoritative id returned for a fresh thread', async () => {
    const { runner, child } = setup();
    await runner.start({ sessionId: 'placeholder', cwd: '/work', fresh: true });
    await runner.compact();
    expect(child.messages.findLast(message => message['method'] === 'thread/compact/start')?.['params'])
      .toEqual({ threadId: 'new-thread' });
  });

  it('renames the authoritative thread without starting a turn', async () => {
    const { runner, child } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    await runner.rename('Focused work');
    expect(child.messages.findLast(message => message['method'] === 'thread/name/set')?.['params'])
      .toEqual({ threadId: 'old-thread', name: 'Focused work' });
    expect(child.messages.filter(message => message['method'] === 'turn/start')).toHaveLength(0);
    expect(runner.status).toBe('idle');
  });

  it('generates a title in an ephemeral fork without adding a source turn', async () => {
    const { runner, child, statuses } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work', model: 'picked-model' });
    const naming = runner.rename();
    await tick();
    expect(child.messages.findLast(message => message['method'] === 'thread/fork')?.['params']).toMatchObject({
      threadId: 'old-thread', ephemeral: true, excludeTurns: true, approvalPolicy: 'never', sandbox: 'read-only', model: 'picked-model',
    });
    expect(child.messages.findLast(message => message['method'] === 'turn/start')?.['params']).toMatchObject({
      threadId: 'naming-thread', outputSchema: { required: ['title'] }, approvalPolicy: 'never',
    });
    child.send({ method: 'turn/started', params: { threadId: 'naming-thread', turn: { id: 'turn-1' } } });
    child.send({ method: 'item/agentMessage/delta', params: { threadId: 'naming-thread', turnId: 'turn-1', delta: '{"title":"Generated title"}' } });
    child.send({ method: 'turn/completed', params: { threadId: 'naming-thread', turn: { id: 'turn-1', status: 'completed' } } });
    await naming;
    expect(child.messages.findLast(message => message['method'] === 'thread/name/set')?.['params'])
      .toEqual({ threadId: 'old-thread', name: 'Generated title' });
    expect(child.messages.findLast(message => message['method'] === 'thread/unsubscribe')?.['params'])
      .toEqual({ threadId: 'naming-thread' });
    expect(child.messages.filter(message => message['method'] === 'turn/start').every(message =>
      (message['params'] as { threadId: string }).threadId === 'naming-thread')).toBe(true);
    expect(statuses.slice(-2)).toEqual(['running', 'idle']);
  });

  it('rejects malformed generated titles and never applies them', async () => {
    const { runner, child } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    const naming = runner.rename();
    await tick();
    child.send({ method: 'turn/started', params: { threadId: 'naming-thread', turn: { id: 'turn-1' } } });
    child.send({ method: 'item/agentMessage/delta', params: { threadId: 'naming-thread', turnId: 'turn-1', delta: 'not JSON' } });
    child.send({ method: 'turn/completed', params: { threadId: 'naming-thread', turn: { id: 'turn-1', status: 'completed' } } });
    await expect(naming).rejects.toThrow('invalid generated title');
    expect(child.messages.filter(message => message['method'] === 'thread/name/set')).toHaveLength(0);
    expect(runner.status).toBe('idle');
  });

  it('rejects a blank generated title and never applies it', async () => {
    const { runner, child } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    const naming = runner.rename();
    await tick();
    child.send({ method: 'turn/started', params: { threadId: 'naming-thread', turn: { id: 'turn-1' } } });
    child.send({ method: 'item/agentMessage/delta', params: { threadId: 'naming-thread', turnId: 'turn-1', delta: '{"title":"   "}' } });
    child.send({ method: 'turn/completed', params: { threadId: 'naming-thread', turn: { id: 'turn-1', status: 'completed' } } });
    await expect(naming).rejects.toThrow('blank generated title');
    expect(child.messages.filter(message => message['method'] === 'thread/name/set')).toHaveLength(0);
  });

  it('times out a pending fork and cleans a late helper without starting its turn', async () => {
    vi.useFakeTimers();
    try {
      const { runner, child } = setup();
      await runner.start({ sessionId: 'old-thread', cwd: '/work' });
      child.deferFork = true;
      const naming = runner.rename();
      await Promise.resolve();
      const fork = child.messages.findLast(message => message['method'] === 'thread/fork')!;
      const rejected = expect(naming).rejects.toThrow('timed out');
      await vi.advanceTimersByTimeAsync(90_000);
      await rejected;
      child.send({ id: fork['id'], result: { thread: { id: 'late-helper' } } });
      await Promise.resolve();
      expect(child.messages.filter(message => message['method'] === 'turn/start')).toHaveLength(0);
      expect(child.messages.filter(message => message['method'] === 'thread/name/set')).toHaveLength(0);
      expect(child.messages.findLast(message => message['method'] === 'thread/unsubscribe')?.['params'])
        .toEqual({ threadId: 'late-helper' });
    } finally { vi.useRealTimers(); }
  });

  it.each(['interrupt', 'stop', 'disconnect'] as const)('aborts promptly before a pending fork reply on %s', async (action) => {
    const { runner, child } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    child.deferFork = true;
    const naming = runner.rename();
    await tick();
    if (action === 'interrupt') await runner.interrupt();
    else if (action === 'stop') await runner.stop();
    else child.emit('exit', 1, null);
    await expect(naming).rejects.toThrow(action === 'disconnect' ? 'exited' : action === 'stop' ? 'stopped' : 'interrupted');
    const fork = child.messages.findLast(message => message['method'] === 'thread/fork')!;
    child.send({ id: fork['id'], result: { thread: { id: `late-${action}` } } });
    await tick();
    expect(child.messages.filter(message => message['method'] === 'turn/start')).toHaveLength(0);
    expect(child.messages.filter(message => message['method'] === 'thread/name/set')).toHaveLength(0);
  });

  it('keeps the source exclusive while a naming fork is pending', async () => {
    const { runner, child } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    child.deferFork = true;
    const naming = runner.rename();
    await tick();
    expect(() => runner.send('not while naming')).toThrow('busy');
    await expect(runner.compact()).rejects.toThrow('busy');
    await expect(runner.rename('also blocked')).rejects.toThrow('busy');
    await runner.interrupt();
    await expect(naming).rejects.toThrow('interrupted');
  });

  it('cancels generated naming without applying a late title', async () => {
    const { runner, child } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    const naming = runner.rename();
    await tick();
    child.send({ method: 'turn/started', params: { threadId: 'naming-thread', turn: { id: 'turn-1' } } });
    await runner.interrupt();
    await expect(naming).rejects.toThrow('interrupted');
    child.send({ method: 'item/agentMessage/delta', params: { threadId: 'naming-thread', turnId: 'turn-1', delta: '{"title":"Too late"}' } });
    child.send({ method: 'turn/completed', params: { threadId: 'naming-thread', turn: { id: 'turn-1', status: 'completed' } } });
    await tick();
    expect(child.messages.filter(message => message['method'] === 'thread/name/set')).toHaveLength(0);
    expect(runner.status).toBe('idle');
  });

  it('restores idle after a rejected compact and keeps ordinary error recovery available', async () => {
    const { runner, child } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    child.failCompact = true;
    await expect(runner.compact()).rejects.toThrow('compact unsupported');
    expect(runner.status).toBe('idle');
    expect(child.messages.filter(message => message['method'] === 'turn/start')).toHaveLength(0);

    runner.send('fails once');
    await tick();
    child.send({ method: 'turn/completed', params: {
      threadId: 'old-thread', turn: { id: 'turn-1', status: 'failed', error: { message: 'boom' } },
    } });
    await tick();
    expect(runner.status).toBe('error');

    // Codex's terminal error state is intentionally recoverable.
    runner.send('recover');
    await tick();
    expect(child.messages.findLast(message => message['method'] === 'turn/start')?.['params'])
      .toMatchObject({ threadId: 'old-thread', input: [{ type: 'text', text: 'recover' }] });
  });

  it('removes a known child lane on archive without accepting unrelated child activity', async () => {
    const { runner, child } = setup();
    await runner.start({sessionId: 'old-thread', cwd:'/work'});
    child.send({method:'item/completed',params:{threadId:'old-thread',item:{type:'subAgentActivity',id:'activity',agentThreadId:'child',agentPath:'/root/child',kind:'started'}}});
    await tick();
    expect(runner.tasks()).toHaveLength(1);
    child.send({method:'thread/archived',params:{threadId:'unrelated'}});
    await tick();
    expect(runner.tasks()).toHaveLength(1);
    child.send({method:'thread/archived',params:{threadId:'child'}});
    await tick();
    expect(runner.tasks()).toEqual([]);
    await runner.stop();
  });

  it.each([true, false])('selects native Auto review on start/resume (fresh=%s) and every turn', async fresh => {
    const { runner, child } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work', fresh, permissionMode: 'auto' });
    expect(child.messages.find(m => m['method'] === (fresh ? 'thread/start' : 'thread/resume'))?.['params'])
      .toMatchObject({ approvalPolicy: 'on-request', approvalsReviewer: 'auto_review', sandbox: 'workspace-write' });
    runner.send('test');
    await tick();
    expect(child.messages.find(m => m['method'] === 'turn/start')?.['params'])
      .toMatchObject({ approvalsReviewer: 'auto_review', sandboxPolicy: { type: 'workspaceWrite' } });
    await runner.stop();
  });

  it('switches active and future turns to Auto and resets the reviewer when Auto is turned off', async () => {
    const { runner, child } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work', permissionMode: 'default' });
    runner.send('test'); await tick();
    await runner.setPermissionMode('auto');
    expect(child.messages.findLast(m => m['method'] === 'thread/settings/update')?.['params'])
      .toMatchObject({ approvalsReviewer: 'auto_review', approvalPolicy: 'on-request' });
    expect(child.messages.findLast(m => m['method'] === 'turn/settings/update')?.['params'])
      .toEqual({ threadId: 'old-thread', turnId: 'turn-1', approvalsReviewer: 'auto_review' });
    await runner.setPermissionMode('default');
    expect(child.messages.findLast(m => m['method'] === 'thread/settings/update')?.['params'])
      .toMatchObject({ approvalsReviewer: 'user' });
    expect(child.messages.findLast(m => m['method'] === 'turn/settings/update')?.['params'])
      .toMatchObject({ approvalsReviewer: 'user' });
    runner.send('next'); await tick();
    expect(child.messages.findLast(m => m['method'] === 'turn/start')?.['params']).toMatchObject({ approvalsReviewer: 'user' });
    await runner.stop();
  });

  it('waits for an in-flight mode change before sending the next turn', async () => {
    const { runner, child } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work', permissionMode: 'default' });
    child.deferSettings = true;
    const changed = runner.setPermissionMode('auto');
    await tick();
    const request = child.messages.findLast(m => m['method'] === 'thread/settings/update')!;
    runner.send('after selection'); await tick();
    expect(child.messages.some(m => m['method'] === 'turn/start')).toBe(false);
    child.send({ id: request['id'], result: {} }); await changed; await tick();
    expect(child.messages.findLast(m => m['method'] === 'turn/start')?.['params']).toMatchObject({ approvalsReviewer: 'auto_review' });
    await runner.stop();
  });

  it('retains the previous mode if Codex rejects a settings update', async () => {
    const { runner, child } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work', permissionMode: 'default' });
    child.failSettings = true;
    await expect(runner.setPermissionMode('auto')).rejects.toThrow('settings unsupported');
    child.failSettings = false;
    runner.send('still manual'); await tick();
    expect(child.messages.findLast(m => m['method'] === 'turn/start')?.['params']).toMatchObject({ approvalsReviewer: 'user' });
    await runner.stop();
  });

  it('rolls back future settings when updating the active reviewer fails', async () => {
    const { runner, child } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work', permissionMode: 'default' });
    runner.send('running'); await tick();
    child.failTurnSettings = true;
    await expect(runner.setPermissionMode('auto')).rejects.toThrow('live settings unsupported');
    expect(child.messages.findLast(m => m['method'] === 'thread/settings/update')?.['params']).toMatchObject({ approvalsReviewer: 'user' });
    await runner.stop();
  });

  it('leaves already pending approvals with their original reviewer and explains the boundary', async () => {
    const { runner, child, permissions, notices } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work', permissionMode: 'default' });
    runner.send('running'); await tick();
    child.send({ id: 'pending', method: 'item/commandExecution/requestApproval', params: { threadId: 'old-thread' } });
    await runner.setPermissionMode('auto');
    expect(permissions).toHaveLength(1);
    expect(child.messages.some(m => m['id'] === 'pending')).toBe(false);
    expect(notices).toContainEqual(expect.stringContaining('pending approvals'));
    expect(notices).toContainEqual(expect.stringContaining('next turn'));
    await runner.stop();
  });

  it('starts a fresh thread, sends a turn, streams deltas, and interrupts', async () => {
    const { runner, child, statuses, deltas, contexts } = setup();
    await runner.start({ sessionId: 'requested-id', cwd: '/work', fresh: true, model: 'gpt-5' });
    const start = child.messages.find((message) => message['method'] === 'thread/start');
    expect(start?.['params']).toMatchObject({ cwd: '/work', model: 'gpt-5' });

    runner.send('hello');
    await tick();
    const turn = child.messages.find((message) => message['method'] === 'turn/start');
    expect(turn?.['params']).toMatchObject({
      threadId: 'new-thread',
      input: [{ type: 'text', text: 'hello' }],
    });
    child.send({ method: 'item/agentMessage/delta', params: { delta: 'answer' } });
    child.send({ method: 'item/reasoning/summaryTextDelta', params: { delta: 'thought' } });
    child.send({
      method: 'thread/tokenUsage/updated',
      params: { tokenUsage: { total: { totalTokens: 123 }, modelContextWindow: 400_000 } },
    });
    child.send({ method: 'turn/completed', params: { turn: { id: 'turn-1' } } });
    await tick();
    expect(deltas).toEqual([['text', 'answer'], ['thinking', 'thought']]);
    expect(contexts).toMatchObject([{ usedTokens: 123, maxTokens: 400_000, total: { totalTokens: 123 }, last: { totalTokens: 123 } }]);
    expect(statuses).toContain('running');
    expect(runner.status).toBe('idle');

    runner.send('again');
    await tick();
    await runner.interrupt();
    expect(child.messages.findLast((message) => message['method'] === 'turn/interrupt')?.['params'])
      .toEqual({ threadId: 'new-thread', turnId: 'turn-1' });
  });

  it('resumes a thread, lists models, and bridges approval requests', async () => {
    const { runner, child, permissions } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    expect(child.messages.find((message) => message['method'] === 'thread/resume')?.['params'])
      .toMatchObject({ threadId: 'old-thread', excludeTurns: true });
    await expect(runner.listModels()).resolves.toEqual([
      { value: 'gpt-5', displayName: 'GPT-5', description: 'A model' },
    ]);

    child.send({ id: 'approval-7', method: 'item/commandExecution/requestApproval', params: { command: 'git status' } });
    await tick();
    expect(runner.status).toBe('needs-input');
    expect(permissions).toHaveLength(1);
    expect(runner.respondPermission(permissions[0]!.requestId, { behavior: 'allow' })).toBe(true);
    expect(child.messages.at(-1)).toEqual({ id: 'approval-7', result: { decision: 'accept' } });
  });

  it.each([
    [{ type: 'active', activeFlags: [] }, 'running'],
    [{ type: 'active', activeFlags: ['waitingOnApproval'] }, 'needs-input'],
  ] as const)('keeps an active resumed thread %s until its terminal event', async (status, expected) => {
    const { runner, child } = setup();
    child.resumeThreadStatus = status;
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    expect(runner.status).toBe(expected);
    child.send({ method: 'turn/completed', params: { threadId: 'old-thread', turn: { id: 'resumed-turn', status: 'completed' } } });
    await tick();
    expect(runner.status).toBe('idle');
  });

  it('does not overwrite a resume-time turn notification with its stale response snapshot', async () => {
    const { runner, child } = setup();
    child.resumeThreadStatus = { type: 'idle' };
    child.resumeNotification = { method: 'turn/started', params: { threadId: 'old-thread', turn: { id: 'resumed-turn' } } };
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    expect(runner.status).toBe('running');
    await runner.interrupt();
    expect(child.messages.findLast((message) => message['method'] === 'turn/interrupt')?.['params'])
      .toEqual({ threadId: 'old-thread', turnId: 'resumed-turn' });
    child.send({ method: 'turn/completed', params: { threadId: 'old-thread', turn: { id: 'resumed-turn', status: 'completed' } } });
    await tick();
    expect(runner.status).toBe('idle');
  });

  it('keeps the legacy idle fallback when a resume response omits thread status', async () => {
    const { runner } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    expect(runner.status).toBe('idle');
  });

  it.each([
    { approvalPolicy: 'on-request', approvalsReviewer: 'auto_review', sandbox: { type: 'workspaceWrite', writableRoots: ['/custom'], networkAccess: true } },
    { approvalPolicy: 'never', approvalsReviewer: 'user', sandbox: { type: 'dangerFullAccess' } },
  ])('preserves effective resume settings through subsequent turns: %j', async settings => {
    const { runner, child } = setup();
    child.resumeSettings = settings;
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    const resume = child.messages.find(m => m['method'] === 'thread/resume')!['params'];
    expect(resume).not.toHaveProperty('approvalPolicy');
    expect(resume).not.toHaveProperty('approvalsReviewer');
    expect(resume).not.toHaveProperty('sandbox');
    runner.send('continue'); await tick();
    expect(child.messages.findLast(m => m['method'] === 'turn/start')?.['params']).toMatchObject({
      approvalPolicy: settings.approvalPolicy,
      approvalsReviewer: settings.approvalsReviewer,
      sandboxPolicy: settings.sandbox,
    });
    await runner.stop();
  });

  it('leaves inherited settings untouched when an older resume response omits them', async () => {
    const { runner, child } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    runner.send('continue'); await tick();
    const params = child.messages.findLast(m => m['method'] === 'turn/start')!['params'];
    expect(params).not.toHaveProperty('approvalPolicy');
    expect(params).not.toHaveProperty('approvalsReviewer');
    expect(params).not.toHaveProperty('sandboxPolicy');
    await runner.stop();
  });

  it('explains that a mid-turn Bypass switch does not remove the active sandbox', async () => {
    const { runner, child, notices } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work', permissionMode: 'default' });
    runner.send('running'); await tick();
    await runner.setPermissionMode('bypassPermissions');
    expect(notices).toContainEqual(expect.stringContaining('next turn'));
    expect(child.messages.some(m => m['method'] === 'turn/settings/update')).toBe(false);
    runner.send('continue'); await tick();
    expect(child.messages.findLast(m => m['method'] === 'turn/start')?.['params']).toMatchObject({
      approvalPolicy: 'never', sandboxPolicy: { type: 'dangerFullAccess' },
    });
    await runner.stop();
  });

  it('bridges Codex question IDs and permission grants through existing permission UI', async () => {
    const { runner, child, permissions } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    child.send({ id: 'question', method: 'item/tool/requestUserInput', params: { threadId: 'old-thread', questions: [
      { id: 'choice', question: 'Choose?', header: 'Choice', options: null },
    ] } });
    expect(permissions[0]).toMatchObject({ toolName: 'AskUserQuestion', input: { questions: [{ options: [] }] } });
    runner.respondPermission(permissions[0]!.requestId, { behavior: 'allow', updatedInput: { answers: { 'Choose?': 'yes' } } });
    expect(child.messages.at(-1)).toEqual({ id: 'question', result: { answers: { choice: { answers: ['yes'] } } } });
    child.send({ id: 'grant', method: 'item/permissions/requestApproval', params: { permissions: { network: { enabled: true } } } });
    runner.respondPermission(permissions[1]!.requestId, { behavior: 'deny' });
    expect(child.messages.at(-1)).toEqual({ id: 'grant', result: { permissions: {}, scope: 'turn' } });
  });

  it.each(['item/commandExecution/requestApproval', 'item/fileChange/requestApproval',
    'item/permissions/requestApproval', 'item/tool/requestUserInput', 'mcpServer/elicitation/request',
    'item/tool/call', 'account/chatgptAuthTokens/refresh', 'attestation/generate', 'currentTime/read',
    'applyPatchApproval', 'execCommandApproval', 'future/request'])('resolves %s safely, including on shutdown', async method => {
    const { runner, child } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    child.send({ id: 'server-request', method, params: { threadId: 'old-thread' } });
    await runner.stop();
    const response = child.messages.find(message => message['id'] === 'server-request');
    expect(response).toBeDefined();
    expect((response?.['error'] as {code?: number} | undefined)?.code).not.toBe(-32601);
  });

  it('declines unsupported MCP elicitation with an explanation and no misleading approval', async () => {
    const { runner, child, permissions, notices } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    child.send({ id: 'form', method: 'mcpServer/elicitation/request', params: { threadId: 'old-thread', mode: 'form' } });
    expect(child.messages.at(-1)).toEqual({ id: 'form', result: { action: 'decline', content: null, _meta: null } });
    expect(permissions).toEqual([]);
    expect(notices).toEqual([expect.stringContaining('does not support')]);
    expect(runner.status).toBe('idle');
    await runner.stop();
  });

  it('filters foreign notifications while a fresh thread is starting', async () => {
    const { runner, child, deltas, permissions, contexts } = setup();
    const started = runner.start({ sessionId: 'placeholder', cwd: '/work', fresh: true });
    child.send({ method: 'item/agentMessage/delta', params: { threadId: 'foreign', delta: 'wrong' } });
    child.send({ method: 'thread/tokenUsage/updated', params: { threadId: 'foreign', tokenUsage: { totalTokens: 999 } } });
    child.send({ id: 'foreign-permission', method: 'item/fileChange/requestApproval', params: { threadId: 'foreign' } });
    await started;
    expect(deltas).toEqual([]);
    expect(contexts).toEqual([]);
    expect(permissions).toEqual([]);
    await runner.stop();
  });

  it('ignores unrelated threads and stale completed turns', async () => {
    const { runner, child, deltas, permissions } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    runner.send('hello');
    await tick();
    child.send({ method: 'item/agentMessage/delta', params: { threadId: 'other', delta: 'wrong' } });
    child.send({ id: 'wrong', method: 'item/fileChange/requestApproval', params: { threadId: 'other' } });
    child.send({ method: 'turn/completed', params: { threadId: 'old-thread', turn: { id: 'older-turn' } } });
    expect(deltas).toEqual([]);
    expect(permissions).toEqual([]);
    expect(runner.status).toBe('running');
    await runner.stop();
  });

  it('closes the app-server when startup fails', async () => {
    const { runner, child } = setup();
    child.failResume = true;
    await expect(runner.start({ sessionId: 'old-thread', cwd: '/work' })).rejects.toThrow(
      'resume failed',
    );
    expect(child.killed).toBe(true);
  });

  it('queues an immediate interrupt until turn/start returns its turn id', async () => {
    const { runner, child } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    child.deferTurn = true;
    runner.send('stop quickly');
    await runner.interrupt();
    const turnStart = child.messages.findLast((message) => message['method'] === 'turn/start')!;
    child.send({ id: turnStart['id'], result: { turn: { id: 'slow-turn' } } });
    await tick();
    expect(child.messages.findLast((message) => message['method'] === 'turn/interrupt')?.['params'])
      .toEqual({ threadId: 'old-thread', turnId: 'slow-turn' });
  });

  it('reports a failed completed turn as an error', async () => {
    const { runner, child } = setup();
    await runner.start({ sessionId: 'old-thread', cwd: '/work' });
    runner.send('fail');
    await tick();
    child.send({
      method: 'turn/completed',
      params: { turn: { id: 'turn-1', status: 'failed', error: { message: 'boom' } } },
    });
    await tick();
    expect(runner.status).toBe('error');
  });
});
