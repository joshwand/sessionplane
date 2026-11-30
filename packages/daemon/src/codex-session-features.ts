import type { ContextUsage, TaskSummary, TokenUsageBreakdown } from '@sessionplane/protocol';
import type { UserContentBlock } from './attachments.js';
import type { UserInput } from './generated/codex/v2/UserInput.js';
import type { ApprovalsReviewer } from './generated/codex/v2/ApprovalsReviewer.js';
import type { AskForApproval } from './generated/codex/v2/AskForApproval.js';
import type { SandboxPolicy } from './generated/codex/v2/SandboxPolicy.js';

export function codexUserInput(text: string, attachments: readonly UserContentBlock[] = []): UserInput[] {
  const input: UserInput[] = text ? [{ type: 'text', text, text_elements: [] }] : [];
  for (const block of attachments) {
    if (block.type === 'text') input.push({ type: 'text', text: block.text, text_elements: [] });
    else if (block.type === 'image') input.push({ type: 'image', url: block.source.type === 'url'
      ? block.source.url : `data:${block.source.media_type};base64,${block.source.data}` });
    else if (block.type === 'localImage' || block.type === 'mention' || block.type === 'skill') input.push(block);
    else throw new Error('Codex does not support PDF or text-file attachments');
  }
  return input;
}

/** Auto delegates decisions to Codex’s native reviewer while retaining the workspace sandbox. */
export function codexPermissionPolicies(mode = 'default', cwd?: string): {
  approvalPolicy: AskForApproval; approvalsReviewer: ApprovalsReviewer; sandbox: 'read-only' | 'workspace-write' | 'danger-full-access'; sandboxPolicy: SandboxPolicy;
} {
  if (mode === 'bypassPermissions') return { approvalPolicy: 'never', approvalsReviewer: 'user', sandbox: 'danger-full-access', sandboxPolicy: { type: 'dangerFullAccess' } };
  if (mode === 'plan') return { approvalPolicy: 'never', approvalsReviewer: 'user', sandbox: 'read-only', sandboxPolicy: { type: 'readOnly', networkAccess: false } };
  const approvalPolicy = mode === 'dontAsk' ? 'never' : mode === 'acceptEdits' || mode === 'auto' ? 'on-request' : 'untrusted';
  return { approvalPolicy, approvalsReviewer: mode === 'auto' ? 'auto_review' : 'user', sandbox: 'workspace-write', sandboxPolicy: {
    type: 'workspaceWrite', writableRoots: cwd ? [cwd] : [], networkAccess: false,
    excludeTmpdirEnvVar: false, excludeSlashTmp: false,
  } };
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};
}
function count(value: unknown): number { return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0; }
function breakdown(value: unknown): TokenUsageBreakdown {
  const raw = record(value);
  return { totalTokens: count(raw.totalTokens), inputTokens: count(raw.inputTokens), cachedInputTokens: count(raw.cachedInputTokens),
    cacheWriteInputTokens: count(raw.cacheWriteInputTokens), outputTokens: count(raw.outputTokens), reasoningOutputTokens: count(raw.reasoningOutputTokens) };
}
/** Last-turn occupancy is not the cumulative billed token total. */
export function codexContextUsage(value: unknown): ContextUsage {
  const raw = record(value);
  const total = breakdown(raw.total ?? raw);
  const last = breakdown(raw.last ?? raw.total ?? raw);
  const max = count(raw.modelContextWindow);
  return { usedTokens: last.totalTokens, ...(max > 0 ? { maxTokens: max } : {}), total, last };
}

export class CodexTaskTracker {
  private readonly tasks = new Map<string, TaskSummary>();
  snapshot(): TaskSummary[] { return [...this.tasks.values()]; }
  update(value: unknown): TaskSummary[] | undefined {
    const item = record(value);
    if (item.type === 'subAgentActivity' && typeof item.agentThreadId === 'string') {
      const id = item.agentThreadId;
      const state = item.kind === 'completed' ? 'ok' : item.kind === 'interrupted' ? 'stopped' : 'running';
      const previous = this.tasks.get(id);
      this.tasks.set(id, { ...previous, taskId: id, kind: 'subagent', label: typeof item.agentPath === 'string' ? item.agentPath : id, state,
        ...(typeof item.id === 'string' ? { toolUseId: item.id } : {}) });
    } else if (item.type === 'collabAgentToolCall') {
      for (const [id, value] of Object.entries(record(item.agentsStates))) {
        const agent = record(value);
        const state = agent.status === 'completed' ? 'ok' : agent.status === 'errored' || agent.status === 'notFound' ? 'error'
          : agent.status === 'interrupted' ? 'stopped' : agent.status === 'shutdown' ? 'closed' : 'running';
        const previous = this.tasks.get(id);
        this.tasks.set(id, { ...previous, taskId: id, kind: 'subagent', label: previous?.label ?? id, state,
          ...(typeof agent.message === 'string' ? { detail: agent.message } : {}) });
      }
    } else return undefined;
    return [...this.tasks.values()];
  }
  remove(threadId: string): TaskSummary[] | undefined {
    return this.tasks.delete(threadId) ? [...this.tasks.values()] : undefined;
  }
}

export function validateCodexNativeInputs(value: unknown): import('@sessionplane/protocol').CodexNativeInput[] {
  if (!Array.isArray(value) || value.length > 20) throw new Error('nativeInputs must be an array of at most 20 references');
  return value.map(raw => {
    const input = record(raw);
    if (typeof input.path !== 'string' || !input.path.trim() || input.path.includes('\0')) throw new Error('native input path must be non-empty');
    if (input.type === 'localImage') return {type: 'localImage', path: input.path};
    if ((input.type === 'mention' || input.type === 'skill') && typeof input.name === 'string' && input.name.trim()) return {type: input.type, path: input.path, name: input.name};
    throw new Error('native inputs support localImage, mention and skill only');
  });
}
