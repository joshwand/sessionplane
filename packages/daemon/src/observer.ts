// Observer: live-status intelligence for sessions we don't host.
// Sources, in priority order (see deriveExternalStatus):
//   ~/.claude/sessions/<pid>.json  — live CLI processes (busy|idle|waiting),
//     validated against PID liveness + procStart to guard PID reuse
//   ~/.claude/jobs/<short>/state.json — background jobs (state, needs), with
//     jobs/<short>/timeline.jsonl alongside it dating the state transitions
//   ~/.claude/daemon-auth-status.json — global auth_required
// Watching those directories gives near-real-time status for terminal- and
// CC-daemon-owned sessions.

import { execFile } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

import type { SessionStatus } from '@sessionplane/protocol';
import { readTailLines, watchPath } from '@sessionplane/transcript';

import type { DaemonEnv } from './env.js';
import { readAuthRequired } from './auth-status.js';

/**
 * How much of a job's timeline.jsonl is read looking for the transition into
 * its current state. Measured on this machine: the largest timeline is 245 KB
 * for a job with 192 entries, so this window covers a job's whole history in
 * every observed case and still bounds the read for one that outgrows it.
 */
const TIMELINE_TAIL_BYTES = 256 * 1024;

/**
 * The `kind` CC records for a session someone is driving by hand. Every other
 * kind — 'bg' is the one observed — is a process the user is not sitting in
 * front of, and it is precisely that distinction the CLI's own resume guard
 * turns on: it refuses `--resume` when another live session record claims the
 * same session under a non-interactive kind. Nothing about the job's state
 * file enters that decision, so nothing about it enters this one either.
 */
const INTERACTIVE_SESSION_KIND = 'interactive';

/**
 * True while a Claude Code background agent is driving this session, which is
 * the condition under which the CLI refuses to resume it (B12).
 *
 * The evidence is the live session record: pid-validated against procStart, so
 * a crashed agent stops counting the moment its process is gone. A job's
 * state.json is deliberately not consulted — only the live process heartbeats
 * it, so a job that died leaves the file frozen at 'working' forever, and
 * refusing on that would wedge a session the CLI would happily resume.
 */
export function isBackgroundDriver(external: ExternalSessionState): boolean {
  return (
    external.source === 'process' &&
    external.processKind !== undefined &&
    external.processKind !== INTERACTIVE_SESSION_KIND
  );
}

export interface ExternalSessionState {
  sessionId: string;
  status: SessionStatus;
  /** What the session is blocked on, when known. */
  needs?: string;
  source: 'process' | 'job';
  pid?: number;
  /**
   * How CC labels the process holding this session: 'interactive' for one a
   * user is sitting in front of, 'bg' for a background agent. Only set for a
   * 'process' entry.
   */
  processKind?: string;
  /**
   * The jobs/<short> directory name behind this session, when a job wrote one.
   * This is the handle `claude agents` lists, so it is what a message about
   * the background agent can name. Survives the process entry overwriting the
   * job entry, because the message needs it exactly when both exist.
   */
  jobId?: string;
  /**
   * The job's own state word, unmapped: working | blocked | done | failed |
   * stopped. Distinct from `status`, which collapses several of them.
   */
  jobState?: string;
  /** Epoch ms this session entered its current status. */
  sinceMs?: number;
}

/** Timestamp of the state file backing a session, or undefined if unreadable. */
async function fileMtimeMs(path: string): Promise<number | undefined> {
  try {
    return (await stat(path)).mtimeMs;
  } catch {
    return undefined;
  }
}

interface LiveSessionFile {
  pid?: number;
  sessionId?: string;
  status?: string; // busy | idle | waiting
  waitingFor?: string;
  procStart?: string;
  kind?: string;
  /**
   * Epoch ms of the last status transition, as CC records it. Distinct from
   * updatedAt, which moves on every rewrite: an idle process on this machine
   * carries updatedAt 1786423790808 against statusUpdatedAt 1786423790206.
   * This is the field to date a wait from.
   */
  statusUpdatedAt?: number;
  /** Epoch ms of the last write of any kind. */
  updatedAt?: number;
}

interface JobStateFile {
  sessionId?: string;
  /** Set after a job resumes; supersedes sessionId as the session the job is driving. */
  resumeSessionId?: string;
  state?: string; // working | blocked | done | failed | stopped
  needs?: string | null;
}

