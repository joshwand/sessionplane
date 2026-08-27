---
id: doc-1
title: M3 Detached Work Design
type: specification
created_date: '2026-08-27 20:00'
updated_date: '2026-08-27 20:03'
tags:
  - m3
  - detached
  - rpc
  - daemon
---
# M3 Detached Work Design

Status: proposed for Alex review. This document is the design gate for TASK-17 and TASK-17.2; it does not authorize implementation until the decisions in the final section are approved.

## 1. Context and goals

M3 adds daemon-owned work that continues after the turn that started it. It implements the third lane in mock 5a/5c: detached work blocks nobody, lives in a persistent dock, and is sampled by an agent instead of streamed into the transcript.

Goals:

- Spawn, observe, list, stop, and recover daemon-owned shell/background jobs across turns and daemon restarts.
- Safely observe selected user-owned processes without silently taking ownership of them.
- Preserve job provenance, lifecycle state, output, and a durable definition of what an agent has or has not read.
- Give a client enough additive RPC surface to render mock 5c, the composer eyebrow, and accurate stale/disconnected states.
- Keep delegated, turn-scoped `Session.tasks` semantically and structurally separate from detached jobs.
- Make version skew, resource ceilings, and lifecycle races explicit instead of relying on UI inference.

Non-goals for M3:

- A general OS process manager, remote execution fabric, terminal multiplexer, scheduler, or workflow DAG.
- Reparenting arbitrary processes into the daemon or guaranteeing capture of output that was not redirected to vsagent at process start.
- Persisting agent runners themselves as detached jobs; session runners remain owned by the session subsystem.
- Mixing detached jobs into `Session.tasks`, the transcript's delegated fold, or sidebar child rows.
- Automatic model interpretation of every output byte. Sampling is deliberate and bounded.
- Full shell emulation or interactive stdin in the dock. “Open terminal” is a separate handoff described below.

## 2. Terminology and lane boundary

| Term | Meaning | Lifetime | Home | Control handle |
| --- | --- | --- | --- | --- |
| Blocking work | A permission, approval, or answer that prevents a turn from proceeding | Until answered | Composer edge | Existing permission/request APIs |
| Delegated task | A subagent or tool run owned by a live session runner | This turn/run; may leave a read-only sidecar record | Transcript fold and sidebar under its session | `sessionId + taskId`; `sessions.stopTask` while `origin=runner` |
| Detached job | A daemon registry record for a persistent shell/watcher/process observation | Until stopped or terminal and retained | Detached dock; summarized in composer eyebrow | `jobId`; `jobs.*` |
| Managed job | A detached process spawned by vsagent with redirected output and a verified process identity | Process lifetime plus retained record | Detached dock | Fully controllable |
| Adopted job | A record observing an already-running user process | Until observation is removed or the process exits | Detached dock | Observe-only by default |
| Sampling | Recording that bounded output through a specific cursor was supplied to an agent/session | Independent of process state | Dock sampling line | Durable sample record |
| Feed | A user-triggered request to insert a bounded job-output excerpt into a target session as a user-visible queued/sendable message | One action | Dock | `jobs.feedToSession` |

`Session.tasks` remains unchanged. A detached job may record the session and turn that created it, but provenance is not containment: ending that turn must not stop or hide the job. Clients must never infer a detached job from task kind, PID, or transcript content.

## 3. Recommended sequencing

1. Approve this domain model and additive RPC contract.
2. TASK-17.2a: protocol types, durable registry/output store, list/get/read/ack, and recovery without process spawning.
3. TASK-17.2b: managed spawn/stop and lifecycle events, including daemon restart reconciliation.
4. TASK-17.2c: observe-only adoption, sampling, and feed-to-session.
5. TASK-17.3: detached dock using only the public projection and events.
6. TASK-17.1: composer eyebrow derived from the same projection as the dock.

This order makes durability and observation testable before process control, and makes both UI surfaces share one daemon truth.

## 4. Job domain model

