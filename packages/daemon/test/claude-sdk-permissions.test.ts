// Permission requests enter ClaudeSdkRunner through the SDK callback. These
// tests keep that boundary explicit so optional subagent provenance cannot be
// accidentally lost in a private helper refactor.

import type { PermissionResult } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it, vi } from 'vitest';

import type { RunnerEvents } from '../src/runners/runner.js';

const queryCalls: Array<{ options: Record<string, unknown> }> = [];
const permissionModeChanges: string[] = [];

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    query: (args: { options: Record<string, unknown> }) => {
      queryCalls.push(args);
      let finish!: () => void;
      const finished = new Promise<void>((resolve) => { finish = resolve; });
      return {
        async interrupt() { finish(); },
        async setPermissionMode(mode: string) { permissionModeChanges.push(mode); },
        async *[Symbol.asyncIterator]() { await finished; },
      };
    },
  };
});

const { ClaudeSdkRunner } = await import('../src/runners/claude-sdk.js');

type CanUseTool = (
  toolName: string,
  input: Record<string, unknown>,
  context: { signal: AbortSignal; agentID?: string; toolUseID: string; requestId: string },
) => Promise<PermissionResult>;

function setup() {
  const requests: Parameters<RunnerEvents['onPermissionRequest']>[0][] = [];
  const resolved: string[] = [];
  const statuses: string[] = [];
  const runner = new ClaudeSdkRunner({
    onStatus: (status) => statuses.push(status),
    onDelta: () => {},
    onPermissionRequest: (request) => requests.push(request),
    onPermissionResolved: (requestId) => resolved.push(requestId),
  });
  return { runner, requests, resolved, statuses };
}

async function callback(runner: ClaudeSdkRunner): Promise<CanUseTool> {
  queryCalls.length = 0;
  await runner.start({ sessionId: 'root-session', cwd: '/tmp', fresh: true });
  return queryCalls[0]?.options['canUseTool'] as CanUseTool;
}

async function consumeParentResult(runner: ClaudeSdkRunner): Promise<void> {
  const handle = {
    async *[Symbol.asyncIterator]() {
      yield { type: 'stream_event', event: { type: 'message_start' } };
      yield { type: 'result', subtype: 'success', usage: {}, modelUsage: {} };
    },
  };
  await (runner as unknown as { consume(handle: unknown): Promise<void> }).consume(handle);
}

