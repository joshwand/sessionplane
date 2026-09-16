# M3 Detached Work Design

Status: approved by Alex on 2026-09-07, including recursive subagents; implementation
reconciled 2026-09-16. TASK-17.2's manual-first backend is complete; shared projection,
dock inspection/controls and composer summary are implemented (TASK-17.3.1–17.3.3,
TASK-17.1). TASK-17 remains open. Both runtime services default off unless
`VSAGENT_DETACHED_JOBS=1`; stores must initialize before capabilities are advertised.

Remaining: TASK-17.3.4 terminal log handoff and applicable Extension Host acceptance;
TASK-17.4 periodic scheduling with its separate explicit visible-delivery/UX gate;
TASK-74 observed-job expiry without a log. Current recursive provider Stop is
unsupported. The approved requirements below are not all shipped behavior; see
section 19 for the implemented boundaries and deviations.

## 1. Context and goals

M3 covers subagent tasks, including recursively nested delegation, alongside daemon-owned work that continues after the turn that started it. Delegation describes who assigned work; persistence describes what owns its lifetime. A background subagent may outlive its initiating turn without becoming a detached process job. The process-job portion implements the third lane in mock 5a/5c: detached work blocks nobody, lives in a persistent dock, and is sampled by an agent instead of streamed into the transcript.

Goals:

- Spawn, observe, list, stop, and recover daemon-owned shell/background jobs across turns and daemon restarts.
- Safely observe selected user-owned processes without silently taking ownership of them.
- Preserve job provenance, lifecycle state, output, and a durable definition of what an agent has or has not read.
- Give a client enough additive RPC surface to render mock 5c, the composer eyebrow, and accurate stale/disconnected states.
- Represent subagent tasks at every depth, with explicit parentage, live state, transcript navigation, and capability-based controls.
- Distinguish turn-bound and background delegation from durable detached jobs without losing descendants when a parent finishes.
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
| Delegated task | A subagent or tool run assigned by a session or another subagent | Provider-owned; may outlive the initiating turn; history remains readable | Transcript fold; subagents also nest in the sidebar | Canonical task reference and provider-verified controls |
| Nested subagent | A delegated subagent whose immediate parent is another task | Its own reported lifecycle, independent of parent completion | Recursive task tree and transcript breadcrumbs | Same task contract at every depth |
| Background subagent | A delegated agent explicitly reported as non-blocking background work | May survive turns; restart survival depends on its provider | Task tree plus a linked dock row | Session/task APIs, never process-job APIs |
| Detached job | A daemon registry record for a persistent shell/watcher/process observation | Until stopped or terminal and retained | Detached dock; summarized in composer eyebrow | `jobId`; `jobs.*` |
| Managed job | A detached process spawned by vsagent with redirected output and a verified process identity | Process lifetime plus retained record | Detached dock | Fully controllable |
| Adopted job | A record observing an already-running user process | Until observation is removed or the process exits | Detached dock | Observe-only by default |
| Sampling | Recording that bounded output through a specific cursor was supplied to an agent/session | Independent of process state | Dock sampling line | Durable sample record |
| Feed | A user-triggered request to insert a bounded job-output excerpt into a target session as a user-visible queued/sendable message | One action | Dock | `jobs.feedToSession` |

`Session.tasks` retains its existing fields and direct-task meaning for older clients. An additive task-tree projection supplies recursive identity, parentage, lifetime, and capabilities; clients must not concatenate both projections and double-count tasks. Detached process jobs remain separate records. A job may record the session, turn, and nested task that created it, but provenance is not containment: ending any ancestor must not stop or hide the job. Clients must never infer detachment from task kind, PID, elapsed time, or a parent returning.

### 2.1 Recursive task model

The same record represents a direct child and any deeper descendant. Proposed types supplement existing `TaskSummary`, `TaskState`, and `TaskOrigin`:

```ts
interface TaskRef {
  rootSessionId: string;
  taskKey: string; // daemon-stable identity within the root, not a bare provider taskId
}

interface TaskNode {
  ref: TaskRef;
  parent: { kind: 'session'; sessionId: string } | { kind: 'task'; ref: TaskRef } | null;
  parentage: 'verified' | 'unresolved';
  summary: TaskSummary;
  provider: string;
  ownerSessionId?: string; // actual provider session/thread that owns the control handle
  executionId?: string; // distinguishes successive runs/retries of a provider task
  turnId?: string;
  lifetime: 'turn-bound' | 'background' | 'unknown';
  relationToOwnerTurn: 'blocking' | 'non-blocking' | 'unknown';
  observation: 'live' | 'historical' | 'unknown';
  control: { canStop: boolean; canOpenTranscript: boolean; stopScope: 'task' | 'subtree' | 'unknown' };
  transcript?: { sessionId: string; agentId?: string; threadId?: string };
  revision: string;
}
```

The daemon maps provider identity, owning session/thread, and execution identity to `taskKey`, persists that mapping under `VSAGENT_HOME`, and deduplicates live and historical sightings. Never key children by label, sibling position, or an unqualified `taskId`. A retry creates a new execution record; revisiting a transcript preserves its original key. Provider adapters must supply evidence for parent edges and capabilities. Unknown parentage stays unresolved rather than being guessed from timestamps or directory layout.

There is no product depth limit: traversal is iterative and pages bounded sets of nodes. Reject cycles and cross-root parent edges; preserve the affected node as unresolved with diagnostics. A child seen before its parent remains visible under an unresolved-parent group and moves when the verified edge arrives. Retain ancestor stubs while retained descendants reference them. Tool runs can be represented for transcript/status purposes, but sidebar rows remain sessions and subagents only.

### 2.2 Lifecycle, ownership, and controls

A parent completing, failing, stopping, compacting, being archived, or losing its client does not synthesize terminal states for descendants. Show the parent’s own state separately from a rollup such as “completed · 2 descendants running.” Collapse/archive filters must leave active descendants discoverable. Session replacement or compaction preserves lineage references and must not launch a second driver over live delegated work.

Each node’s state comes from its provider or bounded transcript observation. Missing completion evidence remains `closed`/unknown as appropriate to the existing task contract, never fabricated success. A sidecar may be live and readable without being controllable. Reconnect restores identity and reconciles provider handles before enabling controls; process-job supervisors do not guarantee agent-runner survival. Persisted lineage is recoverable history, not permission to resume a dead agent.

“Stop task” targets exactly the selected execution and routes through its actual owning runner. If the provider inherently cancels descendants, disclose that scope before offering the action; never promise leaf-only cancellation when unsupported. Ancestor stop acceptance does not mark children stopped: reconcile each child independently. An explicit “Stop subtree” may fan out over a reviewed snapshot of controllable descendants, deepest first, with per-node results and a refresh for children discovered during the operation. It cannot claim atomic cancellation and does not include detached jobs created by those tasks. No implicit cascade or wildcard subtree RPC is proposed. If stop scope is unknown, disable Stop until the adapter can describe it. Nested permission/approval requests preserve their owning session and request identity, show the requesting task’s breadcrumb, and use the existing permission response path. They raise root-level attention without claiming that unrelated siblings are blocked.

Open transcript works at every depth and preserves root → ancestor → selected-task breadcrumbs. A Claude sidecar is not automatically a resumable session; a provider-backed child thread is navigable only through its resolved session mapping. Messaging/resuming children needs an independently supported session control contract and is not implied by this design.

### 2.3 Presentation and aggregation

A root → subagent A → subagent B → subagent C chain renders as a recursive tree. If A completes while C runs, A remains completed and the root still reports C as active. If B creates watcher J, J lives in the detached-job dock with provenance linking to B; stopping A does not stop J.

Each task execution contributes once to counts regardless of appearances in transcript, sidebar, or dock. Count a running parent and running child as two tasks, but do not add a parent’s descendant rollup again. Aggregate metrics only when their scope is known: inclusive parent token totals must not be added to child totals; missing metrics remain unknown. Unresolved ancestry or incomplete discovery marks counts as partial. Background status alone neither makes the root composer busy nor proves that an ancestor is waiting for that task.

