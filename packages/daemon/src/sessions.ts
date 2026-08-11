// SessionService: the daemon's view over the transcript store, mapping
// SessionMeta to protocol Sessions. Live-process status merging layers on in
// the Observer; until then sessions surface with cold-derived statuses.

import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import type { ProjectRef, Session, SessionStatus } from '@vsagent/protocol';
import { ClaudeStore, type SessionMeta } from '@vsagent/transcript';

import type { DaemonEnv } from './env.js';

const LIST_CACHE_TTL_MS = 5_000;

export class SessionService {
  readonly store: ClaudeStore;
  private cache: { at: number; sessions: SessionMeta[] } | undefined;

  constructor(readonly env: DaemonEnv) {
    this.store = new ClaudeStore({
      claudeDir: env.claudeDir,
      claudeStateFile: env.claudeStateFile,
    });
  }

  private async allSessions(): Promise<SessionMeta[]> {
    const now = Date.now();
    if (this.cache !== undefined && now - this.cache.at < LIST_CACHE_TTL_MS) {
      return this.cache.sessions;
    }
    const sessions = await this.store.listAllSessions();
    this.cache = { at: now, sessions };
    return sessions;
  }

  invalidate(): void {
    this.cache = undefined;
  }

  async listProjects(): Promise<ProjectRef[]> {
    const sessions = await this.allSessions();
    const grouped = this.store.groupByProject(sessions);
    return [...grouped.values()]
      .sort((a, b) => b.lastActivityMs - a.lastActivityMs)
      .map((p) => ({ rootPath: p.rootPath, name: p.name }));
  }

  async listSessions(projectPath?: string): Promise<Session[]> {
    const sessions = await this.allSessions();
    const filtered =
      projectPath === undefined ? sessions : sessions.filter((s) => s.cwd === projectPath);
    return filtered.map((meta) => this.toSession(meta));
  }

  async findSession(sessionId: string): Promise<Session | undefined> {
    const sessions = await this.allSessions();
    const meta = sessions.find((s) => s.sessionId === sessionId);
    return meta === undefined ? undefined : this.toSession(meta);
  }

  toSession(meta: SessionMeta): Session {
    const project: ProjectRef = {
      rootPath: meta.cwd.length > 0 ? meta.cwd : '(unknown)',
      name: meta.cwd.length > 0 ? basename(meta.cwd) : '(unknown)',
    };
    const status: SessionStatus = meta.endedWithAssistant ? 'done' : 'unknown';
    const session: Session = {
      sessionId: meta.sessionId,
      project,
      title: meta.title,
      status,
      liveness: 'cold',
      lastActivityAt: new Date(meta.mtimeMs).toISOString(),
      transcriptPath: meta.transcriptPath,
    };
    if (meta.model !== undefined) session.model = meta.model;
    if (meta.gitBranch !== undefined) session.gitBranch = meta.gitBranch;
    if (meta.contextTokens !== undefined) {
      session.contextUsage = { usedTokens: meta.contextTokens };
    }
    return session;
  }

  /** Read CC's daemon auth flag; auth_required means background work stalls. */
  async authRequired(): Promise<boolean> {
    try {
      const raw = await readFile(join(this.env.claudeDir, 'daemon-auth-status.json'), 'utf8');
      const parsed = JSON.parse(raw) as { status?: string };
      return parsed.status === 'auth_required';
    } catch {
      return false;
    }
  }
}
