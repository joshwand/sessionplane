import type { ChatItem, Session } from '@sessionplane/protocol';

import type { ModelChoice } from '../src/bridge.js';

/**
 * Fixture content mirroring mock 5b, so a measurement taken here lines up
 * with the same row measured in `Agent Hub.dc.html`. The strings are the
 * mock's strings on purpose: matched text means matched wrapping, and
 * wrapping moves the geometry we are comparing.
 */
export const session: Session = {
  sessionId: 'harness-session',
  project: { rootPath: '/Users/dev/demo-app', name: 'demo-app' },
  title: 'Permission protocol refactor',
  status: 'running',
  liveness: 'attached',
  model: 'fable-5',
  permissionMode: 'default',
  gitBranch: 'rpc-2',
  lastActivityAt: '2026-08-15T18:04:00.000Z',
  contextUsage: { usedTokens: 96_000, maxTokens: 200_000 },
  costUsd: 1.18,
  diffStat: { added: 24, removed: 2, files: 12 },
  transcriptPath: '/Users/dev/.claude/projects/demo-app/harness.jsonl',
};

export const models: ModelChoice[] = [
  { value: 'fable-5', displayName: 'fable-5' },
  { value: 'opus-5', displayName: 'opus-5' },
  { value: 'sonnet-5', displayName: 'sonnet-5' },
];

export const items: ChatItem[] = [
  {
    kind: 'user',
    id: 'u1',
    text: 'shim it at the boundary, not in the handler',
    timestamp: '2026-08-15T18:00:00.000Z',
  },
  {
    kind: 'assistant-text',
    id: 'a1',
    text: 'Decoding at the transport edge keeps handlers version-blind.',
    model: 'fable-5',
    timestamp: '2026-08-15T18:00:20.000Z',
  },
  {
    kind: 'subagent',
    id: 'sub1',
    agentId: 'agent-1',
    agentType: 'general-purpose',
    description: 'Map every v1 call site',
    model: 'fable-5',
    status: 'pending',
    items: [],
    summary: { stepCount: 217, toolNames: ['grep', 'read', 'bash'], status: 'pending' },
    timestamp: '2026-08-15T18:01:00.000Z',
  },
  {
    kind: 'subagent',
    id: 'sub2',
    agentId: 'agent-2',
    agentType: 'general-purpose',
    description: 'Audit webview handlers',
    model: 'fable-5',
    status: 'pending',
    items: [],
    summary: { stepCount: 12, toolNames: ['read'], elapsedMs: 9_000, status: 'pending' },
    timestamp: '2026-08-15T18:01:05.000Z',
  },
  {
    kind: 'tool',
    id: 't1',
    name: 'Edit',
    input: { file_path: '/Users/dev/demo-app/packages/protocol/src/decode.ts' },
    status: 'ok',
    timestamp: '2026-08-15T18:02:00.000Z',
    completedAt: '2026-08-15T18:02:01.000Z',
    file: {
      filePath: '/Users/dev/demo-app/packages/protocol/src/decode.ts',
      structuredPatch: [
        {
          oldStart: 41,
          oldLines: 2,
          newStart: 41,
          newLines: 3,
          lines: [
            ' function decodePermission(raw) {',
            '-  return raw as PermissionResponse;',
            '+  if (raw.v === undefined) return upgradeV1(raw);',
            '+  return raw as PermissionResponse;',
          ],
        },
      ],
    },
  },
  {
    kind: 'tool',
    id: 't2',
    name: 'Bash',
    input: { command: 'pnpm -r test', description: 'Run the workspace test suite' },
    status: 'ok',
    result: { stdout: '  Test Files  21 passed (21)\n       Tests  184 passed (184)\n' },
    timestamp: '2026-08-15T18:02:30.000Z',
    completedAt: '2026-08-15T18:02:44.000Z',
  },
  {
    kind: 'todo',
    id: 'todo1',
    entries: [
      { content: 'Map every v1 call site', activeForm: 'Mapping every v1 call site', status: 'completed' },
      { content: 'Decode at the transport edge', activeForm: 'Decoding at the transport edge', status: 'in_progress' },
      { content: 'Audit the webview handlers', activeForm: 'Auditing the webview handlers', status: 'pending' },
    ],
    timestamp: '2026-08-15T18:03:00.000Z',
  },
];

/** The blocking bar in 5b: a pending permission request docked above the composer. */
export const permission = {
  type: 'permission' as const,
  requestId: 'req-1',
  toolName: 'Bash',
  input: { command: 'git push origin rpc-2', description: 'Push the branch' },
};