## 3. Recommended sequencing

1. Approve this domain model and additive RPC contract.
2. TASK-17.2 foundation: recursive task projection, provider identity/parentage reconciliation, and nested transcript/control routing as a separate deliverable; then durable registry/output store, list/get/read/ack, and recovery without process spawning. The lettered increments below describe the rollout; section 19 maps them to the current Backlog tasks.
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
    task?: TaskRef; // exact creating subagent, at any depth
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

Every creation records who requested it, the origin session/turn when known, and the daemon build/schema version. Adoption additionally records `adoptedAt`, the supplied PID, verified process-start identity, and whether observation was user-confirmed. Provenance survives deletion of the originating session. A job created by a nested task records that exact `TaskRef` plus its root session; retained task lineage supplies the ancestor breadcrumb. The daemon validates supplied task/session relationships. This link grants no cancellation ownership and does not turn the job into a child task.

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

### Recursive task projection and routing

```ts
'tasks.list': {
  params: { rootSessionId: string; cursor?: string; limit?: number };
  result: { nodes: TaskNode[]; snapshotRevision: string; nextCursor?: string; discoveryComplete: boolean };
};
'tasks.get': { params: { ref: TaskRef }; result: { node: TaskNode } };

// Added in TASK-17.2.6: read-only target resolution, not a transcript load.
'tasks.resolveTranscript': {
  params: { ref: TaskRef; lineageCursor?: string; lineageLimit?: number };
  result: {
    node: TaskNode;
    target: { provider: 'claude'; sessionId: string; agentId: string }
      | { provider: 'codex'; sessionId: string; threadId: string };
    lineage: { nodes: TaskNode[]; nextCursor?: string };
  };
};
'tasks.stop': {
  params: { ref: TaskRef; expectedExecutionId?: string };
  result: { accepted: true; node: TaskNode };
};
'tasks.updated': { node: TaskNode; revision: string }; // notification
'tasks.removed': { ref: TaskRef; revision: string }; // notification
```

`tasks.list` pages all known depths for one root with a default 200/max 1,000 nodes per page. Opaque cursors bind pages to one snapshot; an expired snapshot returns `TaskSnapshotExpired` and requires a fresh list. `discoveryComplete` describes source coverage, not whether more pages remain. Live events update or invalidate the snapshot with sequence-gap recovery just as jobs do. Clients buffer newer events while assembling pages and apply them by revision after the snapshot; removals have tombstones so late pages cannot resurrect nodes.

`tasks.stop` resolves the canonical reference to the provider’s actual control handle and verifies the execution is still current. Use `TaskNotFound`, `TaskNotControllable`, or `TaskIdentityMismatch` for stale/unavailable handles; acceptance is not completion. Existing `sessions.stopTask` remains compatible for direct tasks. Clients open the resolved transcript through existing session/subagent APIs, with additive bounded paging and nested provider routing where required; no whole-transcript reads or client-built filesystem paths.

`daemon.status.capabilities.taskTree` advertises this projection independently of process jobs. Without it, show existing direct tasks and disclose that nested visibility is unavailable; never present a flat list as a complete tree. Exact provider mappings must be covered by adapter fixtures before enabling their controls.

The following `jobs.*` contract applies to process jobs only. Subagents retain their native transcript/results; they do not use stdout cursors, periodic job sampling, or `jobs.spawn/stop`. Job feed targets remain actual sessions in M3, not arbitrary `TaskRef` values.

### Requests

