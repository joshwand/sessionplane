import { describe, expect, it } from 'vitest';

import { RpcErrorCodes, type EventMap, type RpcRequestMap, type TaskNode } from '../src/index.js';

const childRef = { rootSessionId: 'root-session', taskKey: 'provider-a:owner-1:child-1' } as const;

/**
 * Compile-time fixtures deliberately exercise nesting and provider facts that
 * existing direct `TaskSummary` rows cannot express.
 */
const recursiveNode = {
  ref: childRef,
  parent: {
    kind: 'task',
    ref: { rootSessionId: 'root-session', taskKey: 'provider-a:owner-1:parent-1' },
  },
  parentage: 'verified',
  summary: { taskId: 'child-1', kind: 'subagent', label: 'child', state: 'running' },
  provider: 'provider-a',
  ownerSessionId: 'owner-1',
  executionId: 'attempt-2',
  lifetime: 'background',
  relationToOwnerTurn: 'non-blocking',
  observation: 'live',
  control: { canStop: true, canOpenTranscript: true, stopScope: 'task' },
  transcript: { sessionId: 'owner-1', agentId: 'child-1' },
  revision: '42',
} satisfies TaskNode;

const unresolvedNode = {
  ref: { rootSessionId: 'root-session', taskKey: 'future-provider:opaque' },
  parent: null,
  parentage: 'unresolved',
  summary: { taskId: 'opaque', kind: 'tool-run', label: 'future work', state: 'closed' },
  provider: 'future-provider',
  lifetime: 'unknown',
  relationToOwnerTurn: 'unknown',
  observation: 'unknown',
  control: { canStop: false, canOpenTranscript: false, stopScope: 'unknown' },
  revision: '43',
} satisfies TaskNode;

const taskRequests = {
  'tasks.list': {
    params: { rootSessionId: 'root-session', cursor: 'opaque', limit: 200 },
    result: { nodes: [recursiveNode], snapshotRevision: '42', nextCursor: 'next', discoveryComplete: false },
  },
  'tasks.get': { params: { ref: childRef }, result: { node: recursiveNode } },
  'tasks.stop': {
    params: { ref: childRef, expectedExecutionId: 'attempt-2' },
    result: { accepted: true, node: recursiveNode },
  },
} satisfies Pick<RpcRequestMap, 'tasks.list' | 'tasks.get' | 'tasks.stop'>;

const taskEvents = {
  'tasks.updated': { node: recursiveNode, revision: '42' },
  'tasks.removed': { ref: childRef, revision: '43' },
} satisfies Pick<EventMap, 'tasks.updated' | 'tasks.removed'>;

describe('recursive task protocol contract', () => {
  it('keeps the task RPC fixtures and events structurally compatible', () => {
    expect(taskRequests['tasks.list'].result.nodes).toEqual([recursiveNode]);
    expect(taskRequests['tasks.stop'].result.accepted).toBe(true);
    expect(taskEvents['tasks.removed'].ref).toEqual(childRef);
    expect(unresolvedNode.parentage).toBe('unresolved');
    expect(unresolvedNode.control.stopScope).toBe('unknown');
  });

  it('keeps task errors stable and leaves capabilities optional for old daemons', () => {
    const oldDaemon: RpcRequestMap['daemon.status']['result'] = { version: 'old', pid: 1 };
    const capableDaemon: RpcRequestMap['daemon.status']['result'] = {
      ...oldDaemon,
      capabilities: { taskTree: { rpcVersion: 1, storeVersion: 1 } },
    };

    expect(oldDaemon.capabilities).toBeUndefined();
    expect(capableDaemon.capabilities?.taskTree).toEqual({ rpcVersion: 1, storeVersion: 1 });
    expect(RpcErrorCodes.TaskNotFound).toBe(-32009);
    expect(RpcErrorCodes.TaskSnapshotExpired).toBe(-32011);
    expect(RpcErrorCodes.TaskNotControllable).toBe(-32012);
    expect(RpcErrorCodes.TaskIdentityMismatch).toBe(-32013);
  });
});