### 4.1 Public `DetachedJob`

Proposed additive protocol record:

```ts
type DetachedJobKind = 'shell' | 'watcher' | 'adopted-process';
type DetachedJobOwnership = 'managed' | 'observed';
type DetachedJobState =
  | 'starting' | 'running' | 'stopping'
  | 'exited' | 'failed' | 'stopped'
  | 'lost' | 'unknown';

interface DetachedJob {
  jobId: string;
  kind: DetachedJobKind;
  ownership: DetachedJobOwnership;
  label: string;
  command?: { executable: string; args: string[]; display: string };
  cwd?: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
  provenance: {
    createdBy: 'agent' | 'user' | 'daemon-recovery';
    clientId?: string;
    sessionId?: string;
    turnId?: string;
    provider?: string;
  };
  process?: { pid: number; procStart: string; verifiedAt: string };
  state: DetachedJobState;
  exit?: { code?: number; signal?: string; reason?: string };
  control: { canStop: boolean; canOpenTerminal: boolean };
  output: {
    startCursor: string;
    endCursor: string;
    retainedBytes: number;
    truncatedBeforeCursor?: string;
    unreadBytes: number;
    unreadLines?: number;
    lastOutputAt?: string;
  };
  sampling: {
    mode: 'off' | 'manual' | 'periodic';
    intervalMs?: number;
    targetSessionId?: string;
    sampledCursor: string;
    lastSampledAt?: string;
    lastSampleResult?: 'ok' | 'target-unavailable' | 'truncated' | 'error';
  };
  stale?: { since: string; reason: 'daemon-disconnected' | 'process-unverified' | 'store-error' };
}
```

The public command is argv-shaped, not a single shell string. A shell wrapper may be requested explicitly at spawn time, but the daemon must preserve both executable/args and an escaped display string. Environment values are never returned; public metadata may list only explicitly safe environment variable names.

### 4.2 Durable private record

Each job lives under `${VSAGENT_HOME}/jobs/<jobId>/` (normally `~/.vsagent/jobs`), separate from Claude Code's `~/.claude/jobs`, which the current observer reads for external session status.

- `job.json`: versioned immutable identity/provenance plus current lifecycle projection, written atomically by temp-file + rename.
- `events.jsonl`: append-only state/control audit entries with monotonically increasing `revision`.
- `output.log`: merged stdout/stderr byte stream. Each chunk is framed in the event/index data with stream, byte start/end, timestamp, and sequence. The simple log remains terminal-readable.
- `output.index.jsonl`: chunk boundaries and line-count checkpoints for cursor reads.
- `readers.json`: versioned durable watermarks, initially `agent:<sessionId>` and optional `ui:<client-id>`; updates are atomic.

The canonical output cursor is an opaque string encoding a monotonically increasing byte offset plus store generation. Clients compare cursors only for equality and pass them back; they do not parse them.

### 4.3 Provenance

Every creation records who requested it, the origin session/turn when known, and the daemon build/schema version. Adoption additionally records `adoptedAt`, the supplied PID, verified process-start identity, and whether observation was user-confirmed. Provenance survives deletion of the originating session.

## 5. Ownership, process identity, and restart survival

### 5.1 Managed spawn

The daemon spawns a new process group with stdin disconnected, stdout/stderr piped to the durable output writer, an explicit cwd, and a scrubbed/allowlisted environment consistent with daemon spawning. The daemon records PID and OS process-start identity before reporting `running`.

Stopping is two phase:

1. Atomically transition to `stopping`, signal the verified process group with the platform's graceful termination mechanism, and return accepted.
2. After a grace deadline, re-verify PID/process-start identity and escalate only for managed jobs. Record `stopped` when requested termination lands, `exited` for normal exit, or `failed` for launch/runtime failure.

All stop requests are idempotent. Terminal jobs return their existing terminal state. “Stop all” is a client fan-out in M3, not a daemon-wide wildcard mutation; this preserves per-job errors and avoids accidentally including jobs a stale client has never seen.