describe('ClaudeSdkRunner SDK permission callback', () => {
  it.each([
    { fresh: true, initialMode: 'plan' },
    { fresh: true, initialMode: 'bypassPermissions' },
    { fresh: true, initialMode: undefined },
    { fresh: false, initialMode: 'plan' },
    { fresh: false, initialMode: 'bypassPermissions' },
    { fresh: false, initialMode: undefined },
  ])('enables a runtime bypass switch for $fresh fresh and resumed runners while preserving $initialMode', async ({ fresh, initialMode }) => {
    queryCalls.length = 0;
    permissionModeChanges.length = 0;
    const { runner } = setup();

    await runner.start({
      sessionId: 'permission-mode-session',
      cwd: '/tmp',
      fresh,
      ...(initialMode === undefined ? {} : { permissionMode: initialMode }),
    });

    expect(queryCalls[0]?.options).toMatchObject({
      allowDangerouslySkipPermissions: true,
      ...(initialMode === undefined ? {} : { permissionMode: initialMode }),
    });
    expect(queryCalls[0]?.options).toHaveProperty(fresh ? 'sessionId' : 'resume', 'permission-mode-session');
    if (initialMode === undefined) {
      expect(queryCalls[0]?.options).not.toHaveProperty('permissionMode');
    }

    await runner.setPermissionMode('bypassPermissions');
    expect(permissionModeChanges).toEqual(['bypassPermissions']);
    await runner.stop();
  });

  it('preserves SDK-reported nested and root provenance without inventing an agent id', async () => {
    const { runner, requests } = setup();
    const canUseTool = await callback(runner);

    const nested = canUseTool('Bash', { command: 'nested' }, {
      signal: new AbortController().signal,
      agentID: 'agent-nested',
      toolUseID: 'tool-nested',
      requestId: 'sdk-request-nested',
    });
    const root = canUseTool('Read', { file_path: 'README.md' }, {
      signal: new AbortController().signal,
      toolUseID: 'tool-root',
      requestId: 'sdk-request-root',
    });

    expect(requests).toHaveLength(2);
    expect(requests[0]).toMatchObject({
      toolName: 'Bash', input: { command: 'nested' }, agentId: 'agent-nested', toolUseId: 'tool-nested',
    });
    expect(requests[1]).toMatchObject({
      toolName: 'Read', input: { file_path: 'README.md' }, toolUseId: 'tool-root',
    });
    expect(requests[1]).not.toHaveProperty('agentId');
    expect(requests[0]?.requestId).not.toBe('sdk-request-nested');

    runner.respondPermission(requests[0]!.requestId, { behavior: 'allow' });
    runner.respondPermission(requests[1]!.requestId, { behavior: 'deny' });
    await expect(nested).resolves.toMatchObject({ behavior: 'allow' });
    await expect(root).resolves.toMatchObject({ behavior: 'deny' });
    await runner.stop();
  });

  it('settles concurrent requests independently and stays actionable until the last one resolves', async () => {
    const { runner, requests, resolved, statuses } = setup();
    const canUseTool = await callback(runner);
    const first = canUseTool('Bash', { command: 'one' }, {
      signal: new AbortController().signal, toolUseID: 'tool-one', requestId: 'sdk-one',
    });
    const second = canUseTool('Bash', { command: 'two' }, {
      signal: new AbortController().signal, toolUseID: 'tool-two', requestId: 'sdk-two',
    });

    expect(runner.respondPermission('not-a-pending-request', { behavior: 'allow' })).toBe(false);
    expect(resolved).toEqual([]);
    runner.respondPermission(requests[0]!.requestId, { behavior: 'allow' });
    await expect(first).resolves.toMatchObject({ behavior: 'allow' });
    expect(resolved).toEqual([requests[0]!.requestId]);
    expect(runner.status).toBe('needs-input');
    expect(statuses.at(-1)).toBe('needs-input');

    runner.respondPermission(requests[1]!.requestId, { behavior: 'deny' });
    await expect(second).resolves.toMatchObject({ behavior: 'deny' });
    expect(resolved).toEqual([requests[0]!.requestId, requests[1]!.requestId]);
    expect(runner.status).toBe('running');
    await runner.stop();
  });

  it('handles an already-aborted callback and teardown once each', async () => {
    const { runner, requests, resolved } = setup();
    const canUseTool = await callback(runner);
    const aborted = new AbortController();
    aborted.abort();
    await expect(canUseTool('Bash', {}, {
      signal: aborted.signal, toolUseID: 'tool-aborted', requestId: 'sdk-aborted',
    })).resolves.toMatchObject({ behavior: 'deny', interrupt: true });
    expect(requests).toEqual([]);
    expect(resolved).toHaveLength(1);

    const controller = new AbortController();
    const pending = canUseTool('Bash', {}, {
      signal: controller.signal, toolUseID: 'tool-stop', requestId: 'sdk-stop',
    });
    const requestId = requests[0]!.requestId;
    await runner.stop();
    controller.abort();
    await expect(pending).resolves.toMatchObject({ behavior: 'deny', message: 'runner stopped' });
    expect(resolved.filter((id) => id === requestId)).toHaveLength(1);
    expect(runner.status).toBe('exited');
    expect(runner.respondPermission(requestId, { behavior: 'allow' })).toBe(false);
  });

  it('does not let a parent turn or a stale resolution clear nested permission attention', async () => {
    const { runner, requests, statuses } = setup();
    const canUseTool = await callback(runner);
    const pending = canUseTool('Bash', {}, {
      signal: new AbortController().signal, agentID: 'agent-nested', toolUseID: 'tool-nested', requestId: 'sdk-nested',
    });
    const statusesAfterPrompt = statuses.length;

    runner.send('parent turn continues');
    expect(runner.status).toBe('needs-input');
    await consumeParentResult(runner);
    expect(statuses.slice(statusesAfterPrompt)).toEqual(['exited']);
    expect(runner.status).toBe('exited');

    runner.respondPermission(requests[0]!.requestId, { behavior: 'allow' });
    await expect(pending).resolves.toMatchObject({ behavior: 'allow' });
    expect(runner.status).toBe('exited');
    await runner.stop();
  });
});
