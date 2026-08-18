// SessionService: the daemon's view over the transcript store, mapping
// SessionMeta to protocol Sessions. Live-process status merging layers on in
// the Observer; until then sessions surface with cold-derived statuses.

import { readFile } from 'node:fs/promises';
import { basename, join, sep } from 'node:path';

import type { ProjectRef, Session, SessionStatus } from '@vsagent/protocol';
import { ClaudeStore, type LastToolUse, type SessionMeta } from '@vsagent/transcript';

import type { DaemonEnv } from './env.js';
import { readAuthRequired } from './auth-status.js';
import { CodexCatalog } from './codex-catalog.js';
import { DiffStatIndex } from './diff-stat.js';
import { WORKTREES_PATH_MARKER } from './worktree.js';

const LIST_CACHE_TTL_MS = 5_000;

export interface SessionServiceOptions {
  /** Notified when a background diff-stat scan changes a session's totals. */
  onDiffStatUpdate?: (sessionId: string) => void;
  /**
   * Notified when a full store scan finds sessions that a previous scan saw
   * and the store no longer holds — a deleted or moved transcript. The scan is
   * the only moment the daemon can learn this, since nothing watches every
   * transcript file. Returns the ids it chose not to announce, which stay
   * known so a later scan diffs them again.
   */
  onSessionsRemoved?: (sessionIds: string[]) => string[] | void;
  /** Override/disable Codex discovery; primarily an integration-test seam. */
  codexCatalog?: CodexCatalog | null;
}

export class SessionService {
  readonly store: ClaudeStore;
  readonly codexCatalog: CodexCatalog | undefined;
  readonly diffStats: DiffStatIndex;
  private cache: { at: number; sessions: SessionMeta[] } | undefined;
  /**
   * Last tool call per session, kept from the store scan so the server can
   * rebuild an activity line synchronously while decorating a session.
   */
  private readonly lastTools = new Map<string, LastToolUse>();
  /**
   * Session ids the most recent full scan found, kept across cache
   * invalidations so a scan can name what disappeared since the last one.
   */
  private knownSessionIds = new Set<string>();
  /**
   * Sessions the most recent complete scan found, so a later scan that fails
   * partway can still answer for the sessions it could not read.
   */
  private lastGoodSessions: SessionMeta[] = [];
  private readonly onSessionsRemoved: ((sessionIds: string[]) => string[] | void) | undefined;

  constructor(
    readonly env: DaemonEnv,
    options: SessionServiceOptions = {},
  ) {
    this.onSessionsRemoved = options.onSessionsRemoved;
    this.store = new ClaudeStore({
      claudeDir: env.claudeDir,
      claudeStateFile: env.claudeStateFile,
    });
    this.codexCatalog = options.codexCatalog === null
      ? undefined
      : options.codexCatalog ??
        (env.codexHome === undefined ? undefined : new CodexCatalog({ codexHome: env.codexHome }));
    const indexOptions: ConstructorParameters<typeof DiffStatIndex>[0] = {};
    if (options.onDiffStatUpdate !== undefined) indexOptions.onUpdate = options.onDiffStatUpdate;
    this.diffStats = new DiffStatIndex(indexOptions);
  }

  /** The last tool a session invoked, as of the most recent store scan. */
  lastToolUse(sessionId: string): LastToolUse | undefined {
    return this.lastTools.get(sessionId);
  }

  private async allSessions(): Promise<SessionMeta[]> {
    const now = Date.now();
    if (this.cache !== undefined && now - this.cache.at < LIST_CACHE_TTL_MS) {
      return this.cache.sessions;
    }
    const scan = await this.store.scanAllSessions();
    if (!scan.complete) return this.serveIncompleteScan(scan.sessions);
    const sessions = scan.sessions;
    // A full scan is also the only moment we know which sessions still exist,
    // so it is where the last-tool map sheds sessions whose transcript is
    // gone. toSession repopulates every survivor on the way out.
    const alive = new Set(sessions.map((s) => s.sessionId));
    for (const sessionId of this.lastTools.keys()) {
      if (!alive.has(sessionId)) this.lastTools.delete(sessionId);
    }
    // Same reasoning one level up: a session the previous scan found and this
    // one does not has ceased to exist for every client, and this is the only
    // place that fact is observable.
    const gone = [...this.knownSessionIds].filter((sessionId) => !alive.has(sessionId));
    this.knownSessionIds = alive;
    this.lastGoodSessions = sessions;
    this.cache = { at: now, sessions };
    if (gone.length > 0) {
      // publishRemoved reports back the ids whose announcement it suppressed.
      // Those stay known so a later scan can diff them again; forgetting them
      // here would mean no scan ever names them and the removal is lost.
      const suppressed = this.onSessionsRemoved?.(gone) ?? [];
      for (const sessionId of suppressed) this.knownSessionIds.add(sessionId);
    }
    return sessions;
  }

  /**
   * A scan that could not read part of the store, answered from what the last
   * good scan knew. Sessions the failed scan did see are current; the rest are
   * carried forward at their last-known state rather than dropped, since a
   * failed read is not evidence of deletion. Nothing is diffed as removed and
   * the cache is left expired, so the next call retries the store.
   */
  private serveIncompleteScan(scanned: SessionMeta[]): SessionMeta[] {
    const seen = new Set(scanned.map((s) => s.sessionId));
    const merged = [
      ...scanned,
      ...this.lastGoodSessions.filter((s) => !seen.has(s.sessionId)),
    ].sort((a, b) => b.mtimeMs - a.mtimeMs);
    if (merged.length === 0) {
      // Nothing scanned and nothing remembered: answering with an empty store
      // would be indistinguishable from a user who has no sessions, and every
      // client reads that as "everything is gone".
      throw new Error('Could not read the Claude session store');
    }
    this.knownSessionIds = new Set(merged.map((s) => s.sessionId));
    return merged;
  }