/** One appended line of jobs/<short>/timeline.jsonl. */
interface TimelineEntry {
  at?: string;
  state?: string;
}

export class Observer {
  private states = new Map<string, ExternalSessionState>();
  /**
   * Write timestamps for sessions whose transition nothing recorded, gathered
   * during a refresh and consumed by carryStatusSince. Weaker than a carried
   * stamp, since a write can be a heartbeat, but better than `now` for a
   * session seen for the first time.
   */
  private weakSince = new Map<string, number>();
  /** Last transition read out of each job timeline, keyed by its path. */
  private readonly timelineCache = new Map<
    string,
    { mtimeMs: number; sizeBytes: number; state: string; sinceMs: number | undefined }
  >();
  private authRequiredFlag = false;
  private disposers: (() => void)[] = [];
  private refreshing = false;
  private refreshQueued = false;

  constructor(
    private readonly env: DaemonEnv,
    private readonly onChange: (states: Map<string, ExternalSessionState>) => void,
    /**
     * Called when the global auth_required flag flips, in either direction.
     * Separate from onChange because the flag is a property of the daemon
     * rather than of any session, and it moves without any session's status
     * moving with it.
     */
    private readonly onAuthRequiredChange?: (authRequired: boolean) => void,
  ) {}

  get authRequired(): boolean {
    return this.authRequiredFlag;
  }

  lookup(sessionId: string): ExternalSessionState | undefined {
    return this.states.get(sessionId);
  }

  snapshot(): Map<string, ExternalSessionState> {
    return new Map(this.states);
  }

  async start(): Promise<void> {
    const refresh = (): void => void this.refresh();
    for (const path of [
      join(this.env.claudeDir, 'sessions'),
      join(this.env.claudeDir, 'jobs'),
      join(this.env.claudeDir, 'daemon-auth-status.json'),
    ]) {
      this.disposers.push(watchPath(path, refresh, { pollMs: 5000 }));
    }
    await this.refresh();
  }

  async refresh(): Promise<void> {
    if (this.refreshing) {
      this.refreshQueued = true;
      return;
    }
    this.refreshing = true;
    try {
      do {
        this.refreshQueued = false;
        const next = new Map<string, ExternalSessionState>();
        this.weakSince.clear();
        await this.collectJobs(next); // lower priority first; process entries overwrite
        await this.collectLiveProcesses(next);
        await this.readAuthFlag();
        this.carryStatusSince(next);
        const changed = !statesEqual(this.states, next);
        this.states = next;
        if (changed) this.onChange(this.snapshot());
      } while (this.refreshQueued);
    } finally {
      this.refreshing = false;
    }
  }

