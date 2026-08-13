// Observer: live-status intelligence for sessions we don't host.
// Sources, in priority order (see deriveExternalStatus):
//   ~/.claude/sessions/<pid>.json  — live CLI processes (busy|idle|waiting),
//     validated against PID liveness + procStart to guard PID reuse
//   ~/.claude/jobs/<short>/state.json — background jobs (state, needs)
//   ~/.claude/daemon-auth-status.json — global auth_required
// Watching those directories gives near-real-time status for terminal- and
// CC-daemon-owned sessions.

import { execFile } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

import type { SessionStatus } from '@vsagent/protocol';
import { watchPath } from '@vsagent/transcript';

import type { DaemonEnv } from './env.js';
import { readAuthRequired } from './auth-status.js';

export interface ExternalSessionState {
  sessionId: string;
  status: SessionStatus;
  /** What the session is blocked on, when known. */
  needs?: string;
  source: 'process' | 'job';
  pid?: number;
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
}

interface JobStateFile {
  sessionId?: string;
  /** Set after a job resumes; supersedes sessionId as the session the job is driving. */
  resumeSessionId?: string;
  state?: string; // working | blocked | done | failed | stopped
  needs?: string | null;
}

export class Observer {
  private states = new Map<string, ExternalSessionState>();
  private authRequiredFlag = false;
  private disposers: (() => void)[] = [];
  private refreshing = false;
  private refreshQueued = false;

  constructor(
    private readonly env: DaemonEnv,
    private readonly onChange: (states: Map<string, ExternalSessionState>) => void,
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
      if (typeof info.waitingFor === 'string') state.needs = info.waitingFor;
      // CC rewrites this file on each status change, so its mtime is when the
      // status began — evidence that survives a daemon restart, unlike a
      // timestamp we stamp the first time we happen to look.
      const observedAt = await fileMtimeMs(path);
      if (observedAt !== undefined) state.sinceMs = observedAt;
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
      const state: ExternalSessionState = { sessionId, status, source: 'job' };
      if (typeof job.needs === 'string' && job.needs.length > 0) state.needs = job.needs;
      const observedAt = await fileMtimeMs(path);
      if (observedAt !== undefined) state.sinceMs = observedAt;
      out.set(sessionId, state);
    }
  }

  /**
   * Settle when each status began. The collectors' evidence wins wherever they
   * have any: CC rewrites the state file on each status change, so its mtime
   * dates the current status directly, and it survives a daemon restart —
   * unlike a stamp taken the first time we happened to look.
   *
   * Deferring to a carried-over stamp instead would go wrong precisely where
   * the mtime is worth having. The watcher falls back to a 5s poll, so a
   * session can go waiting → busy → waiting between two refreshes; the status
   * we see is unchanged, but the wait it names started seconds ago, and the
   * carried stamp would have the row read "waiting 45m".
   *
   * A carried stamp is the fallback for a state file we could not stat, and
   * `now` the last resort: stamping now unconditionally reset every waiting
   * clock to zero whenever the daemon restarted, which is when a long wait
   * matters most. A stamp from the future — clock skew, or a sync service
   * touching the file — is not evidence of anything and reads as this moment,
   * since a duration measured from it would be negative and every consumer
   * would have to guard the same case.
   */
  private carryStatusSince(next: Map<string, ExternalSessionState>): void {
    const now = Date.now();
    for (const [sessionId, state] of next) {
      const previous = this.states.get(sessionId);
      if (state.sinceMs === undefined) {
        state.sinceMs =
          previous !== undefined && previous.status === state.status && previous.sinceMs !== undefined
            ? previous.sinceMs
            : now;
      } else if (state.sinceMs > now) {
        state.sinceMs = now;
      }
    }
  }

  private async readAuthFlag(): Promise<void> {
    this.authRequiredFlag = await readAuthRequired(this.env.claudeDir);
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
      valueA.pid !== valueB.pid
    ) {
      return false;
    }
  }
  return true;
}