```ts
'jobs.spawn': {
  params: {
    kind: 'shell' | 'watcher'; label?: string;
    command: { executable: string; args?: string[]; shell?: boolean };
    cwd: string; env?: Record<string, string>;
    provenance?: { sessionId?: string; turnId?: string; task?: TaskRef };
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
  params: { pid: number; procStart?: string; label?: string; logPath?: string; provenance?: { sessionId?: string; turnId?: string; task?: TaskRef } };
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

The dock is persistent at the bottom of the session view, outside transcript and blocking lanes, following mock 5c and the established `--va-*` theme-token policy. It combines distinct typed projections: persistent process jobs and subagent tasks explicitly reported as background. A subagent dock row links to the same task-tree identity rather than creating a duplicate job. Unknown-lifetime tasks stay in the task tree with an unknown-lifetime label.

Collapsed one-line state:

- Chevron, `BACKGROUND WORK` eyebrow, separate subagent/job counts, attention count, and job-output unread-by-agent. Use `DETACHED` when showing only process jobs; background agents must not imply restart durability.
- Highest-priority summary: failed/attention, then unread, then running, then quiet/terminal.
- Connection-stale badge when applicable. No destructive aggregate control in collapsed state.

Expanded state:

- Subagent rows use `AGENT`, task label/model, own state, descendant activity, ancestor breadcrumb, Open transcript, and capability-gated Stop task. Expand to inspect nested subagents without a fixed depth limit. Do not show job sampling, log-terminal actions, or invented unread-output counts on agent rows.
- Rows use `BG` for watchers and `SH` for shells; adopted jobs show `ADOPTED` or an ownership chip rather than pretending to be managed.
- Process-job primary line: label/command, state/health duration, unread badge, Stop only when `control.canStop`.
- Process-job secondary line: bounded live tail, last sample time/result, runs/bytes behind, provenance, cwd/PID details behind disclosure.
- Process-job actions: Feed to agent, sampling selector, Open terminal, Stop. Disabled actions explain why through visible text/tooltip and accessible description.
- Terminal failure retains final output and exit reason. `lost`/`unknown` gets neutral warning language, never “failed” unless the process actually reported failure.
- Keyboard navigation, focus restoration after row removal, `aria-live` only for coarse state changes (not every output chunk), reduced-motion treatment, and theme/high-contrast tokens follow existing session-view conventions.

Unread badge language must say “unread by agent,” not just “unread,” in expanded context. The compact badge may use “240 unread” only when its tooltip/accessibility name supplies the full meaning.

## 11. Composer eyebrow (TASK-17.1)

The eyebrow is a compact projection above the composer, not another task list. It reflects active work in real time from three separate inputs:

- Blocking: existing permission/approval state, amber, first because the turn cannot proceed.
- Delegated: unique active subagents across the recursive task projection, blue, with direct/descendant counts and turn-bound/background/unknown lifetime where known. Use “this turn” only when verified. Background tasks also visible in the dock are counted once here.
- Detached: process-job count/attention/unread from `jobs.list`, neutral detached accent, explicitly “survives turns.” Background agent rows in the dock do not add to this job count.

When one category is active, show its label plus concise count/status. With multiple categories, show three distinguishable chips in priority order and let the detached chip focus/expand the dock. Detached jobs never make the composer busy and never change Send to Queue. Disconnection shows a stale glyph/text on the detached summary without changing last-known counts; unknown data is “—”, not zero.

## 12. Open terminal behavior

Not implemented; the plaintext-path assumption below needs the decision recorded in
section 19 and TASK-17.3.4 before implementation.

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
capabilities?: {
  detachedJobs?: { rpcVersion: 1; storeVersion: 1; periodicSampling?: boolean };
  taskTree?: { rpcVersion: 1; storeVersion: 1 };
};
```

This is additive to `DaemonStatus`. A client still tolerates its absence and may probe `jobs.list` once. The optional `periodicSampling` field must be explicitly true before a client offers periodic mode; missing/false means unsupported. Advertising `detachedJobs` alone does not enable periodic sampling. The field declares support only after the separate TASK-17.4 acceptance gate; protocol declarations do not advertise any runtime capability. The extension's existing build-skew retirement must consider live managed jobs: it should request `daemon.shutdown { whenIdle: true }` and continue with the old daemon, or intentionally reconnect after supervisors make handoff safe. It must never force-kill a daemon merely to upgrade while detached control state is being written.

If an old daemon is replaced while supervisors run, the new daemon adopts only its own signed/nonce-authenticated supervisor records, not arbitrary sibling processes.