  private async collectLiveProcesses(out: Map<string, ExternalSessionState>): Promise<void> {
    const dir = join(this.env.claudeDir, 'sessions');
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const path = join(dir, entry.name);
      let info: LiveSessionFile;
      try {
        info = JSON.parse(await readFile(path, 'utf8')) as LiveSessionFile;
      } catch {
        continue;
      }
      if (typeof info.sessionId !== 'string' || typeof info.pid !== 'number') continue;
      if (!(await pidMatches(info.pid, info.procStart))) continue; // stale file / PID reuse

      const status: SessionStatus =
        info.status === 'busy'
          ? 'running'
          : info.status === 'waiting'
            ? 'needs-input'
            : info.status === 'idle'
              ? 'idle'
              : 'unknown';
      const state: ExternalSessionState = {
        sessionId: info.sessionId,
        status,
        source: 'process',
        pid: info.pid,
      };
      if (typeof info.kind === 'string') state.processKind = info.kind;
      if (typeof info.waitingFor === 'string') state.needs = info.waitingFor;
      // A background agent writes both files, and this entry replaces the job
      // entry collected a moment ago. The process record is the fresher
      // account of what the session is doing, but the job facts are the ones
      // that name the agent for a user, so they come across rather than being
      // dropped on the floor.
      const job = out.get(info.sessionId);
      if (job?.source === 'job') {
        if (job.jobId !== undefined) state.jobId = job.jobId;
        if (job.jobState !== undefined) state.jobState = job.jobState;
        if (state.needs === undefined && job.needs !== undefined) state.needs = job.needs;
      }
      // statusUpdatedAt dates the transition and is the only field here that
      // does: updatedAt and the file's mtime both move on every rewrite, and
      // CC rewrites these files while nothing about the status has changed.
      // The write stamps are kept as a weak fallback — approximate, but
      // evidence that survives a daemon restart, unlike a timestamp we take
      // the first time we happen to look.
      if (typeof info.statusUpdatedAt === 'number') {
        state.sinceMs = info.statusUpdatedAt;
      } else {
        const writtenAt =
          typeof info.updatedAt === 'number' ? info.updatedAt : await fileMtimeMs(path);
        if (writtenAt !== undefined) this.weakSince.set(info.sessionId, writtenAt);
      }
      out.set(info.sessionId, state);
    }
  }

  private async collectJobs(out: Map<string, ExternalSessionState>): Promise<void> {
    const dir = join(this.env.claudeDir, 'jobs');
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const path = join(dir, entry.name, 'state.json');
      let job: JobStateFile;
      try {
        job = JSON.parse(await readFile(path, 'utf8')) as JobStateFile;
      } catch {
        continue;
      }
      if (typeof job.sessionId !== 'string') continue;
      const status = jobStatus(job.state);
      if (status === undefined) continue;
      // A resumed job drives resumeSessionId, not the launch-time sessionId;
      // attribute status to the session that is actually live.
      const sessionId =
        typeof job.resumeSessionId === 'string' ? job.resumeSessionId : job.sessionId;
      const state: ExternalSessionState = { sessionId, status, source: 'job', jobId: entry.name };
      if (typeof job.state === 'string') state.jobState = job.state;
      if (typeof job.needs === 'string' && job.needs.length > 0) state.needs = job.needs;
      // Not the state file's mtime: it is rewritten every few seconds with the
      // state unchanged, so it dates the last heartbeat rather than the last
      // transition. The sibling timeline is where the transitions are; the
      // mtime stays on as the weak fallback for a job that has no timeline.
      const observedAt = await this.jobStateSince(join(dir, entry.name), job.state);
      if (observedAt !== undefined) {
        state.sinceMs = observedAt;
      } else {
        const writtenAt = await fileMtimeMs(path);
        if (writtenAt !== undefined) this.weakSince.set(sessionId, writtenAt);
      }
      out.set(sessionId, state);
    }
  }

  /**
   * When a job entered the state it currently reports, from the timeline CC
   * appends beside its state file. Entries are `{at, state, detail, text}`,
   * one per update, and the same state repeats across heartbeats — so the
   * transition is the earliest entry of the current unbroken run of that
   * state at the end of the file.
   *
   * Returns undefined when the window holds no transition (the run began
   * before it, so the caller's carried stamp is the better answer) or when the
   * timeline's last state disagrees with the state file, which means the file
   * was written before the timeline entry that explains it.
   *
   * Cached against the timeline's own mtime and size, so a refresh that finds
   * nothing appended costs one stat.
   */
  private async jobStateSince(jobDir: string, state: string | undefined): Promise<number | undefined> {
    if (state === undefined) return undefined;
    const path = join(jobDir, 'timeline.jsonl');
    let info;
    try {
      info = await stat(path);
    } catch {
      return undefined;
    }
    const cached = this.timelineCache.get(path);
    if (
      cached !== undefined &&
      cached.mtimeMs === info.mtimeMs &&
      cached.sizeBytes === info.size &&
      cached.state === state
    ) {
      return cached.sinceMs;
    }
    let lines: string[];
    try {
      lines = await readTailLines(path, TIMELINE_TAIL_BYTES);
    } catch {
      return undefined;
    }
    // Whether the window reached the start of the file. If it did not, a run
    // that appears to begin at the first entry may have begun before it, and
    // dating the status from there would under-report a long wait.
    const wholeFile = info.size <= TIMELINE_TAIL_BYTES;
    let previousState: string | undefined;
    let runStartMs: number | undefined;
    let runStartSeen = false;
    let firstEntry = true;
    for (const line of lines) {
      let parsed: TimelineEntry;
      try {
        parsed = JSON.parse(line) as TimelineEntry;
      } catch {
        continue;
      }
      if (typeof parsed.state !== 'string') continue;
      if (parsed.state !== previousState) {
        const at = typeof parsed.at === 'string' ? Date.parse(parsed.at) : Number.NaN;
        runStartMs = Number.isNaN(at) ? undefined : at;
        runStartSeen = wholeFile || !firstEntry;
        previousState = parsed.state;
      }
      firstEntry = false;
    }
    const sinceMs = previousState === state && runStartSeen ? runStartMs : undefined;
    this.timelineCache.set(path, {
      mtimeMs: info.mtimeMs,
      sizeBytes: info.size,
      state,
      sinceMs,
    });
    return sinceMs;
  }

  /**
   * Settle when each status began. The collectors' evidence wins wherever they
   * have any, because what they now report is the transition itself — the
   * process file's statusUpdatedAt, or the entry in a job's timeline where the
   * current run of its state begins — rather than when the file was last
   * written.
   *
   * That distinction is the whole point, and it was measured rather than
   * assumed: CC rewrites jobs/<short>/state.json every few seconds while
   * nothing about the status changes (five rewrites in 63 seconds, state
   * "working" throughout), so its mtime is a heartbeat, and dating a wait from
   * it would restart the clock on every refresh. A carried-over stamp instead
   * has the opposite failure: the watcher falls back to a 5s poll, so a
   * session can go waiting → busy → waiting between two refreshes and read as
   * unchanged, and the carried stamp would have the row say "waiting 45m" for
   * a wait ten seconds old. Both round trips are real in this data. Only a
   * transition timestamp settles it, which is why the collectors go and find
   * one instead of consulting the mtime.
   *
   * Where nothing recorded the transition, a carried stamp comes next, then
   * the file's write time, then `now` as the last resort: stamping now
   * unconditionally reset every waiting clock to zero whenever the daemon
   * restarted, which is when a long wait matters most. A stamp from the future
   * — clock skew, or a sync service touching the file — is not evidence of
   * anything and reads as this moment, since a duration measured from it would
   * be negative and every consumer would have to guard the same case.
   */
  private carryStatusSince(next: Map<string, ExternalSessionState>): void {
    const now = Date.now();
    for (const [sessionId, state] of next) {
      if (state.sinceMs === undefined) {
        const previous = this.states.get(sessionId);
        const carried =
          previous !== undefined && previous.status === state.status ? previous.sinceMs : undefined;
        state.sinceMs = carried ?? this.weakSince.get(sessionId) ?? now;
      }
      if (state.sinceMs > now) state.sinceMs = now;
    }
  }

  private async readAuthFlag(): Promise<void> {
    const authRequired = await readAuthRequired(this.env.claudeDir);
    if (authRequired === this.authRequiredFlag) return;
    this.authRequiredFlag = authRequired;
    this.onAuthRequiredChange?.(authRequired);
  }

  dispose(): void {
    for (const dispose of this.disposers) dispose();
    this.disposers = [];
  }
}

