import { basename } from 'node:path';

import type { ProjectRef, Session } from '@vsagent/protocol';

import { CodexAppServerTransport } from './runners/codex-app-server.js';

type JsonObject = Record<string, unknown>;

export interface CodexCatalogOptions {
  codexHome?: string;
  transportFactory?: () => CodexAppServerTransport;
}

export interface CodexCreateSessionOptions {
  cwd: string;
  model?: string;
}

function object(value: unknown): JsonObject {
  return typeof value === 'object' && value !== null ? value as JsonObject : {};
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function epochIso(value: unknown): string {
  const seconds = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return new Date(seconds * 1_000).toISOString();
}

function sessionStatus(value: unknown): Session['status'] {
  const raw = typeof value === 'string' ? value : text(object(value)['type']);
  if (raw === 'active') return 'running';
  if (raw === 'idle') return 'done';
  if (raw === 'systemError') return 'error';
  if (raw === 'notLoaded') return 'unknown';
  return 'done';
}

/** Normalize app-server Thread metadata into the daemon's session vocabulary. */
export function codexThreadToSession(value: unknown): Session | undefined {
  const thread = object(value);
  const sessionId = text(thread['id']);
  if (sessionId === undefined) return undefined;
  const cwd = text(thread['cwd']) ?? '(unknown)';
  const preview = text(thread['preview'])?.trim();
  const title = preview?.split('\n')[0]?.trim() || 'New Codex session';
  const transcriptPath = text(thread['path']) ?? `codex:${sessionId}`;
  const session: Session = {
    sessionId,
    provider: 'codex',
    project: { rootPath: cwd, name: cwd === '(unknown)' ? cwd : basename(cwd) },
    title,
    status: sessionStatus(thread['status']),
    liveness: 'cold',
    lastActivityAt: epochIso(thread['updatedAt'] ?? thread['createdAt']),
    transcriptPath,
  };
  const turns = Array.isArray(thread['turns']) ? thread['turns'] : undefined;
  const gitInfo = object(thread['gitInfo']);
  if (typeof gitInfo['branch'] === 'string') session.gitBranch = gitInfo['branch'];
  if (turns !== undefined) {
    session.turnCount = turns.length;
    session.assistantTurnCount = turns.filter((raw) => {
      const turn = object(raw);
      return Array.isArray(turn['items']) && turn['items'].some((item) => object(item)['type'] === 'agentMessage');
    }).length;
  }
  return session;
}

/** Session discovery and creation through short-lived app-server connections. */
export class CodexCatalog {
  private readonly transportFactory: () => CodexAppServerTransport;

  constructor(options: CodexCatalogOptions = {}) {
    this.transportFactory = options.transportFactory ?? (() => new CodexAppServerTransport({
      ...(options.codexHome === undefined ? {} : { env: { CODEX_HOME: options.codexHome } }),
    }));
  }

  async listSessions(projectPath?: string): Promise<Session[]> {
    return this.withTransport(async (transport) => {
      const threads: unknown[] = [];
      let cursor: string | undefined;
      do {
        const params: JsonObject = { limit: 100 };
        if (cursor !== undefined) params['cursor'] = cursor;
        const page = object(await transport.request('thread/list', params));
        if (Array.isArray(page['data'])) threads.push(...page['data']);
        cursor = text(page['nextCursor']);
      } while (cursor !== undefined);
      return threads
        .map(codexThreadToSession)
        .filter((session): session is Session => session !== undefined)
        .filter((session) => projectPath === undefined || session.project.rootPath === projectPath)
        .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
    });
  }

  async listProjects(): Promise<ProjectRef[]> {
    const projects = new Map<string, ProjectRef>();
    for (const session of await this.listSessions()) projects.set(session.project.rootPath, session.project);
    return [...projects.values()];
  }

  async findSession(sessionId: string): Promise<Session | undefined> {
    return this.withTransport(async (transport) => {
      try {
        const result = object(await transport.request('thread/read', { threadId: sessionId, includeTurns: true }));
        return codexThreadToSession(result['thread']);
      } catch {
        return undefined;
      }
    });
  }

  async createSession(options: CodexCreateSessionOptions): Promise<Session> {
    return this.withTransport(async (transport) => {
      const params: JsonObject = { cwd: options.cwd };
      if (options.model !== undefined) params['model'] = options.model;
      const result = object(await transport.request('thread/start', params));
      const session = codexThreadToSession(result['thread']);
      if (session === undefined) throw new Error('Codex thread/start returned no thread');
      return session;
    });
  }

  private async withTransport<T>(operation: (transport: CodexAppServerTransport) => Promise<T>): Promise<T> {
    const transport = this.transportFactory();
    try {
      await transport.connect();
      return await operation(transport);
    } finally {
      transport.close();
    }
  }
}