## 15. Test strategy

Protocol tests:

- Type fixtures for every request/result/event and additive `DaemonStatus.capabilities`.
- Error-code stability and old-client tolerance of extra fields/events.

Recursive task tests:

- Root → A → B → C discovery, equal provider task IDs under different owners, retry identity, live/history deduplication, child-before-parent events, unresolved parents, cycles, and retained ancestor stubs.
- Parent completion/failure/stop/compaction with live grandchildren; no invented child terminal state or second driver. Verified background work survives the parent turn without being classified as a managed job.
- Deep transcript navigation and bounded reads; unavailable provider controls; nested stop routes to the correct owner and execution; provider cascade disclosure and partial subtree stop results.
- Reconnect/restart reconciliation, snapshot paging plus concurrent updates/removals, source coverage gaps, old-daemon fallback, and no fixed-depth truncation.
- Counts deduplicate cross-surface task rows; nested token totals do not double-count inclusive metrics; active descendants remain discoverable below completed/archived ancestors.
- Nested task creates job with validated provenance; stopping any task ancestor leaves the job running.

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

1. Read-only recursive task projection and provider fixtures, with nested navigation and restart reconciliation. Read-only registry/capability behind `VSAGENT_DETACHED_JOBS=1`; no process mutation.
2. Capability-gated nested task controls as a separate checkpoint, including permission routing and stop-scope tests. Managed spawn/stop with supervisor, tests, and CLI/RPC-only inspection; feature flag remains.
3. Adoption + manual sample/feed. Periodic sampling stays off.
4. Dock, initially read/control only; include background subagents and nested navigation, and dogfood process-job output/unread semantics.
5. Composer eyebrow.
6. Enable periodic sampling only after Alex confirms visible transcript behavior and queue semantics.
7. Remove the flag after restart, PID identity, retention, and version-skew soak tests pass.

Each increment is additive and independently revertible. Store records remain readable if the UI is rolled back.

## 17. Approved decisions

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
11. **Recursive task contract:** approve stable task references, additive `tasks.*` projection/control routing, persisted lineage, and capability fallback for both Claude and Codex adapters.
12. **Nested lifecycle and UX:** own-state versus descendant rollups, background agents linked into the dock, no automatic cancellation cascade, and explicit partial results for subtree stop. These defaults for the requested subagent scope were approved on 2026-09-07.

## 18. Existing sources and architectural fit

- Mock source of truth: `_memory/knowledgeBase/reference/Agent Hub.dc.html`, especially 5a (lane obligations), 5b (dock placement), and 5c (expanded dock/sampling state).
- Visual constraints: `_memory/knowledgeBase/designs/sidebar-visual-spec.md` and `session-view-visual-spec.md`; detached process jobs do not nest beneath sessions; subagents retain recursive session/task containment and dock links. Both reuse the centralized theme-token/type-scale rules.
- Architecture: `packages/protocol/src/{types,rpc,events}.ts`; `packages/daemon/src/server.ts`; runner task tracking in `packages/daemon/src/runners/tasks.ts`; external process identity checks in `packages/daemon/src/observer.ts`; extension daemon/bridge code; webview `App`/`Composer` and sidebar projection patterns.
- Existing observer terminology warning: `~/.claude/jobs/*/state.json` describes Claude Code background-agent session status. M3's detached job registry is vsagent-owned under `VSAGENT_HOME` and must use distinct code/types to avoid conflating the two.

## 19. Backlog ownership and remaining-work map

Reconciled 2026-09-16 against the merged services and TASK-17's child records.