### 5.2 Restart reconciliation

On daemon startup, load and schema-validate job records before accepting RPC connections. For each nonterminal record:

- If PID + process-start identity still match, mark the job `running` and resume observation.
- If identity does not match or cannot be verified, never signal the PID. Mark `lost` when positively absent/mismatched and `unknown` when verification is temporarily unavailable.
- Existing redirected output remains readable. A managed process can continue writing only if it inherited file descriptors that remain valid after daemon exit; to guarantee restart capture, the recommended implementation spawns through a tiny per-job supervisor process that owns the child and log descriptors. The daemon reconnects to supervisor control/status on restart.

Without a supervisor, “process survives daemon restart” and “output capture/control survives daemon restart” cannot both be guaranteed across platforms. The supervisor is therefore a design requirement for managed jobs, not an implementation detail.

Daemon retirement treats any live managed job/supervisor as busy. `daemon.shutdown` without `force` must refuse; `whenIdle` waits for session runners and managed jobs. Forced daemon shutdown leaves supervisors/jobs running and recoverable rather than killing them.

### 5.3 Safe adoption

`jobs.adopt` is observe-only in M3. It verifies PID and process-start identity, records a snapshot of executable/cwd when the OS exposes them, and never gains `canStop`. The daemon polls identity/liveness and marks exit/lost; it does not claim parenthood, inject stdin, attach a debugger, or capture historical output.

Output for adopted jobs is available only when the user supplies an explicit readable log path (tail-only, sandbox/allowlist checked) or when future platform support provides a safe stream. An adopted process without a log has lifecycle/provenance but `output.endCursor === output.startCursor`.

The earlier idea of a “controllable adoption option” is rejected for M3. Killing a user-owned PID is too easy to misapply after version skew, privilege changes, or PID reuse. A future explicit takeover design requires a separate approval.

## 6. Output buffering and unread semantics

Output is append-only until retention compaction. Reads are cursor-based and bounded by both bytes and lines. UTF-8 decoding occurs at complete code-point boundaries; binary/NUL-heavy output is flagged and rendered as escaped text rather than passed raw into a webview or prompt.

The mock's “unread by agent” means output after the durable `agent:<targetSessionId>` watermark, not output unseen by the human and not output merely fetched by a UI. Only these actions advance that watermark:

- a successful manual/periodic sample delivered to the target agent context;
- a successful `jobs.feedToSession` enqueue/send to the target session, if requested with `ack: true` (default);
- explicit `jobs.ackOutput` naming `reader: { kind: 'agent', sessionId }`.

`jobs.readOutput` never acknowledges implicitly. Failed delivery never advances a watermark. If retention removes unread bytes, the next read/sample returns `truncated: true`, advances from the earliest retained cursor only after successful delivery, and records `lastSampleResult='truncated'`.

Default ceilings proposed for approval:

- 8 MiB retained output per job, rolling by chunk; terminal jobs retain the final 1 MiB plus the first 64 KiB.
- 64 KiB / 1,000 lines maximum per read.
- 32 KiB / 400 lines maximum per agent sample/feed, with head+tail elision and an explicit omitted-byte count.
- terminal job metadata/output retained 7 days or until manually removed; no removal RPC in the first increment.

Unread lines are an indexed estimate when the cursor bisects a line; unread bytes are authoritative.

## 7. Sampling and feed-to-agent

Sampling belongs to a job and names exactly one target session in M3. Modes:

- `off`: no automatic agent delivery; unread still accumulates.
- `manual`: track target and watermark; only an explicit sample/feed advances it.
- `periodic`: daemon checks at the approved interval but delivers only when new output exists and the target session can accept/queue a message.

Periodic sampling is minimum 30 seconds, default 3 minutes, and coalesces missed intervals. It does not wake/resume an unattached session automatically. If the target is busy, use the existing session queue semantics only if the client/daemon has a durable queue contract by implementation time; otherwise report `target-unavailable` and leave unread unchanged. It never starts a new agent turn silently.

