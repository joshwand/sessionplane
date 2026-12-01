// SessionService: the daemon's view over the transcript store, mapping
// SessionMeta to protocol Sessions. Live-process status merging layers on in
// the Observer; until then sessions surface with cold-derived statuses.

import { readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';

import type { AgentProvider, ProjectRef, Session, SessionStatus } from '@sessionplane/protocol';
import { ClaudeStore, type LastToolUse, type SessionMeta } from '@sessionplane/transcript';

import type { DaemonEnv } from './env.js';
import { readAuthRequired } from './auth-status.js';
import { CodexCatalog } from './codex-catalog.js';
import { isCodexInstalled } from './runners/codex-executable.js';
import { CODEX_NOT_INSTALLED_MESSAGE } from './runners/codex-app-server.js';
import { DiffStatIndex } from './diff-stat.js';
import { locateWorktree } from './worktree.js';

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
   * A store scan already in flight. Every caller that misses the TTL cache
   * while one is running awaits this instead of starting its own: B25 found
   * one 70-second daemon lifetime, driven by a single session's single turn,
   * launch 20 full scans concurrently, each paying the same 15-30s store-walk
   * cost. Cleared once the scan settles, success or failure, so the next
   * caller after that starts a fresh one rather than replaying a stale error.
   */
  private scanInFlight: { generation: number; promise: Promise<SessionMeta[]> } | undefined;
  /**
   * Bumped by invalidate(). A scan started before the bump answers callers
   * that were already waiting on it, but a caller arriving after invalidate()
   * needs to see whatever invalidate() was reacting to (a store write of its
   * own, typically) and must not be handed that stale scan's answer just
   * because it happened to still be in flight — so it starts a fresh scan
   * instead of coalescing into one that cannot reflect the reason it invalidated.
   */
  private scanGeneration = 0;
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
        (env.codexHome === undefined
          ? undefined
          : new CodexCatalog({ codexHome: env.codexHome }));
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
    // A scan already running answers every caller that arrives while it is in
    // flight, rather than each starting its own store walk. Without this, N
    // callers racing a cold or expired cache produce N full scans of the same
    // store for the same instant, which is the stampede B25 measured. The
    // generation check excludes a scan that predates an invalidate() call
    // made since it started — see scanGeneration's doc comment.
    if (this.scanInFlight !== undefined && this.scanInFlight.generation === this.scanGeneration) {
      return this.scanInFlight.promise;
    }
    const generation = this.scanGeneration;
    const promise = this.performScan(generation);
    this.scanInFlight = { generation, promise };
    try {
      return await promise;
    } finally {
      if (this.scanInFlight?.promise === promise) this.scanInFlight = undefined;
    }
  }

  private async performScan(generation: number): Promise<SessionMeta[]> {
    const scan = await this.store.scanAllSessions();
    if (!scan.complete) return this.serveIncompleteScan(scan.sessions);
    const sessions = scan.sessions;
    // Adversarial review (B25): the generation check above only stops a NEW
    // caller from coalescing into a scan invalidate() has since moved past —
    // it does not stop that scan's own completion from landing. Without this
    // guard a scan started before an invalidate() (the daemon issues one on
    // every runner status event) would still stamp this.cache, knownSessionIds
    // and lastGoodSessions with its pre-invalidate answer once it finishes,
    // handing every reader for the next TTL exactly the stale data invalidate()
    // existed to flush — and in the reverse landing order, stomping a fresher
    // scan's results, which can resurrect a session that scan had already
    // diffed as removed. The sessions this (superseded) scan found are still
    // a correct answer for whoever is awaiting this promise, so only the
    // shared, cross-caller state is skipped.
    if (generation !== this.scanGeneration) return sessions;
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
    // Stamped now, at completion, not at the call that started the scan: a
    // scan that itself runs longer than the TTL (B25 measured 14.6-16.8s
    // against a 5s TTL) would otherwise be stale the instant it lands, and
    // the very next reader would trigger a second scan to fetch the answer
    // it was just handed.
    this.cache = { at: Date.now(), sessions };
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
    this.scanGeneration++;
  }

  /**
   * The session listing search enumerates over.
   *
   * A full store scan re-reads up to 512 KB of head and tail per transcript,
   * which measured 0.14-0.35 s of a sub-second search and is pure waste when
   * the sidebar has already paid for the same listing seconds earlier. So the
   * TTL-cached listing answers here — but on its own it would let a search
   * miss a session created in the last few seconds, and search is not allowed
   * to lose hits.
   *
   * A readdir of the projects tree plus one stat per transcript closes that:
   * a transcript the cached listing has never seen is read fresh, one it knows
   * carries the mtime the stat just observed rather than the cached one, and
   * one that is no longer on disk is dropped. Measured against the real store
   * (204 project dirs, 801 transcripts) that sweep costs 8-12 ms, against the
   * ~130 ms the rescan it replaces would cost.
   *
   * `title`, `model` and the rest of a known session's metadata can still be
   * up to `LIST_CACHE_TTL_MS` stale, and that is deliberate: nothing here is
   * searched. Record text comes from the transcript, which SearchService
   * stat-validates per file, and `mtimeMs` is the only cached field a search
   * makes a decision on — it orders the scan and answers `scope.since`.
   */
  async listSessionsForSearch(): Promise<SessionMeta[]> {
    const cached = await this.allSessions();
    const byPath = new Map(cached.map((meta) => [meta.transcriptPath, meta]));

    const paths: string[] = [];
    for (const dir of await this.store.listProjectDirs()) {
      paths.push(...(await this.store.listTranscripts(dir)));
    }

    const metas = await Promise.all(
      paths.map(async (path): Promise<SessionMeta | undefined> => {
        const known = byPath.get(path);
        if (known === undefined) return this.store.sessionMeta(path);
        try {
          const fileStat = await stat(path);
          if (fileStat.mtimeMs === known.mtimeMs && fileStat.size === known.sizeBytes) return known;
          return { ...known, mtimeMs: fileStat.mtimeMs, sizeBytes: fileStat.size };
        } catch {
          // The transcript went away between the readdir and the stat. It is
          // not there to search, and its absence is diffed as a removal by the
          // next full scan, not here.
          return undefined;
        }
      }),
    );

    return metas
      .filter((meta): meta is SessionMeta => meta !== undefined)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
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
    for (const session of (await this.listCodexSessions()).sessions) {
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

  /**
   * List sessions. `reportIncomplete`, when given, is called with the providers
   * that could not be enumerated by this very call: an absent session from an
   * incomplete provider proves nothing about whether it still exists, so
   * callers that act on absence (pruning) must consult it. Reporting per call
   * keeps concurrent listings from seeing each other's outcome.
   */
  async listSessions(
    projectPath?: string,
    reportIncomplete?: (providers: ReadonlySet<AgentProvider>) => void,
  ): Promise<Session[]> {
    const sessions = await this.allSessions();
    const filtered =
      projectPath === undefined ? sessions : sessions.filter((s) => s.cwd === projectPath);
    const codex = await this.listCodexSessions(projectPath);
    reportIncomplete?.(new Set<AgentProvider>(codex.complete ? [] : ['codex']));
    return [...filtered.map((meta) => this.toSession(meta)), ...codex.sessions].sort((x, y) =>
      y.lastActivityAt.localeCompare(x.lastActivityAt),
    );
  }

  async findSession(sessionId: string): Promise<Session | undefined> {
    const sessions = await this.allSessions();
    const meta = sessions.find((s) => s.sessionId === sessionId);
    if (meta !== undefined) return this.toSession(meta);
    try {
      return await this.codexCatalog?.findSession(sessionId);
    } catch (error) {
      // Claude remains usable when Codex is not installed or not signed in.
      if (process.env['SESSIONPLANE_DEBUG_RUNNER'] === '1') {
        console.error(`[codex-catalog] ${String(error)}`);
      }
      return undefined;
    }
  }

  async createCodexSession(options: { cwd: string; model?: string }): Promise<Session> {
    if (this.codexCatalog === undefined) {
      throw new Error(isCodexInstalled() ? 'Codex support is not configured' : CODEX_NOT_INSTALLED_MESSAGE);
    }
    return this.codexCatalog.createSession(options);
  }

  /** `complete` is false when Codex is not configured or its catalog failed. */
  private async listCodexSessions(
    projectPath?: string,
  ): Promise<{ sessions: Session[]; complete: boolean }> {
    if (this.codexCatalog === undefined) return { sessions: [], complete: false };
    try {
      return { sessions: await this.codexCatalog.listSessions(projectPath), complete: true };
    } catch (error) {
      // Claude remains usable when Codex is not installed or not signed in.
      if (process.env['SESSIONPLANE_DEBUG_RUNNER'] === '1') {
        console.error(`[codex-catalog] ${String(error)}`);
      }
      return { sessions: [], complete: false };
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
    if (meta.launchCwd !== undefined) session.launchCwd = meta.launchCwd;
    // Cold worktree recovery, for a worktree SessionPlane made and for one made
    // outside it alike. Grouping reads repoRootPath, so this is what keeps a
    // session launched in a worktree under the repo it is a checkout of
    // instead of standing up a project of its own beside it.
    const worktree = locateWorktree(meta.cwd);
    if (worktree !== undefined) {
      session.repoRootPath = worktree.repoRootPath;
      session.worktreePath = worktree.worktreePath;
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