function jobStatus(state: string | undefined): SessionStatus | undefined {
  switch (state) {
    case 'working':
      return 'running';
    case 'blocked':
      return 'needs-input';
    case 'idle':
      return 'idle';
    case 'done':
    case 'stopped':
      return 'done';
    case 'failed':
      return 'error';
    default:
      return undefined;
  }
}

async function pidMatches(pid: number, procStart: string | undefined): Promise<boolean> {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  if (procStart === undefined) return true;
  // The writer records procStart as `ps lstart` text rendered in UTC, so run
  // our probe with TZ=UTC to make both sides render the same wall-clock text.
  const actual = await new Promise<string>((resolve) => {
    execFile(
      'ps',
      ['-p', String(pid), '-o', 'lstart='],
      { env: { ...process.env, TZ: 'UTC' } },
      (error, stdout) => resolve(error ? '' : stdout.trim()),
    );
  });
  if (actual.length === 0) return false;
  return actual === procStart.trim();
}

function statesEqual(
  a: Map<string, ExternalSessionState>,
  b: Map<string, ExternalSessionState>,
): boolean {
  if (a.size !== b.size) return false;
  for (const [key, valueA] of a) {
    const valueB = b.get(key);
    if (
      valueB === undefined ||
      valueA.status !== valueB.status ||
      valueA.needs !== valueB.needs ||
      valueA.pid !== valueB.pid ||
      // Facts a client renders that the status alone does not carry: which
      // background agent owns the session, and what its own state file calls
      // its state ('done' and 'stopped' both read as status done). A session
      // handed from one job to the next in the same state changes neither
      // status nor pid, and a message naming the old job would otherwise
      // stand.
      valueA.processKind !== valueB.processKind ||
      valueA.jobId !== valueB.jobId ||
      valueA.jobState !== valueB.jobState
    ) {
      return false;
    }
  }
  return true;
}