`jobs.sample` constructs a clearly delimited context block containing job id/label, command/cwd, state, sample cursor range, timestamps, and bounded output. It is delivered as a normal visible user-originated message prefixed as automated detached-job context, so it appears in the transcript and cannot become invisible model-only state.

`jobs.feedToSession` is the human action behind “Feed to agent.” It allows choosing a target session (defaulting to the provenance session if still known), cursor range (default watermark to current end), and optional instruction text. It queues or sends through the same visible turn path as composer input, returns the actual delivered cursor, and acknowledges only after the daemon accepts the message into a durable/observable send path.

Periodic sampling and feed must not duplicate a cursor range: watermark advancement uses compare-and-set on the previous cursor. Concurrent requests may return `JobCursorConflict`, after which the client refreshes and retries.

## 8. Additive RPC contract

Names use the existing plural resource convention.

### Requests

```ts
'jobs.spawn': {
  params: {
    kind: 'shell' | 'watcher'; label?: string;
    command: { executable: string; args?: string[]; shell?: boolean };
    cwd: string; env?: Record<string, string>;
    provenance?: { sessionId?: string; turnId?: string };
  };
  result: { job: DetachedJob };
};

'jobs.list': {
  params: { states?: DetachedJobState[]; sessionId?: string; includeTerminal?: boolean };
  result: { jobs: DetachedJob[]; snapshotRevision: string };
};

'jobs.get': { params: { jobId: string }; result: { job: DetachedJob } };

'jobs.readOutput': {
  params: { jobId: string; after?: string; before?: string; maxBytes?: number; maxLines?: number };
  result: {
    jobId: string; chunks: { stream: 'stdout' | 'stderr' | 'combined'; text: string; start: string; end: string; at: string }[];
    start: string; end: string; hasMore: boolean; truncated: boolean;
  };
};

'jobs.ackOutput': {
  params: { jobId: string; reader: { kind: 'agent'; sessionId: string }; through: string; expectedPrevious?: string };
  result: { job: DetachedJob };
};

'jobs.stop': {
  params: { jobId: string; force?: boolean; expectedProcStart?: string };
  result: { accepted: true; job: DetachedJob };
};

'jobs.adopt': {
  params: { pid: number; procStart?: string; label?: string; logPath?: string; provenance?: { sessionId?: string; turnId?: string } };
  result: { job: DetachedJob };
};

'jobs.setSampling': {
  params: { jobId: string; mode: 'off' | 'manual' | 'periodic'; targetSessionId?: string; intervalMs?: number };
  result: { job: DetachedJob };
};

'jobs.sample': {
  params: { jobId: string; targetSessionId?: string; instruction?: string; through?: string };
  result: { accepted: true; deliveredThrough: string; queued: boolean; job: DetachedJob };
};

'jobs.feedToSession': {
  params: { jobId: string; sessionId: string; after?: string; through?: string; instruction?: string; ack?: boolean };
  result: { accepted: true; deliveredThrough: string; queued: boolean; job: DetachedJob };
};
```

There is intentionally no `jobs.delete`, `jobs.stopAll`, interactive `jobs.write`, or controllable-adoption flag in the first RPC version.

### Notifications

```ts
'job.updated': { job: DetachedJob; revision: string };
'job.removed': { jobId: string; revision: string };
'job.output': { jobId: string; start: string; end: string; bytes: number; lines?: number; at: string; revision: string };
```

`job.output` is a lightweight invalidation/range event, not raw output. Clients call `jobs.readOutput`, avoiding unbounded websocket streaming and preserving backpressure. Existing per-connection event `seq` still detects gaps; a gap triggers `jobs.list` and re-read from the last cursor.

### Errors

Add application codes after the existing range:

- `JobNotFound`: unknown/expired job id.
- `JobNotControllable`: observed job or control capability unavailable.
- `JobIdentityMismatch`: supplied/recorded PID start identity no longer matches.
- `JobStateConflict`: operation invalid for current lifecycle state.
- `JobCursorInvalid`: cursor unknown, malformed, from another generation, or beyond end.
- `JobCursorConflict`: compare-and-set watermark moved concurrently.
- `JobOutputUnavailable`: adopted output path unavailable/unsafe or store unreadable.
- `JobLimitExceeded`: job count, command, environment, output/read, or sampling limit exceeded.
- `SamplingTargetUnavailable`: target session missing, unattached, or cannot durably queue.

Invalid shapes remain `InvalidParams`; internal I/O failures remain `InternalError` only when no actionable job-specific code applies.

## 9. Client synchronization, stale, and disconnected behavior

On webview ready or daemon reconnect, the extension requests `jobs.list` before rendering live controls. Events update by revision; older revisions are ignored. A connection event-sequence gap invalidates the projection and triggers a list refresh.

Disconnected UI keeps the last projection but marks the entire dock stale, freezes relative timers at the last verified instant, disables Stop/Feed/Sampling changes, and says “Reconnecting — status may be stale.” It must not convert `running` to `lost` locally. After reconnect, only daemon reconciliation determines state.

Per-job `unknown` means the daemon is connected but cannot verify process identity. `lost` means it positively determined the recorded process is absent/mismatched. Store errors keep metadata visible with output controls disabled.

Older daemons that do not know `jobs.list` return `MethodNotFound`. The client hides job creation/control, shows “Detached work requires a daemon update” when the extension knows the feature should exist, and must not fake an empty list. Older clients ignore additive job events. No existing RPC or `Session` field changes incompatibly.

## 10. Dock UX (TASK-17.3)

The dock is persistent at the bottom of the session view, outside transcript and blocking lanes, following mock 5c and the established `--va-*` theme-token policy.

Collapsed one-line state:

- Chevron, `DETACHED` eyebrow, active/terminal count, attention count, and aggregate unread-by-agent.
- Highest-priority summary: failed/attention, then unread, then running, then quiet/terminal.
- Connection-stale badge when applicable. No destructive aggregate control in collapsed state.

Expanded state:

- Rows use `BG` for watchers and `SH` for shells; adopted jobs show `ADOPTED` or an ownership chip rather than pretending to be managed.
- Primary line: label/command, state/health duration, unread badge, Stop only when `control.canStop`.
- Secondary: bounded live tail, last sample time/result, runs/bytes behind, provenance, cwd/PID details behind disclosure.
- Actions: Feed to agent, sampling selector, Open terminal, Stop. Disabled actions explain why through visible text/tooltip and accessible description.
- Terminal failure retains final output and exit reason. `lost`/`unknown` gets neutral warning language, never “failed” unless the process actually reported failure.
- Keyboard navigation, focus restoration after row removal, `aria-live` only for coarse state changes (not every output chunk), reduced-motion treatment, and theme/high-contrast tokens follow existing session-view conventions.

Unread badge language must say “unread by agent,” not just “unread,” in expanded context. The compact badge may use “240 unread” only when its tooltip/accessibility name supplies the full meaning.

## 11. Composer eyebrow (TASK-17.1)

The eyebrow is a compact projection above the composer, not another task list. It reflects active work in real time from three separate inputs:

- Blocking: existing permission/approval state, amber, first because the turn cannot proceed.
- Delegated: running `Session.tasks` and runner status, blue, explicitly “this turn.”
- Detached: count/attention/unread from `jobs.list` projection, neutral detached accent, explicitly “survives turns.”

When one category is active, show its label plus concise count/status. With multiple categories, show three distinguishable chips in priority order and let the detached chip focus/expand the dock. Detached jobs never make the composer busy and never change Send to Queue. Disconnection shows a stale glyph/text on the detached summary without changing last-known counts; unknown data is “—”, not zero.

## 12. Open terminal behavior