| Owner | Delivered state | Remaining boundary |
| --- | --- | --- |
| TASK-17.2 | Done: recursive task foundation, job registry/output, read RPC/events, supervisors, lifecycle/recovery, adoption, manual delivery and resource/retirement acceptance | Opt-in runtime; recursive task Stop unsupported; no periodic sampling. TASK-74 is a later correctness defect. |
| TASK-17.3.1 | Done: host snapshots/events and shared webview projection/selectors | One state owner for dock and composer. |
| TASK-17.3.2–17.3.3 | Done: dock inspection, bounded tails, per-target Feed/Sample/off-manual/Stop and errors | Empty dock hidden; controls respect availability, stale facts and ownership. |
| TASK-17.3.4 | Not implemented | Terminal transport decision and Extension Host check remain. |
| TASK-17.1 | Done: compact blocking/delegated/detached summary consuming the shared projection | Jobs do not make the composer busy; empty background indicators hidden. |
| TASK-17.4 | Not implemented | Separate explicit periodic-delivery/UX approval, scheduling and acceptance. |

### Integrated runtime ownership

- `task-registry.ts` and `task-service.ts` persist/reconcile root-qualified task
  identity from bounded Claude sidecars or Codex metadata. Transcript routing
  revalidates canonical targets; permission replies retain exact owner/request IDs.
- `job-registry.ts` owns lifecycle/audit/recovery records; `managed-jobs.ts` joins
  these to independent authenticated `job-supervisor.ts` processes. Each supervisor
  owns its child and output writer, and can continue through daemon downtime.
  The daemon proxies output reads/acknowledgements/maintenance to that owner rather
  than opening another writer over its files.
- `adopted-jobs.ts` verifies same-user process identity and optionally tails an
  allowed, identity-checked log. It never signals the observed process. Its output
  writer lives in the daemon, unlike managed supervision.
- `job-output-disk.ts` and `job-output-store.ts` provide bounded recoverable frames,
  byte cursors, truncation evidence and durable per-target readers. Tail viewing is
  not agent acknowledgement. The storage component's own limits do not alone bound
  independent supervisors: `job-output-budget.ts`, `job-resource-service.ts` and
  `job-resource-runtime.ts` durably reserve/enforce aggregate owner capacity,
  reconcile legacy owners, and fail admission closed when ownership is uncertain.
- `job-retirement-service.ts` coordinates terminal drain, owner retirement, receipt
  cleanup, registry retirement and grant release with durable recovery state.
  TASK-74 remains open: no-log observed jobs can transition terminal without an
  output terminal timestamp and cannot supply retirement proof. Do not claim that
  every observed job expires successfully.
- `job-sample-context.ts` builds bounded attributed messages. `job-session-delivery.ts`
  requires an attached idle target and exact visible feed evidence, including a
  delivery marker. `job-delivery-receipts.ts` persists intent/acceptance and coordinates
  acknowledgement; ambiguous sends preserve unread state instead of being treated
  as success. Off/manual settings exist; periodic support is not advertised.
- Extension `chat-panel.ts` synchronizes snapshots/events into webview
  `work-projection.ts`; `BackgroundWorkDock.tsx` and `ComposerWorkSummary.tsx` consume
  the same store. Reconnect and event-sequence gaps retain stale facts and fence
  controls until refresh. Provider tasks and process jobs retain separate identity,
  lifetime and control rules.

### Deviations and unresolved acceptance

Section 12 originally assumed an exposed plaintext log path. The implemented output
store is bounded structured data and the public API does not expose that path. The
choice between a read-only terminal consuming `jobs.readOutput` and waiting for a
file-export facility remains unanswered in TASK-17.3.4. No terminal handoff is
implemented; the original shell-tail proposal is not an account of current behavior.

Backend completion was recorded September 13 after built restart/recovery acceptance
(merges `cc27554`, `766e433`); UI increments merged September 14. The historical
verification records belong to those tasks; this documentation pass does not rerun
or broaden their acceptance. Overall design approval does not approve periodic
sampling or resolve the terminal decision. No provider recursive Stop authority has
been inferred from transcript identity.

### Historical checkpoint records

The following subsections preserve the evidence and isolation boundaries of the
September 7–8 increments. Statements such as “not yet wired” and “next” describe
those checkpoints only; the integrated state above supersedes their rollout status.

### TASK-17.2.6 routing implementation boundary