  invalidate(): void {
    this.cache = undefined;
  }

  async listProjects(): Promise<ProjectRef[]> {
    const sessions = await this.allSessions();
    const grouped = this.store.groupByProject(sessions);
    const projects = new Map(
      [...grouped.values()].map((project) => [project.rootPath, {
        rootPath: project.rootPath,
        name: project.name,
        lastActivityMs: project.lastActivityMs,
      }]),
    );
    for (const session of await this.listCodexSessions()) {
      const activity = Date.parse(session.lastActivityAt);
      const previous = projects.get(session.project.rootPath);
      if (previous === undefined || activity > previous.lastActivityMs) {
        projects.set(session.project.rootPath, { ...session.project, lastActivityMs: activity });
      }
    }
    return [...projects.values()]
      .sort((a, b) => b.lastActivityMs - a.lastActivityMs)
      .map((p) => ({ rootPath: p.rootPath, name: p.name }));
  }

  async listSessions(projectPath?: string): Promise<Session[]> {
    const sessions = await this.allSessions();
    const filtered =
      projectPath === undefined ? sessions : sessions.filter((s) => s.cwd === projectPath);
    return [
      ...filtered.map((meta) => this.toSession(meta)),
      ...(await this.listCodexSessions(projectPath)),
    ].sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
  }

  async findSession(sessionId: string): Promise<Session | undefined> {
    const sessions = await this.allSessions();
    const meta = sessions.find((s) => s.sessionId === sessionId);
    if (meta !== undefined) return this.toSession(meta);
    return this.codexCatalog?.findSession(sessionId);
  }

  async createCodexSession(options: { cwd: string; model?: string }): Promise<Session> {
    if (this.codexCatalog === undefined) throw new Error('Codex support is not configured');
    return this.codexCatalog.createSession(options);
  }

  private async listCodexSessions(projectPath?: string): Promise<Session[]> {
    if (this.codexCatalog === undefined) return [];
    try {
      return await this.codexCatalog.listSessions(projectPath);
    } catch (error) {
      // Claude remains usable when Codex is not installed or not signed in.
      if (process.env['VSAGENT_DEBUG_RUNNER'] === '1') {
        console.error(`[codex-catalog] ${String(error)}`);
      }
      return [];
    }
  }

  toSession(meta: SessionMeta): Session {
    const project: ProjectRef = {
      rootPath: meta.cwd.length > 0 ? meta.cwd : '(unknown)',
      name: meta.cwd.length > 0 ? basename(meta.cwd) : '(unknown)',
    };
    const status: SessionStatus = meta.endedWithAssistant ? 'done' : 'unknown';
    const session: Session = {
      sessionId: meta.sessionId,
      provider: 'claude',
      project,
      title: meta.title,
      status,
      liveness: 'cold',
      lastActivityAt: new Date(meta.mtimeMs).toISOString(),
      transcriptPath: meta.transcriptPath,
    };
    // Cold worktree recovery: a cwd under <repo>/.claude/worktrees/ identifies
    // the parent repo purely by string, with no git calls in this hot path.
    // worktreePath is the worktree root itself, so a cwd deeper inside the
    // worktree truncates to <repo>/.claude/worktrees/<name>.
    const markerIndex = meta.cwd.indexOf(WORKTREES_PATH_MARKER);
    if (markerIndex > 0) {
      const afterMarker = markerIndex + WORKTREES_PATH_MARKER.length;
      const worktreeName = meta.cwd.slice(afterMarker).split(sep)[0] ?? '';
      session.repoRootPath = meta.cwd.slice(0, markerIndex);
      session.worktreePath = meta.cwd.slice(0, afterMarker) + worktreeName;
    }
    if (meta.model !== undefined) session.model = meta.model;
    if (meta.permissionMode !== undefined) session.permissionMode = meta.permissionMode;
    if (meta.gitBranch !== undefined) session.gitBranch = meta.gitBranch;
    if (meta.contextTokens !== undefined) {
      session.contextUsage = { usedTokens: meta.contextTokens };
    }
    if (meta.turnCount !== undefined) session.turnCount = meta.turnCount;
    if (meta.assistantTurnCount !== undefined) {
      session.assistantTurnCount = meta.assistantTurnCount;
    }
    if (meta.lastToolUse !== undefined) {
      this.lastTools.set(meta.sessionId, meta.lastToolUse);
    } else {
      this.lastTools.delete(meta.sessionId);
    }
    // An exact store-derived footprint wins over an index-derived one, and
    // makes the index scan unnecessary: the head scan read this transcript in
    // full, so its totals — zeros included — are proven rather than pending.
    // Only transcripts too large for that scan fall through to the index.
    const diffStat =
      meta.diffStat ??
      this.diffStats.get({
        sessionId: meta.sessionId,
        transcriptPath: meta.transcriptPath,
        sizeBytes: meta.sizeBytes,
        mtimeMs: meta.mtimeMs,
      });
    if (diffStat !== undefined) session.diffStat = diffStat;
    // No activity subtitle here. This record has no idea whether a runner is
    // attached, what permission requests are pending, or when the status
    // began, so a sentence built from it would contradict the one the daemon
    // builds on every other publish path. DaemonServer.withActivity is the
    // single builder; it runs over every session before it reaches a client.
    return session;
  }

  /** Read CC's daemon auth flag; auth_required means background work stalls. */
  async authRequired(): Promise<boolean> {
    return readAuthRequired(this.env.claudeDir);
  }
}