“Open terminal” is host-mediated because only the VS Code extension can create a terminal. Proposed bridge action carries `jobId`; the host calls `jobs.get`, revalidates the returned cwd/control facts, then opens a new VS Code integrated terminal at the job cwd.

M3 does not attach to the managed process's stdin/stdout or recreate its PTY. The new terminal prints a short, shell-escaped status header and a safe suggested command such as tailing the job's `output.log`; it does not automatically rerun the command. For an adopted job with an approved log path, it may tail that path. If the path is unavailable or remote to the daemon, the action explains that terminal access is unavailable rather than opening in a misleading cwd.

The label should become “Open job log in terminal” if user testing shows “Open terminal” implies interactive attachment; approval requested below.

## 13. Security and resource limits

- All RPC remains loopback + bearer-token authenticated. Never log bearer tokens, environment values, or full job output in daemon logs.
- Spawn requires an absolute existing cwd and executable resolution under the daemon user's permissions. Shell execution is opt-in and visibly recorded.
- Scrub `NODE_OPTIONS`, inspector variables, auth/token variables, and VS Code injection variables by default; allow explicit environment entries only from trusted local clients, with key/value size caps. Persist neither secret-looking values nor the full environment.
- Adoption verifies same-user ownership when the OS exposes it; reject cross-user PIDs and unsafe/unreadable log paths.
- Normalize and realpath any log path; refuse device files, directories, sockets, and paths outside configured allowed roots unless an explicit user approval layer exists.
- HTML-escape output, strip/visualize terminal control sequences for webview rendering and agent prompts, cap pathological line length, and label binary output.
- Default max 16 active managed jobs, 32 retained jobs, 8 MiB/job, 128 MiB global output, 10 output events/sec/job after coalescing, and 4 concurrent spawn transitions. Reject beyond ceilings with `JobLimitExceeded`.
- Sampling is rate-limited per job and globally; automatic samples cannot contain secrets redacted by configured patterns, though redaction is best-effort and not a guarantee.
- Stop re-verifies process identity immediately before every signal, including escalation.

## 14. Migration and version skew

The registry starts at schema version 1. Readers reject newer major schemas without mutation, surface jobs as unavailable, and log a recovery instruction. Minor/additive fields are ignored by old readers. Migrations are copy-on-write with backup and are idempotent.

Protocol additions are optional from the client's perspective. Feature detection uses `daemon.status` capabilities in the preferred implementation:

```ts
capabilities?: { detachedJobs?: { rpcVersion: 1; storeVersion: 1 } };
```

This is additive to `DaemonStatus`. A client still tolerates its absence and may probe `jobs.list` once. The extension's existing build-skew retirement must consider live managed jobs: it should request `daemon.shutdown { whenIdle: true }` and continue with the old daemon, or intentionally reconnect after supervisors make handoff safe. It must never force-kill a daemon merely to upgrade while detached control state is being written.

If an old daemon is replaced while supervisors run, the new daemon adopts only its own signed/nonce-authenticated supervisor records, not arbitrary sibling processes.

## 15. Test strategy

Protocol tests:

- Type fixtures for every request/result/event and additive `DaemonStatus.capabilities`.
- Error-code stability and old-client tolerance of extra fields/events.

Registry/output unit tests:

- Atomic metadata/watermark writes; truncated/corrupt last JSONL entry recovery; schema rejection/migration.
- Cursor pagination, UTF-8 chunk boundaries, head/tail sample elision, binary/control-sequence sanitization.
- Watermark compare-and-set, failed-delivery non-ack, retention crossing unread output, per-session reader separation.

Daemon integration tests with fake processes/supervisors:

- Spawn/list/get/normal exit/failure/stop/idempotent stop; process-group grace/escalation.
- Initiating turn completes while job continues.
- Daemon restarts while job runs: identity reconciles, output continues, controls work, events resume.
- PID reuse/mismatch never signals the replacement process.
- Adoption is observe-only, same-user checked, log/no-log behavior, disappearance.
- Sampling target absent/busy/disconnected, no silent turn creation, exactly-once cursor advance under concurrency.
- Event coalescing, sequence gap recovery, limits, forced/when-idle daemon shutdown behavior.