`tasks.resolveTranscript` serves default-200/max-1,000-node lineage pages bound to the selected task reference. Lineage pages are immutable snapshots; each request separately revalidates the current transcript target against Claude sidecar metadata or Codex `thread/read` with `includeTurns: false`. A removed or mismatched target fails rather than becoming a stale read route. No transcript content, client-built path, child resume, or Stop authority is introduced.

Permission events add optional `task` and `taskProvenance` fields. Only an unambiguous, already-cached Claude sidecar identity receives `taskProvenance: 'verified'`; all other cases explicitly remain `unresolved`. This is arrival-time annotation, not asynchronous enrichment after later discovery. Exact owning `sessionId` and `requestId` still drive replies and replay; provider-supplied canonical-task annotations are not trusted.


### TASK-17.2.7 provider cancellation evidence

Audited 2026-09-08 (Codex session 01a0822b-d77e-7d80-9165-92e6293dc31c). Recursive Stop remains unsupported for both current adapters; this is an explicit capability result, not a promise of later provider support.

| Provider | Owning runner and execution evidence | Cancellation scope and result |
| --- | --- | --- |
| Claude Code 2.1.259; installed Agent SDK 0.3.226 | The legacy attached ClaudeSdkRunner owns its query handle and accepts only task IDs currently running in its TaskTracker. The SDK exposes stopTask(taskId), with a subsequent stopped task notification. Recursive sidecar discovery uses root ownerSessionId, sidecar agentId and executionId=null; these transcript identities do not establish the exact current nested runner execution. | SDK declarations do not guarantee task-only versus descendant cancellation. Recursive canStop=false, stopScope=unknown. Legacy sessions.stopTask compatibility remains unchanged. |
| Codex CLI and vendored protocol 0.153.3 | CodexRunner has no stopTask. Its interrupt names the attached threadId and turnId. Recursive discovery identifies child threads but records executionId=null and does not establish an owning control runner/current turn for the selected task. | No verified nested-task cancellation scope. Recursive canStop=false, stopScope=unknown; never substitute parent turn interruption or process cancellation. |

