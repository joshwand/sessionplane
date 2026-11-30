// This fixture is compiled by `pnpm --filter @sessionplane/protocol test`, rather
// than merely transpiled by Vitest. Keep it free of test-runner imports.
import type { EventMap, RpcRequestMap, Session, TaskNode } from '../src/index.js';

const nestedTask: TaskNode = {
  ref: { rootSessionId: 'root', taskKey: 'provider:owner:child' },
  parent: {
    kind: 'task',
    ref: { rootSessionId: 'root', taskKey: 'provider:owner:parent' },
  },
  parentage: 'verified',
  summary: { taskId: 'child', kind: 'subagent', label: 'nested', state: 'running' },
  provider: 'provider',
  ownerSessionId: 'owner',
  executionId: 'retry-2',
  lifetime: 'background',
  relationToOwnerTurn: 'non-blocking',
  observation: 'live',
  control: { canStop: true, canOpenTranscript: true, stopScope: 'task' },
  transcript: { sessionId: 'owner', agentId: 'child' },
  revision: '7',
};

// Unknown provider observations stay representable instead of being guessed.
const unresolvedTask: TaskNode = {
  ref: { rootSessionId: 'root', taskKey: 'future-provider:opaque' },
  parent: null,
  parentage: 'unresolved',
  summary: { taskId: 'opaque', kind: 'tool-run', label: 'future work', state: 'closed' },
  provider: 'future-provider',
  lifetime: 'unknown',
  relationToOwnerTurn: 'unknown',
  observation: 'unknown',
  control: { canStop: false, canOpenTranscript: false, stopScope: 'unknown' },
  revision: '8',
};

const requests: Pick<RpcRequestMap, 'tasks.list' | 'tasks.get' | 'tasks.stop'> = {
  'tasks.list': {
    params: { rootSessionId: 'root', cursor: 'opaque', limit: 200 },
    result: { nodes: [nestedTask], snapshotRevision: '7', nextCursor: 'next', discoveryComplete: false },
  },
  'tasks.get': { params: { ref: nestedTask.ref }, result: { node: nestedTask } },
  'tasks.stop': {
    params: { ref: nestedTask.ref, expectedExecutionId: 'retry-2' },
    result: { accepted: true, node: nestedTask },
  },
};

const events: Pick<EventMap, 'tasks.updated' | 'tasks.removed'> = {
  'tasks.updated': { node: nestedTask, revision: '7' },
  'tasks.removed': { ref: nestedTask.ref, revision: '8' },
};

const oldDaemon: RpcRequestMap['daemon.status']['result'] = { version: 'old', pid: 1 };
const capableDaemon: RpcRequestMap['daemon.status']['result'] = {
  ...oldDaemon,
  capabilities: { taskTree: { rpcVersion: 1, storeVersion: 1 } },
};

// The direct-task projection and legacy stop route remain unchanged.
const legacySession: Session = {
  sessionId: 'root',
  project: { rootPath: '/work', name: 'work' },
  title: 'Existing client session',
  status: 'running',
  liveness: 'attached',
  lastActivityAt: '2026-09-08T00:00:00.000Z',
  transcriptPath: '/work/session.jsonl',
  tasks: [{ taskId: 'direct-task', kind: 'subagent', label: 'direct', state: 'running' }],
};
const legacyStop: RpcRequestMap['sessions.stopTask'] = {
  params: { sessionId: legacySession.sessionId, taskId: legacySession.tasks![0]!.taskId },
  result: { stopped: true },
};

void requests;
void events;
void capableDaemon;
void unresolvedTask;
void legacyStop;