Extension/webview tests:

- Bridge mapping and capability/version-skew states.
- Dock collapsed/expanded priority, unread-by-agent wording, provenance, action capability gating, failure and stale states.
- Composer eyebrow distinctions and proof that detached work never marks the composer busy.
- Open-terminal command uses refreshed daemon facts and shell-escapes paths.
- Keyboard/ARIA behavior in jsdom plus a browser smoke check for accessible names and high-contrast/reduced-motion rendering, following known jsdom limitations.

Live opt-in test:

- Start a tiny watcher through the built daemon, finish the initiating turn, restart the daemon, append/read/sample output, stop it, and verify the persisted terminal record. Use an isolated `VSAGENT_HOME`; never depend on or mutate real `~/.claude/jobs`.

## 16. Rollout increments and gates

1. Read-only registry/capability behind `VSAGENT_DETACHED_JOBS=1`; no process mutation.
2. Managed spawn/stop with supervisor, tests, and CLI/RPC-only inspection; feature flag remains.
3. Adoption + manual sample/feed. Periodic sampling stays off.
4. Dock, initially read/control only; dogfood output/unread semantics.
5. Composer eyebrow.
6. Enable periodic sampling only after Alex confirms visible transcript behavior and queue semantics.
7. Remove the flag after restart, PID identity, retention, and version-skew soak tests pass.

Each increment is additive and independently revertible. Store records remain readable if the UI is rolled back.

## 17. Decisions requiring Alex approval

1. **Sequencing:** substrate → dock → eyebrow, with substrate split into persistence, managed control, then adoption/sampling/feed.
2. **Supervisor requirement:** use a tiny per-job supervisor so process output and control survive daemon restart; accept the added component/process overhead.
3. **Adoption safety:** M3 adoption is observe-only. No controllable takeover of arbitrary user processes.
4. **Unread definition:** per-target-session durable agent watermark; UI reads do not acknowledge.
5. **Sampling visibility:** samples/feed become visible user-originated transcript messages and never silently wake/start a turn.
6. **Periodic sampling gate:** ship manual mode first; minimum 30s/default 3m, enabled only after queue/delivery semantics are proven.
7. **RPC shape:** approve the proposed `jobs.*` requests, lightweight `job.*` invalidation events, capabilities field, and job-specific errors.
8. **Resource defaults:** 16 active/32 retained jobs, 8 MiB per job/128 MiB global, 7-day terminal retention, 32 KiB agent delivery cap.
9. **Stop-all:** keep it as client-confirmed per-job fan-out rather than a wildcard RPC.
10. **Terminal wording/behavior:** open a fresh terminal to inspect/tail logs, never imply interactive attachment; choose “Open terminal” or the clearer “Open job log in terminal.”

## 18. Existing sources and architectural fit

- Mock source of truth: `_memory/knowledgeBase/reference/Agent Hub.dc.html`, especially 5a (lane obligations), 5b (dock placement), and 5c (expanded dock/sampling state).
- Visual constraints: `_memory/knowledgeBase/designs/sidebar-visual-spec.md` and `session-view-visual-spec.md`; detached jobs do not nest beneath sessions and reuse the centralized theme-token/type-scale rules.
- Architecture: `packages/protocol/src/{types,rpc,events}.ts`; `packages/daemon/src/server.ts`; runner task tracking in `packages/daemon/src/runners/tasks.ts`; external process identity checks in `packages/daemon/src/observer.ts`; extension daemon/bridge code; webview `App`/`Composer` and sidebar projection patterns.
- Existing observer terminology warning: `~/.claude/jobs/*/state.json` describes Claude Code background-agent session status. M3's detached job registry is vsagent-owned under `VSAGENT_HOME` and must use distinct code/types to avoid conflating the two.