Evidence lives in daemon runners/claude-sdk.ts and runners/codex.ts, claude-task-discovery.ts and codex-task-discovery.ts, generated/codex/version.ts and generated request bindings, and the installed SDK sdk.d.ts Query.stopTask declaration. The official [Codex App Server documentation](https://learn.chatgpt.com/docs/app-server) describes turn/interrupt with threadId/turnId and eventual interrupted turn status; that contract does not establish descendant cancellation scope.

The tasks.stop boundary resolves the canonical root-qualified ref, returns TaskNotFound for absent/cross-root references, TaskIdentityMismatch for a mismatched expectedExecutionId, and otherwise TaskNotControllable. It invokes no runner or provider cancellation, even if cached capability data claims authority. A jobId is not a TaskRef. Detached-job lifecycle acceptance remains in the later job increments; this checkpoint verifies the task cancellation boundary only.

Verification: TASK-17.2.7 merged as feb59db (test commit 59f544b). Independent review found no blockers; root build passed; integrated suite passed 2,176 tests with four existing skips, up one from the current baseline. Tests cover rejected stale/cross-root Stop, disabled provider controls, absence of broad cancellation, job/task namespace separation, and independent child state after a parent stops. No daemon restart or deployment.


### TASK-17.2.8 protocol implementation boundary

Completed 2026-09-08 (Codex session 01a0822b-d77e-7d80-9165-92e6293dc31c), merged as 064120c with commits ea2e017 and 552ea76. The protocol exports separate DetachedJob types, all ten approved jobs requests, three revisioned job events, errors -32014 through -32022, and optional detachedJobs capability with separate periodicSampling support. Public job/command types omit environment fields; launch env remains request-only. Runtime serialization/redaction and lifecycle validation belong to later handlers, not these TypeScript declarations.

Compiler fixtures cover all operations/events, old daemon compatibility, observed adoption, and negative task/job identity, public env and raw-output event checks. Independent review found no blockers; root build and full suite passed 2,178 tests with four existing skips (+2 from baseline). No runtime capability is advertised by this checkpoint; handlers, storage, supervision and sampling delivery remain unimplemented. No deployment or daemon restart. Next is TASK-17.2.9 durable metadata.


### TASK-17.2.9 metadata and audit recovery boundary

The metadata registry is a daemon-owned, single-writer component, not yet wired into RPC or process supervision. Each job.json is the canonical lifecycle record. A jobs/revision.json reservation fence prevents revision reuse across failed writes; gaps are valid. An events.jsonl prepare entry precedes the atomic metadata rename, and a commit entry follows it. SHA-256 binds audit evidence to the full canonical record, including lifecycle and immutable creation provenance. This ordering does not claim a multi-file atomic transaction.

If metadata commits but its audit acknowledgement fails, the committed metadata remains authoritative and further writes stop. Reload may append the missing acknowledgement only when the audit evidence matches. Torn or conflicting audit history, a missing revision fence in a nonempty registry, or failed recovery leaves safe historical reads available with diagnostics and blocks writes. Corrupt records remain untouched and their job IDs remain reserved; unsupported newer schemas make the registry unavailable without mutation. Record and per-job audit reads/writes are bounded to 1 MiB; an audit mutation must have room for both entries before committing metadata.

Loaded nonterminal state projects as unknown until a later verifier supplies current evidence; persisted controls grant no authority, including for terminal/observed records. Creation validates a supplied canonical TaskRef and its root/session relationship; reload checks the retained internal relationship without requiring the originating session/task to still exist. Public projections omit private creation metadata and unknown fields; launch environment fields are never accepted into persisted job metadata. No provider store access, process signal, output-byte store, reader-watermark implementation, RPC handler, or runtime capability advertisement is introduced here.

Verification: TASK-17.2.9 completed 2026-09-08 (Codex session 01a0822b-d77e-7d80-9165-92e6293dc31c), merged as 8eabffd with implementation/fix/test ancestry retained. Independent review approved; root build passed; full suite passed 2,195 tests with four existing skips (+17). Three new recovery regressions demonstrably fail on prior revision 2263e77 and pass on the completed implementation. No deployment or daemon restart. Next is TASK-17.2.10 output and unread cursor storage.


### TASK-17.2.10 output and reader storage boundary

Completed 2026-09-08 (Codex session 01a08261-4f14-71c0-930b-894d560302e6), merged as e36cbf7. The standalone JobOutputStore coordinates all output writers for one vsagent home. JobOutputDisk persists a unique generation, monotonic logical byte end, and bounded frame index. A hashed staged log/index pair and durable journal recover interrupted appends or compaction across either rename. Logical gaps survive compaction; removing all bytes preserves generation and end. Physical reads and copies use bounded buffers.

Reads enforce 64 KiB/1,000-line ceilings, including escaped-text expansion, and never acknowledge a reader. Complete or incomplete valid UTF-8 interiors cannot become read/ack cursors; malformed bytes remain pageable escaped binary output. Chunks expose binary/control flags, and reads/projections expose exact removed ranges. Agent watermarks persist per target session in atomic readers.json with compare-and-set and monotonic advancement.

Retention rolls by frame under 8 MiB/job and 128 MiB/global ceilings (also bounded to 4,096 index entries). Terminal policy retains any surviving original first 64 KiB plus final 1 MiB, then expires output after seven days. Output expiry preserves cursor/reader state and does not delete the registry metadata. Output-state maintenance is explicit; later lifecycle integration supplies terminal transitions and schedules maintenance.

This is a sole-writer storage component, with no RPC registration, job.json projection updates, process supervision, sampling delivery, or UI. Text is HTML-encoded display data; consumers must honor that encoding. Appends currently stage a copy of the retained log, preserving recovery correctness at the cost of write amplification; no performance claim is made for high-frequency writers.

Verification: independent adversarial review approved; parent ran all 45 focused tests and the integrated root build/full suite (2,240 passed, four existing skips; +45). Independent regression tests proved malformed-reader handling and expired-output pagination failures before their fixes. No deployment or daemon restart. Next is TASK-17.2.11 read-only RPC/events.
