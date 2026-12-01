# Agent lifecycle

Status: draft under review. All questions in section 6 are decided (see the Decision
line in each); section 7 unknowns remain to verify before implementation. Recommendations in section 6 are proposals for review, not approved
design.

## 1. Purpose and scope

SessionPlane drives several kinds of long-running work whose lifetimes nest and overlap:
sessions, the turns within them, the runner process that executes turns, in-process
subagents and background tasks started by a turn, recursive tasks below those,
detached jobs, and the panel subscriptions that display all of it. Each has its own
owner and its own way of ending, and today the rules for which user or system action
may end which entity are implicit in code paths rather than stated anywhere.

This document collects one lifecycle model across those entities for Claude and
Codex, records the current action-by-entity behavior with code citations, explains
two incidents (TASK-94 and TASK-93) in terms of that model, and lists the design
questions that need an answer before TASK-93, TASK-94, TASK-46 and TASK-9 can be
finished coherently.

Out of scope: detached job internals (see
[M3 detached work](m3-detached-work.md) sections 5 and 19), daemon ownership and
single-instance startup (see [daemon lifecycle](daemon-lifecycle.md)), and
transcript refresh mechanics (see [state refresh](state-refresh.md)).

Citation conventions: paths are under `packages/`; `server.ts` means
`daemon/src/server.ts`, `claude-sdk.ts` and `codex.ts` mean files under
`daemon/src/runners/`. SDK citations refer to `@anthropic-ai/claude-agent-sdk`
0.3.283 `sdk.d.ts`. Cells or statements marked (inferred) were not traced to code
or docs.

## 2. Entities and current states

| Entity | Owner | Where state lives | How status is observed |
| --- | --- | --- | --- |
| Session | Daemon (attached) or external CLI (observed) | Transcript on disk (Claude JSONL; Codex thread via app-server); daemon maps `runners`, `created` | `SessionStatus` running, needs-input, idle, done, error, unknown (`protocol/src/types.ts:14-20`), derived in `decorate()` (`server.ts:1632-1653`) via `mapRunnerStatus` (`server.ts:5133`) or the Observer |
| Turn | Runner | Claude: SDK stream inside one long-lived `query()`; Codex: app-server `turn/*` on the runner's thread | Claude: `message_start` sets running, `result` sets idle or error (`claude-sdk.ts:337-338, 355-378`). Codex: `turn/started` running, `turn/completed` idle (`codex.ts:529-534, ~568`) |
| Runner | Daemon, one per attached session | `runners` map plus `runnerEpoch` (`server.ts:484-485, 4010-4012`) | `RunnerStatus` starting, running, needs-input, idle, error, exited. Late callbacks from a superseded runner are dropped by `isLive()`. Exit or a fatal error detaches it from `runners`; a recoverable error (failed turn on a live process) keeps it attached |
| Runner process | Claude: CLI child spawned inside SDK `query()` (`claude-sdk.ts:304`). Codex: shared `codex app-server` child per pool key (`codex-pool.ts:17-72`) | OS process | Not observed directly; exit surfaces as runner error or exited |
| In-process subagent or background task (Claude) | CLI process of the runner | CLI memory; sidecar transcripts on disk | SDK `task_started` / `task_notification` system messages into `TaskTracker` (`claude-sdk.ts:380-393`); cold path via sidecars and `coldTasks` (`server.ts:1666-1675`) |
| Child thread (Codex subagent) | Codex app-server | Codex thread with `parentThreadId` (`generated/codex/v2/Thread.ts:31-35`) | Read-only discovery (`codex-task-discovery.ts:33+`); rendered through `subAgentActivity` (`codex-feed.ts:350`) |
| Recursive task (any depth) | Provider of the owning runner | Provider plus bounded transcript observation | Recursive task projection, see [M3 detached work](m3-detached-work.md) section 2.1-2.2 |
| Detached job | Job supervisor (detached process) | `jobs/*/state.json`, `supervisor.json` | Job registry; survives daemon restart (`job-resource-runtime.ts:78-90`) |
| Panel subscription | Extension chat panel | Daemon subscription set and `SessionFeed` / `CodexFeed` | `sessions.subscribe`; dropped on `onDidDispose` (`extension/src/chat-panel.ts:616, 628`), feeds reaped (`server.ts:2254-2259`) |

Status derivation details that matter below:

- The Claude runner's `status` getter elevates idle to running while the task
  tracker has running tasks. It never elevates out of error or exited. Internal
  `onStatus` events carry the raw turn value for foreground control logic;
  session status publication re-reads the attached runner's current getter after
  asynchronous session lookup. Pushes and snapshots therefore use the same
  aggregate activity rather than publishing a stale turn-only idle value.
- Parent-turn completion provisionally settles only tasks explicitly registered
  as foreground (`is_backgrounded: false`). Background and unclassified tasks
  remain running until a terminal task event or runner teardown. A later
  background registration can correct a provisional foreground settlement, but
  cannot revive a task after an authoritative terminal notification or update.
  Registration updates received before their task start are bounded separately
  from facts belonging to tracked tasks.
- `setStatus` forces needs-input while any permission is pending, and emits nothing
  when the new value equals the current raw value (`claude-sdk.ts:248-254`).
- With no runner attached, sidecar-promotable statuses (idle, done, unknown) are
  promoted to running when cold tasks are running (`server.ts:1666-1675`).
- There is no status for a user-stopped session, and nothing distinguishes a turn the
  user started from one the runner started on its own (for example on a background
  task notification).

## 3. Current action x entity matrix

| Action | Session status | Runner and turn | Subagents and background tasks | Detached jobs | Panel subscription |
| --- | --- | --- | --- | --- | --- |
| `sessions.interrupt` | Recomputed via `mapRunnerStatus` (`server.ts:2408-2413`) | Claude: `queryHandle.interrupt()` then `setStatus('idle')` (`claude-sdk.ts:621-624`). Codex: `turn/interrupt {threadId, turnId}`, stays busy until `turn/completed` (`codex.ts:324-346`) | Claude: background tasks spared, because the runner declares `perTaskStopAffordance` (section 4.1); before TASK-94 they were all killed. Codex: cascade to child threads undocumented (inferred none guaranteed) | None | None |
| `sessions.interruptAndSend` | Replacement staged in `interruptSends`; released when interrupt confirmed and the same runner emits idle (`server.ts:2415-2486`, `4108-4113`, `4273-4296`); 20 s bound (`server.ts:380`); plain send when `runner.status === 'idle'` (`server.ts:2441-2444`) | As interrupt | As interrupt | Runner exit mid-handshake rejects (`server.ts:4082-4088`) | None; job completion delivery re-polled (`server.ts:2460, 4294`) |
| `sessions.send` while busy | Daemon queues only during a quota or profile switch (`server.ts:2317-2352`); otherwise `runner.send()` | Claude: pushed onto the input `AsyncQueue` drained by the SDK (`claude-sdk.ts:424-438`). Codex: similar (inferred) | None | None | None |
| Stop or close session | No `sessions.stop` or `sessions.close` RPC. Only worktree removal stops runners (`stopRunnersUnder`, `server.ts:3893-3929`) | Claude `stop()`: deny pending permissions, reset tracker, close input, interrupt, exited (`claude-sdk.ts:626-639`). Codex `stop()`: abort naming, deny approvals, close the pool lease, exited (`codex.ts:426-436`) | Claude: tracker cleared and background tasks killed by the interrupt. Codex: lease close drops ownership only (`codex-pool.ts:114-117`); no `turn/interrupt` is sent, so a running turn and its child threads may continue unowned in the shared app-server (inferred) | Untouched | None |
| `sessions.stopTask` | No status effect; refused during quota failure (`server.ts:2488-2523`) | Claude: `queryHandle.stopTask(id)` if the tracker has it running (`claude-sdk.ts:614-619`) | Stops exactly the named task; SDK emits `task_notification` stopped (`sdk.d.ts:3206-3210`). Task ids do not survive a runner swap. Codex: no equivalent; `canStop=false` (TASK-17.2.7) | n/a | None |
| Permission deny or timeout | Turn continues | Deny via `respondPermission` (`claude-sdk.ts:488-503`); timeout auto-denies (`claude-sdk.ts:462-467`) | None | None | `permission.resolved` |
| Quota fallback, manual profile switch | `runnerEpoch` bumped first; new runner under next profile replays the buffered turn (`server.ts:4320-4370, 4584+, 4705-4746`) | Old runner stopped, new one attached | Tracker state dropped with the old runner; Claude tasks killed by the old runner's stop | None | Regenerated for the new runner |
| Daemon restart (`sessionplane.restartDaemon`) | Clients reconnect (`extension/src/daemon-client.ts:169-199, 272-273`) | `daemon.shutdown` replies first, then a deferred teardown that aborts a non-forced shutdown if live work appeared (`server.ts:2030-2048`). The shutdown hook (`main.ts:125` `onShutdownRequested` to `shutdown()` to `DaemonServer.close()`, `server.ts:4883`) waits out in-flight quota switches, disposes managed and adopted jobs, then awaits `stop()` on every runner in turn (`server.ts:4936`) before closing feeds and sockets | Claude: ended, because `ClaudeSdkRunner.stop()` stops each tracked running task (bounded by `STOP_TASKS_TIMEOUT_MS`) and then ends the query (section 5.1) | Designed to survive (`job-resource-runtime.ts:78-90`) | Sockets closed; client respawns |
| Daemon crash | Next start re-derives from disk via the Observer | Claude CLI child spawned inside `query()` without a detached flag (inferred: dies or is orphaned) | Presumed lost | Survive via `supervisor.json` | Fresh reconnect |
| Close panel | None | None | None | None | `sessions.unsubscribe`; feed reaped when unreferenced |
| Reload or quit VS Code | None | None; daemon keeps runners (`extension.ts:1483-1486`) | None | None | Client disposed |
| External CLI on the same session | Observer reads `~/.claude/sessions/<pid>.json`, marks liveness observed and origin external (`observer.ts:1-27`, `server.ts:1646-1652, 1678-1679`) | No SessionPlane lock. The CLI's `--resume` guard refuses when a live interactive record claims the id (`observer.ts:29-37`); `sessions.resume` refuses while the external process is busy | n/a | n/a | Status and liveness change only; no takeover notice |

## 4. Provider capabilities

### 4.1 Claude Agent SDK

- `Query.interrupt()` sends a control request with subtype `interrupt` and an
  optional `cancel_queued`; the response lists still-queued message uuids
  (`sdk.d.ts:2849-2857, 4548-4565`).
- `perTaskStopAffordance?: boolean` (`sdk.d.ts:1785-1804`): when declared, an
  interrupt spares running background agents and workflows and only aborts the
  current turn. Without it the CLI fails closed and an interrupt kills background
  tasks, on the reasoning that a spared task would otherwise be unstoppable from a
  consumer that has no per-task stop. `ClaudeSdkRunner` declares it
  (`PER_TASK_STOP_AFFORDANCE` in `claude-sdk.ts`).
  One-shot `-p` runs kill background tasks at result release regardless.
- `Query.stopTask(taskId)` stops one task and emits a stopped `task_notification`
  (`sdk.d.ts:3206-3210`). SessionPlane wraps it as `sessions.stopTask`.
- `Query.backgroundTasks(toolUseId?)` moves one or all foreground tasks to the
  background (the Ctrl+B equivalent); throws when background tasks are disabled
  (`sdk.d.ts:3211-3225, 3855-3860`). Not used by SessionPlane.
- `task_started`, `task_progress`, `task_updated` and `task_notification` arrive as
  system messages and feed the task tracker rather than `setStatus`.
  `background_tasks_changed` provides an independent replacement snapshot of live
  background membership, including an ambient-task flag; SessionPlane does not yet
  consume this signal. Task activity therefore still depends on task edge events,
  and missed bookends remain a reconciliation limitation.
- Notification-started turns: the SDK docs do not say whether a background
  completion starts a model turn. The TASK-93 session transcript
  (`f5a5e4f3-...jsonl`) shows it does in practice: 18 `queue-operation` enqueues
  carrying `<task-notification>` and 13 subagent hand-backs delivered as user
  entries with `origin.kind = "peer"`, and of 29 such triggers, 28 were followed by
  assistant entries with no human message in between. Consecutive turns without user
  input are therefore normal for a session with background agents.
- Terminal Escape in the interactive CLI interrupts the turn without stopping
  background agents. Presumably it sends the same interrupt with the per-task
  affordance declared, since the terminal has per-task stop UI (inferred).

### 4.2 Codex app-server

- One `codex app-server` child per pool key (executable, sorted env, config
  overrides); sessions with identical keys share it, credential overlays get their
  own (`codex-pool.ts:17-72`). Runner transports are pool leases (`server.ts:577`).
  Closing a lease drops that thread's ownership and never kills the shared child;
  pool shutdown SIGTERMs every child (`codex-app-server.ts:152-159`,
  `codex-pool.ts:74-79`).
- Interrupt is per thread and per turn: `turn/interrupt {threadId, turnId}`, deferred
  until `turn/started` if no turn id is known yet (`codex.ts:324-346, 533`). The
  runner stays busy until `turn/completed`.
- Child threads (subagents) carry `parentThreadId` and are surfaced read-only. There
  is no verified way to send input to, interrupt, or stop a specific child, and
  nothing documents whether `turn/interrupt` cascades to children (TASK-17.2.7).
- No notification-started turns: `turn/start` is issued only by user send
  (`codex.ts:270`) and the naming helper (`codex.ts:658`); notifications for other
  thread ids are discarded (`codex.ts:513`). Lines 535-731 were grepped, not read in
  full.

## 5. Incidents explained

### 5.1 TASK-94: interrupt and send cancelled background agents

Confirmed mechanism. `ClaudeSdkRunner.interrupt()` calls `queryHandle.interrupt()`
(`claude-sdk.ts:621-623`), and because SessionPlane never declares
`perTaskStopAffordance`, the CLI treats every interrupt as "stop everything" and
kills running background agents (`sdk.d.ts:1785-1804`). The parent then received
"was stopped by the user and won't be resumed". The same applies to plain
`sessions.interrupt`, to `stop()` (`claude-sdk.ts:636`), and therefore to quota
fallback and profile switches. The terminal's Escape does not do this, consistent
with the terminal declaring the affordance (inferred).

Resolution. The runner now declares `perTaskStopAffordance`, so `sessions.interrupt`
and `sessions.interruptAndSend` end only the current turn. Because interrupt no
longer ends background work, `ClaudeSdkRunner.stop()` stops every tracked running
task itself: it issues all `Query.stopTask` calls concurrently and waits at most
`STOP_TASKS_TIMEOUT_MS` (2 seconds), since `stopTask` has no timeout of its own and
a wedged CLI must not block the input close and interrupt that follow. Stop therefore
still ends background work on session teardown, profile switch and quota fallback.
Open: background work the task tracker has not yet seen (no `task_started` received
when `stop()` runs) is neither interrupted nor explicitly stopped; whether CLI process
exit ends it is unverified. Background agents surviving a live interrupt is covered by
unit tests of the option wiring, not yet by a live reproduction.

Fixing it by declaring the affordance is a contract change: once declared, the CLI
assumes the consumer can stop tasks individually, so SessionPlane must offer a reachable
per-task stop and a way to stop everything (question 6.1).

### 5.2 TASK-93: interrupt and send stayed on Sending

Two separate symptoms.

(b) Interrupt and send never delivering. Confirmed in code, not yet reproduced
against a real session:

1. When the foreground turn has ended but background tasks still run, the runner's
   raw status is idle while the `status` getter reports running
   (`claude-sdk.ts:239`).
2. `sessions.interruptAndSend` reads the getter (`server.ts:2441`), sees running, and
   takes the interrupt path instead of a plain send.
3. `interrupt()` calls `setStatus('idle')`, which is a no-op because the raw value is
   already idle (`claude-sdk.ts:253`), so no idle event fires.
4. `pending.yielded` is only set by an emitted idle event (`server.ts:4108-4113`),
   so the replacement waits. Before 732d902 it waited indefinitely and the extension
   RPC timed out at 30 s; now the daemon rejects at 20 s.
5. Meanwhile the interrupt killed the background agents (5.1).

If a later turn started (for example from a notification about the killed agents)
and ended, its idle event would release the staged replacement, which matches the
report that the queued message was eventually delivered (inferred). The earlier
hypothesis, that a notification-started turn begins right after the interrupt and
so idle never arrives, does not hold as stated: when the foreground turn is actually
running, `interrupt()` emits idle immediately after the interrupt resolves, and a
following notification turn would only delay the send, not block the release.

The 20 s bound turns the hang into a visible failure, but interrupt and send still
cannot deliver in the idle-with-background-tasks state. The fix depends on questions
6.1 and 6.2.

Resolution (b), TASK-93. `sessions.interruptAndSend` reads `Runner.turnActive` instead of `status`. With no active turn (the idle-with-background-tasks state above) it sends directly without interrupting, queued behind any in-flight profile switch as `sessions.send` is. With an active turn, a runner declaring `Runner.sendsAfterInterruptAck` (Claude) sends as soon as `interrupt()` resolves, without waiting for idle; Codex keeps waiting for idle under the 20 s bound, and its timeout message says the turn has not finished after interrupt. `ClaudeSdkRunner.interrupt()` denies pending permission requests first, since a pending request otherwise holds status at needs-input. Not yet reproduced against a live session (unknown 7.6).

(a) Panel stopped showing new items. Unexplained. Daemon logs for the incident window
had rotated away; review of `SessionFeed.drain` and `watchPath` found no permanent
stall mechanism (TASK-93 notes). Reopening the panel created a fresh feed and
recovered. Question 6.5 covers recovery independent of the root cause.

## 6. Open design questions

Ordered by how directly the answer unblocks TASK-94 and TASK-93.

### 6.1 What does interrupt mean for Claude sessions?

- A. Keep kill-all. Interrupt stops the turn and every background task. Simple and
  already the behavior, but diverges from the terminal and loses delegated work the
  user did not ask to stop (TASK-94).
- B. Turn-only interrupt. Declare `perTaskStopAffordance`; interrupt stops the turn
  and spares background tasks. Requires per-task Stop on task rows (already backed by
  `sessions.stopTask`) and an explicit "Stop all tasks" or "Stop turn and tasks"
  action, because the CLI then relies on the consumer for stopping runaway tasks.
- C. Both, chosen per action: interrupt is turn-only, and a secondary action
  (modifier, menu item, or second press while idle-with-tasks) stops tasks as well.

Trade-offs: B and C need the task Stop affordance to be discoverable in the panel and
dock, and every internal caller of `interrupt()` must be classified: `stop()`, quota
fallback and profile switch intend to end the process and should keep kill-all
semantics, which the runner's `stop()` provides by ending the process anyway.

Recommendation: B, with a single "Stop all tasks" action added where the task list is
shown. It matches the terminal and TASK-94 acceptance, and `sessions.stopTask`
already exists. Codex keeps its current per-turn interrupt; its child-thread scope is
disclosed as unknown per [M3 detached work](m3-detached-work.md) section 2.2.

Decision: B (turn only). Declare `perTaskStopAffordance`; add a Stop all tasks action beside per-task stop.

Status: the declaration is implemented (TASK-94). The Stop all tasks action remains open (TASK-96.2).

### 6.2 Do background tasks make a session busy?

The getter's elevation is used for two different purposes: the sidebar and panel
status (so a session with working subagents does not look finished) and control
decisions (send, queue, interrupt and send).

- A. Busy for everything (current). Sidebar is accurate, but interrupt and send takes
  the interrupt path when there is no turn to interrupt, and the composer queues
  messages that the CLI could accept.
- B. Separate the two: expose turn state (foreground turn running or not) and
  background activity (count of running tasks) as distinct fields. Controls key off
  turn state; the sidebar shows running when either is active, with a distinguishable
  "background work" presentation.
- C. Keep one status but make interrupt and send check the raw status and send
  directly when the turn is idle.

Trade-offs: C is the smallest change and fixes 5.2(b) alone, but leaves the ambiguity
in every other consumer (webview queueing, job completion delivery, orphan retirement
which preserves running sessions). B changes `SessionStatus` or adds a field, which is
a protocol change needing review.

Recommendation: B, with C as the first increment for TASK-93. Sending while background
tasks run is safe for Claude: the input queue accepts it and task notifications
interleave as additional turns.

Decision: B (split turn state from background activity), with C as the first increment for TASK-93.

Status: increment C is implemented as `Runner.turnActive`, read by `sessions.interruptAndSend` (TASK-93). Background-task preservation across turn completion and aggregate status publication are implemented. The public protocol/UI status split itself remains open (TASK-96.1).

### 6.3 What does interrupt and send do when a notification-started turn begins?

After the interrupt, a queued task notification may start a turn before or after the
replacement is sent.

- A. Send immediately after the interrupt is acknowledged, without waiting for idle,
  and let the SDK input queue order the replacement relative to notifications.
- B. Wait for idle (current), bounded, and on timeout report what the session is
  doing (for example "a background task result started a new turn") rather than a
  bare timeout.
- C. Interrupt again whenever a notification-started turn begins before the
  replacement is delivered.

Trade-offs: A delivers promptly but the replacement may be processed after a
notification turn, which is ordinary queue behavior. C can loop while tasks keep
completing and would discard their results from the user's view. B keeps today's
guarantee that the replacement starts a fresh turn but still fails in busy sessions.

Recommendation: A for Claude, relying on the `still_queued` uuids in the interrupt
response to confirm the queue state, and keep B for Codex, whose runner stays busy
until `turn/completed` and never starts turns on notifications.

Decision: A for Claude (send after the interrupt is acknowledged), B for Codex with a descriptive timeout.

Status: implemented (TASK-93) through the `Runner.sendsAfterInterruptAck` capability, which Claude declares and Codex does not. The `still_queued` check in the recommendation was not used.

### 6.4 Are notification-started turns distinguished in status and UI?

- A. No distinction (current).
- B. Mark turns by origin (user, task notification, subagent hand-back, job
  completion delivery) in the feed and status, from the transcript's queue and origin
  entries.
- C. Distinguish only in the transcript view, not in status.

Trade-offs: B lets the composer explain why the session is busy and lets question 6.3
report accurately, at the cost of relying on transcript entry types
(`queue-operation`, `origin.kind`) that are CLI-internal and may change.

Recommendation: C first, then B once the entry types are confirmed stable across CLI
versions.

Decision: C first (transcript view), then B once the entry types are confirmed stable.

### 6.5 How does a panel recover from a stalled subscription?

- A. Manual only: closing and reopening the panel (current).
- B. Liveness check: the panel compares its last item with the daemon feed cursor or
  transcript size on an interval or on focus, and resubscribes on mismatch.
- C. Daemon-side watchdog on `SessionFeed`: if the transcript grows while the feed
  emits nothing for a bounded period, reset the reader and republish a snapshot.

Trade-offs: B is client-only and also covers client-side stalls; C covers every
subscriber but hides the failure unless logged. Neither explains 5.2(a).

Recommendation: C with a logged event, plus longer daemon-log retention, so the next
occurrence both recovers and leaves evidence. B only if C does not cover the next
incident.

Decision: C (daemon-side watchdog with a logged event) plus longer daemon-log retention.

### 6.6 Explicit session stop, close and restart (TASK-46)

- A. `sessions.stop` and `sessions.restart` built on the stop-and-reattach sequence
  extracted from quota fallback; stopped renders as a new status or a status detail.
- B. Restart only; stop is expressed as "close" that detaches the runner and leaves
  the session idle or done.
- C. Stop, restart and close as three verbs, where close also releases the panel and
  feeds.

Open points for any option: how stopped differs from done in `SessionStatus`; whether
stop during a turn interrupts or refuses (TASK-46 AC 6); and for Codex, whether stop
must send `turn/interrupt` before releasing the lease, since lease close alone may
leave the turn running in the shared app-server (section 3, inferred).

Recommendation: A, with stopped as a status detail on idle rather than a new status
value, and Codex stop interrupting its turn before releasing the lease.

Decision: A (`sessions.stop` and `sessions.restart`; stopped is a status detail on idle; Codex stop interrupts its turn before releasing the lease).

Implementation status (TASK-46): the daemon-side restart is implemented behind the shared `replaceRunner` seam. It refuses while permissions are pending, a turn or background task runs, a profile switch is in flight, or the working directory is unknown. If reattach fails, queued sends are reported as undelivered and the session is set to error with the reason. Stop, the RPC verbs, history entries and UI remain. A restart keeps the session's model, permission mode and provider profile, including a profile with no fallbacks. The RPC proposal for stop and restart is drafted and awaits review under acceptance criterion 9.

### 6.7 What does daemon restart do to live runners and background tasks (TASK-9)?

- A. Refuse a non-forced restart while runners or background tasks are live
  (current for runners through `hasLiveWork`; unclear for background tasks), and
  state what a forced restart will end.
- B. Graceful drain: stop accepting new turns, wait for turns and background tasks
  up to a bound, then restart.
- C. Detach runners so they outlive the daemon and are adopted after restart.

Trade-offs: C matches the TASK-9 goal of work outliving its host but the SDK's CLI
child is not spawned detached and there is no adoption protocol for an SDK `query()`
stream. A and B are achievable now.

Recommendation: A now, counting running background tasks as live work and listing
affected sessions and tasks in the confirmation; after restart, mark sessions whose
runner died mid-work with a visible status detail. Revisit C under TASK-9 once
unknown 7.1 (daemon crash) is resolved.

Decision: A (refuse a non-forced restart while runners or background tasks are live; forced restart lists what it ends; sessions cut off mid-work get a visible status detail).

### 6.8 Ownership when an external CLI drives the same session

- A. Observe only (current): external sessions are read-only while busy, with no
  takeover notice.
- B. Notify the panel when ownership changes (SessionPlane runner to external or back),
  and disable the composer with a reason.
- C. Offer explicit takeover that stops the external driver.

Trade-offs: C needs to signal another process and risks losing its in-flight work;
B is presentation only.

Recommendation: B.

Decision: B (notify on ownership change and disable the composer with a reason), with a hard constraint: the lock must follow verified liveness of the external process (pid plus process start time, as the Observer already validates), never a stale session record. When the external process is dead, the lock clears and resume works, including after a crash that left its session file behind. A test covers resuming a session whose terminal CLI died without cleaning up.

### 6.9 Runner process ownership across daemon restart and crash (TASK-9)

Status: decided. Spikes TASK-9.1 to 9.3 are complete. Implementation: TASK-9.4 (runtime host core), TASK-9.5 (Claude reattach), TASK-9.6 (long-lived Codex app-server), TASK-9.7 (restart policy), TASK-9.8 (ACP adapter), and TASK-46 (stop, restart and takeover). This refines 6.7 option C. The model must hold for every
runner, not only Claude Code: Codex, pi, and ACP-speaking agents are expected.

Terminology: the per-session process that owns a runner is the runtime host
(earlier called the supervisor). Code built under TASK-9.4 keeps the supervisor
name in its identifiers (`runner-supervisor.js`, `discoverSupervisors`,
`SupervisorRetentionError`). The job supervisor in section 2 is a separate
component and keeps its name.

Decided:

1. A per-session runtime host process owns each runner process's lifetime, and
   the daemon reattaches to it after a restart or crash. 6.10 extends this to the
   cloud case, where the runtime host runs inside a sandbox. For Claude the seam is the
   SDK's `spawnClaudeCodeProcess(options) => SpawnedProcess` hook (SDK 0.3.283).
2. No interim orphan stopgap. Orphans are recovered by hand until runtime hosts
   exist.
3. A live session process the daemon cannot control (an orphan, or a runtime host it
   cannot reattach to) is treated like an external driver under 6.8B (ownership
   change notice, composer disabled with a reason), plus a "Stop and resume"
   takeover that confirms first when a turn is in flight.
4. A process owned by a runtime host lives until its runner exits, the user stops the session
   (6.6), or an idle timeout passes with no turn, task, or subscriber. Resume
   starts it again.

   Implementation status (TASK-9.9): the daemon applies this rule to its current
   unsupervised runners. `IdleRelease` (`daemon/src/idle-release.ts`) arms a timer when
   `DaemonServer.isIdleReleasable` holds: runner status idle (the Claude getter reports
   running while background tasks run), no active turn, no pending permission, no
   profile switch or staged interrupt-and-send, and no connection subscribed to the
   session. Status, permission, subscribe/unsubscribe, socket close and switch-guard
   events re-evaluate it, and expiry re-checks before acting. Release stops the runner
   through `stopAndForgetRunner` (shared with worktree removal), so the session reads as
   done and not attached. The next send fails NotAttached and the extension resumes
   and retries with the session's stored profile. The grace period is
   `DEFAULT_IDLE_RELEASE_GRACE_MS` (30 minutes), overridden by
   `SESSIONPLANE_IDLE_RELEASE_GRACE_MS`; 0 disables. A Codex runner's idle status does not
   account for child threads, so a Codex session with running children can be
   released. TASK-9.5 carries the rule to supervised runners (detach instead of stop).

   Runtime host core as built (TASK-9.4):
   - Startup: the runtime host listens before spawning its child. A failed start kills the child and releases the lock. Timer settings above 2^31-1 ms, negative or non-finite are rejected before the lock is taken.
   - Access: a pid lock refuses a second runtime host in the same directory. The directory is 0700 and the socket and files are 0600. The socket path is limited to 103 bytes.
   - Clients: one client is attached at a time, and a new attach replaces the old one.
   - Replay: attach offsets must fall on a record boundary. A torn trailing record is truncated on startup.
   - Child process: the child leads its own process group, so termination signals the whole group and shell wrappers cannot leave grandchildren behind.
   - Termination: an attached client's stop frame, or the idle timeout, sends SIGTERM to the group, then SIGKILL after `killGraceMs` (default 5 s). After SIGKILL the runtime host waits at most a fixed deadline for the child's stdio to close and then finishes anyway.
   - Idle timeout: `idleTimeoutMs` (default 30 minutes, 0 disables) runs only while no client is attached. It starts at launch, stops on attach and restarts from zero when the client detaches.
   - Exit record: `exit.json` and the exit frame carry `reason`, one of `child-exit`, `stop`, `idle-timeout` or `log-failure`. A frame without a reason decodes as `child-exit`; an unknown reason is a protocol error. Only a spontaneous child exit lingers for `exitLingerMs` so a client can collect output; a stop during the linger ends it at once. `exit.json` and `status.json` are written to a temporary file and renamed, so readers never see a partial record. Shutdown runs once, and connections arriving after it starts are closed.
   - Known limits: a descendant that leaves the process group is caught only by the post-SIGKILL deadline, and a spontaneous child exit whose grandchild keeps stdio open has no deadline.
   - Identity: `status.json` records the runtime host and child pids with their process start times, the socket path, an opaque caller `label`, the command, and a random per-launch attach token (at least 32 hex characters if supplied by the caller). Start time is field 22 of `/proc/<pid>/stat` on Linux and `ps -o lstart=` under UTC and the C locale elsewhere; it is an opaque string compared only for equality. On macOS it has one-second resolution, so a pid recycled within the same second is not detected.
   - Attach: a client must present the token; a missing or wrong token is rejected. Old attach frames still decode but cannot attach.
   - Directory reuse: a new runtime host takes the lock, deletes the previous `status.json` and `exit.json`, then binds the socket. It keeps `output.log` and continues offsets from the previous run's end.
   - Discovery: `discoverSupervisors(root)` classifies each subdirectory as `live` (pid alive, start time matches, no exit record), `exited` (with whether the runtime host is still lingering), `stale` (pid dead, no exit record), `mismatch` (pid reused), `unverifiable` (pid alive, start time missing or unreadable) or `unreadable` (no usable `status.json`, a classification error, or a lock naming a different live pid during takeover). Mismatch and unverifiable take precedence over exited. It never signals a process. With `removeStaleState` it deletes only a stale entry's lock, if the lock still names the dead pid, and the socket file inside its directory, never a path read from `status.json`. A small window remains between the lock-owner check and the delete.
   - Log layout and retention: output is stored in segment files `output-<16-digit start offset>.seg` holding whole records; offsets are absolute and stay stable when old segments are deleted. A segment rolls past `segmentBytes` (default 8 MiB). Over `maxLogBytes` (default 64 MiB) the oldest segments are deleted only if they end at or below both the last acknowledged offset and every in-progress replay position; over `hardMaxLogBytes` (default 256 MiB) they are deleted regardless. The newest segment is never deleted, and trimming runs at open, after each append and after each ack. With no client attached since the runtime host started, only the hard cap applies. A legacy single `output.log` is renamed to the first segment; if segments already exist beside it, the runtime host refuses to start.
   - Acknowledgements: an attach offset sets the protected offset; an `ack` frame raises it and must be a record boundary within the log, or the client is disconnected.
   - Retention refusal: an attach below the earliest retained offset receives a typed `retention-gap` frame with the requested, earliest and end offsets, and no replay. The client surfaces it as `SupervisorRetentionError`; re-attaching from the earliest offset is an explicit acceptance of the loss. An older client sees an unknown frame type.
   - Replay: streamed in bounded chunks with backpressure. A replaying client receives live output from the log until it catches up, then joins the live stream. If the hard cap deletes its unread range the replay ends with an error frame. On stop or shutdown a replaying client may finish its replay, within a fixed deadline, and then receives the exit frame.
   - Log failure: a failed append truncates the partial record and ends the run with exit reason `log-failure`; if the truncation also fails, the log refuses further appends.
   - Not built yet: daemon wiring that calls discovery, and backpressure for a live (non-replaying) client.
   - Untested: the Linux `/proc` read path (only its parser is unit-tested), and the replay shutdown deadline path.

5. The runtime host is a generic process holder that parses no protocol. It holds a
   stdio child, writes all output to an append-only on-disk log, and serves a local
   socket where the daemon attaches, acknowledges offsets, writes input, and
   receives exit events. On reattach it replays from the last acknowledged offset.
   Each provider adapter in the daemon rebuilds turn state and pending permissions
   from that replay and owns its handshake quirks. Rejected: a protocol-aware
   runtime host with a plugin per provider.
6. New runners (pi, Gemini, others) integrate through one generic ACP runner
   adapter by default. Claude and Codex keep native adapters. Rejected: a
   native adapter per runner, or deciding per runner. Whether pi has an ACP
   adapter is unverified.
7. A bounded spike evaluates AHP for the daemon-to-client boundary, including
   overlap with VS Code's built-in agent host. The runtime host work does not wait
   on it. Rejected: not now, or plan to adopt.
   Result (TASK-9.3), proposed for review: partial alignment, no adoption.
   Reopened by 6.10 for the in-sandbox runtime host; TASK-9.10 found the same
   conclusion holds there (see 6.10 question 1).
   - Why not adopt:
     - AHP 1.0.0 (MIT) was tagged 2026-10-02, and its TypeScript SDK still has
       breaking renames.
     - Its Claude and Codex adapters live only inside the VS Code repository. The
       Claude adapter runs one `Query` per session in the host and cold-resumes
       from transcripts.
     - The spec says in-progress turns should be considered failed when the host
       dies, so AHP adds no runner supervision or reattach and does not change
       the runtime host decision.
     - AHP lacks detached jobs, provider profiles, external-CLI observation,
       transcript search and the transcript-first source of truth.
   - Overlap: VS Code's built-in agent host already provides editor-independent
     Claude and Codex sessions shared across windows. SessionPlane's distinct value is
     its rendering, profiles, external-session observation, jobs and task registry.
   - Cheap alignment worth considering:
     - a monotonic server sequence with replay-or-snapshot reconnect
     - pending permissions held in subscribed state, not a separate list
     - AHP's status and background-work vocabulary
   - Revisit if any of these happen:
     - VS Code documents attaching third-party hosts to its chat UI, which would
       make an AHP facade over the daemon attractive.
     - AHP gains process reattach semantics.
     - The adapters are published as packages.
     - The spec stays stable for several months.

Spike results:

- Claude (TASK-9.1): reattaching works with Claude CLI 2.1.287 and SDK 0.3.283.
  The prototype is in `spikes/claude-reattach/`.
  - Reattach: a fresh `query()` in a new process attached through
    `spawnClaudeCodeProcess` to a CLI that an earlier, exited process had
    initialized, and completed another turn.
  - Second `initialize`: this CLI version answered it with success, not the
    "Already initialized" error reported for other versions, and re-emitted
    `system init`. Answering a later `initialize` from the cached first response,
    without forwarding it to the CLI, also worked, and is the safer behaviour
    across CLI versions.
  - Permission replay: a `can_use_tool` request left unanswered at detach was
    replayed on attach. The new `query()` called `canUseTool` and answered it
    under the original `request_id`, and the tool ran and the turn completed
    (reproduced by the orchestrator against a mock API).
  - Wrapper requirements: the SDK treats a stream error as fatal, so the
    `SpawnedProcess` wrapper must hand the SDK its own pass-through streams and
    retry the socket connection itself. Its `kill()` must detach, not kill the CLI.
  - Placement under decision 5 (generic runtime host): the prototype did
    initialize caching and pending-request tracking inside the runtime host for
    convenience. In the decided design they belong in the daemon's `SpawnedProcess`
    wrapper, rebuilt from the runtime host's log replayed from the acknowledged
    offset.
  - Not exercised:
    - a real model, because CLI OAuth was expired in the agent shell; turns used
      the CLI's synthetic auth-failure turn and a mock `/v1/messages`
    - a turn that completes while detached
    - backpressure on the CLI's stdout
    - a request answered twice by racing clients
- Codex (TASK-9.2): no generic runtime host is needed; a long-lived
  `codex app-server` (0.160.0) outside the daemon is enough.
  - Reconnect mid-turn: verified live over a loopback WebSocket. A disconnect only
    removes the connection. A thread unloads only when it has no subscribers and is
    not active, after `thread_unload_delay_secs` (default 60).
  - Approvals: a pending approval survived the disconnect. `thread/resume` replayed
    it to the new connection with the same id, and the new client answered it. The
    exception is MCP user-verification elicitations, which stay pinned to the
    originating connection.
  - Gap events: events emitted while no client is connected are not replayed, so
    the adapter rebuilds from the turns in the `thread/resume` or `thread/read`
    response.
  - Adapter changes: connect over WebSocket or Unix socket instead of spawning a
    stdio child; on daemon start run `thread/loaded/list` and then `thread/resume`
    for each owned thread; de-duplicate replayed approvals.
  - App-server lifetime: own it either through a runtime host or through the
    built-in `codex app-server daemon` subcommand (untested), so a crash of the
    app-server itself still ends turns.
  - Untested: Unix socket mode and server/client version skew.
  - Hosting (TASK-9.6 evidence, codex 0.160.0): SessionPlane will launch a detached
    `codex app-server --listen unix://PATH` per pool key, to be owned by the generic
    runtime host once that supports discovery.
    - Why not daemon mode: `codex app-server daemon` is isolated per `CODEX_HOME`, but it
      ignores `-c` overrides, which breaks credential-overlay isolation. It also
      installs a managed binary copy and leaves an updater process running.
    - Socket transport: the Unix socket speaks WebSocket, so clients connect with
      `ws+unix://`. Codex places the socket in a 0700 directory with a 0600 socket,
      and `--ws-auth` does not apply, so filesystem permissions are the access control.
    - Survival: a `--listen unix://` server survives its launcher exiting.

Per-runner reattach needs:

| Runner | Process speaks | Native reconnect | Needs |
| --- | --- | --- | --- |
| Claude Code | stream-json over stdio via the SDK | None for SDK hosts | Runtime host; adapter must not re-initialize (a second `initialize` returns an "Already initialized" error) and must re-surface unanswered `can_use_tool` requests by `request_id` |
| Codex | app-server over stdio, WebSocket, or Unix socket | Multi-client thread subscribe and `thread/resume` | Possibly only keeping the server alive outside the daemon; whether connection loss cancels pending approvals is unverified in source |
| pi, ACP agents | JSON over stdio (own RPC or ACP) | Generally none mid-turn | Same as Claude |

Prior art:

- Claude Code agent view runs a per-user supervisor that owns each session's
  CLI, reconnects through `~/.claude/daemon/roster.json`, and supports mid-turn
  `claude attach`. Its IPC is undocumented and not exposed to the SDK.
- AHP (Microsoft Agent Host Protocol, VS Code 1.133) makes the host authoritative.
  Clients reconnect by snapshot plus `fromSeq` action replay, pending confirmations
  are session state, and it ships Copilot, Claude, and Codex adapters.
- ACP has no attach semantics. `session/load` replays history and cannot reconnect
  to a running turn. Zed's Claude adapter holds one CLI per session and shares the
  orphan problem.
- OpenCode separates the server from clients that attach to it. tmux, dtach, and
  abduco hold processes as raw ptys, which does not suit structured stdio.

Sources: https://microsoft.github.io/agent-host-protocol/ ,
https://agentclientprotocol.com/protocol/session-setup ,
https://code.claude.com/docs/en/agent-view ,
https://github.com/anthropics/claude-code/issues/54838 ,
https://opencode.ai/docs/server/ . The survey used web summaries and did not run
anything; treat detail as medium confidence.

### 6.10 Cloud runtime: daemon as control plane, runtime host in the sandbox

Status: proposed, open; the runtime host source (question 1) is decided. Reopens 6.9 items 1 (a runtime host owns each runner process)
and 7 (AHP partial alignment, no adoption) for the remote case. Spike: TASK-9.10.
Related: TASK-16 and `web-remote-mvp.md`, whose Part 2 assumes one reachable box
running the whole daemon.

Requirements:

- Single user. No multi-tenant scheduling or cross-user isolation.
- Agents run unattended in the cloud, controlled from a phone or desktop while
  the laptop is closed.
- Sandboxes suspend between turns, while a session waits on a human for minutes
  to hours. Resume latency and what survives suspend (memory and processes, or
  disk only) are the main selection criteria. Idle-suspend, expiry and deletion
  limits are still to be set.

Proposed split:

- The daemon is the control plane: session registry and placement, wake on
  attach, relay to phone and desktop clients, push notifications for permission
  requests and finished turns, expiry policy. It runs on something always
  reachable (a small VM, or an equivalent hosted service).
- A runtime host inside each sandbox owns the agent processes. It holds the
  agent's stdio (or runs the SDK in-process), exposes a network endpoint to the
  daemon, buffers events while no client is attached and serves replay or a
  snapshot on reconnect, and resumes from on-disk transcripts after a cold start.
  This is the job 6.9 assigns to the runtime host. Locally the same
  component runs as a process beside the daemon, so local and cloud sessions
  share one code path.
- Disk resume is the correctness path; memory-preserving suspend only shortens
  resume. Every provider eventually loses processes (cold state, retention
  limits, crashes), so the runtime host must be able to restart the CLI and
  resume its thread from disk whether or not the process survived. TASK-9.5
  covers reattach to a live CLI; TASK-9.11 covers restart from the transcript.

Runtime host per agent:

| Agent | Off-the-shelf host | Gap |
| --- | --- | --- |
| Codex | `codex app-server --listen unix://` already serves several clients, `thread/loaded/list` and `thread/resume` (6.9 TASK-9.2 and 9.6 evidence) | Restart after cold start; network reach to the socket (SSH or Tailscale) |
| Claude via ACP | Zed's Claude ACP adapter | ACP is stdio-only with no mid-turn reattach, so a stdio-holding, buffering bridge is still required; loses SDK background tasks, `stopTask` and mid-turn input |
| Claude and Codex via AHP | VS Code's Agent Host (`code agent host`), with its Claude and Codex adapters and snapshot plus missed-action reconnect | 6.9 item 7 found turns fail when the host dies and adapters exist only inside the VS Code repository; memory-preserving suspend freezes the host instead of killing it, which weakens the first objection. Rejected after TASK-9.10 (license, missing credential overlays and `stopTask`, Codex as a stdio child, sessions lost on host restart); see question 1 |

Open questions:

1. Runtime host source. Decided: SessionPlane builds the runtime host on the core built in
   TASK-9.4 and borrows AHP's reconnect vocabulary (monotonic server
   sequence, replay or snapshot). Rejected: adopting `code agent host`. Evidence
   from TASK-9.10 (VS Code 1.144.0, macOS only, no live turn;
   `spikes/agent-host/FINDINGS.md`):
   - It runs headless (`code agent host --foreground --host --port
     --connection-token-file` plus isolated data dirs) after downloading a
     574 MB server build; connecting needs no login.
   - The server build is under the VS Code Remote Development pre-release
     license, which forbids hosting it or offering it inside another product.
     The source is MIT.
   - Its adapters cover permissions, mid-turn input and transcript resume, but
     have no per-session credential overlay (base URL, API key, `CODEX_HOME`),
     no `stopTask` or detached jobs, and run Codex's app-server as a stdio child.
     Claude traffic goes through a Copilot proxy when the host is signed in to
     GitHub.
   - SIGSTOP and SIGCONT of the host kept the client socket and answered queued
     requests afterwards. SIGKILL ended the connection; the respawned host had
     reset its sequence and had no sessions.
   - Not verified: Linux, a live or in-flight turn across suspend or kill, and
     the replay form of `reconnect`.
2. Which compute provider is first. Candidates by between-turn behaviour (vendor
   claims, 2026-11, none measured):
   - Fly.io Sprites: warm state keeps processes, 0.1-0.5 s wake; cold keeps disk
     only, 1-2 s wake. The warm-to-cold interval and what keeps a Sprite awake
     are unclear.
   - E2B: pause keeps memory and processes, about 1 s resume, no paused TTL, no
     idle trigger; self-hostable (Apache-2.0).
   - EC2 hibernate (Graviton supported): memory kept, 60-day cap, disk-only
     billing while hibernated, resume latency unpublished.
   - Lambda MicroVMs: memory and processes kept, 8 h ceiling on lifetime and on
     suspended state.
   - Blaxel: claims process-preserving standby with resume under 25 ms;
     unverified beyond the vendor.
3. Resume latency must be measured before choosing; no vendor figure has been
   reproduced.
4. Idle-suspend, expiry and deletion limits per session.
5. Whether the always-on control plane is a cloud daemon or a lighter relay in
   front of a daemon that can itself sleep.

Rejected for now: vendor-hosted runtimes (Claude Managed Agents or the
self-hosted runner with Remote Control, Codex cloud) as the primary path. They
cover one agent each, keep the vendor's control plane, and bypass SessionPlane's
runner and UI. They remain references.

Research notes: `../reference/cloud-runtime/` (startups, conventional cloud,
control planes). Sources are dated 2026-11-01 and partly vendor claims or
third-party roundups, as marked in each file.

## 7. Unknowns to verify before implementation

Each item needs a live session; the static evidence is recorded with it.

1. Daemon crash. The SDK spawns the CLI child with piped stdio and without
   `detached` (`sdk.mjs`), so it is an ordinary child in the daemon's process group.
   Whether it exits on stdin EOF when the daemon dies, and whether its background
   tasks die with it, is decided inside the compiled CLI. Check: `kill -9` the daemon
   during a turn with a background agent running and watch the CLI process and the
   agent.
   Field evidence (2026-10-03): a SessionPlane-hosted Claude CLI (`--input-format
   stream-json --session-id ...`) was found reparented to launchd and still working
   about 40 minutes after its daemon went away. During that time it merged a worktree
   branch and received background-agent notifications. A later daemon was shut down
   through `daemon.shutdown` while the CLI was alive, and the CLI kept running. The
   exit cause of the CLI's original daemon is unknown because only two log
   generations are kept. So the CLI does not exit when its parent dies or stdin
   closes mid-turn, and the "Claude: ended" outcome in the daemon-restart row of
   section 3 did not hold here. The user-visible result was a session that showed in
   the UI while interrupt and interrupt-and-send failed with "no running agent", and
   the UI offered no recovery. Stopping the orphan by hand allowed a resume.
2. Side effects of `perTaskStopAffordance`. The SDK forwards the option unchanged in
   its initialize request; any CLI behaviour besides sparing background tasks on
   interrupt is not visible from the JS wrapper. Whether the terminal CLI declares it
   for Escape is likewise not visible. Check: compare a session with and without the
   option for turn completion and notification behaviour.
3. Interrupt with no active turn. `Query.interrupt()` returns `{still_queued,
   cancelled}` passed through from the CLI's control response; promptness and
   contents when no turn runs are CLI-side. Check: call `interrupt()` between turns
   and record the latency and response. Needed by TASK-93.
4. Task notifications arriving mid-turn. The SDK has `queued_command` attachments and
   fold-in-flight handling for queued prompts, but nothing states whether a task
   notification joins the running turn or always starts a new one. Check: let a
   background agent finish during a foreground turn and inspect the transcript.
   Needed by TASK-96.3.
5. Codex cascade. SessionPlane sends `turn/interrupt` only for its own thread and turn
   (`codex.ts:324-337`), and the generated v2 schema has a separate `interruptAgent`
   collab tool (`generated/codex/v2/CollabAgentTool.ts`), which suggests children are
   interrupted explicitly rather than by cascade. The app-server behaviour, and what
   happens to a running turn after its lease closes, is not visible from the client.
   Check: interrupt a parent turn that has spawned a child agent and watch the child.
6. Stuck Sending reproduction. Section 5.2(b) traces the path from code; no test drives
   an idle foreground with a running background task through `sessions.interruptAndSend`.
   Check: that exact sequence in a real session, watching for the 20-second bound.
   Needed by TASK-93.
7. Background work the tracker has not seen. `ClaudeSdkRunner.stop()` stops only tasks
   the tracker has as running. Whether CLI exit ends work whose `task_started` had not
   arrived is unverified. Check: stop a runner immediately after a background tool
   call is issued and look for the surviving process.
8. Background Bash reporting. `TaskTracker` classifies a `task_started` without a
   subagent type (for example `task_type: 'shell'`) as a `tool-run`, and its tests
   cover that event, but nothing shows the CLI emitting it for a Bash call with
   `run_in_background` in a daemon-hosted session. Check: run such a command and look
   for `task_started`. First step of TASK-96.7.

## 8. Related tasks and designs

- TASK-94: interrupt and send cancels background agents.
- TASK-93: panel stall and interrupt and send timeout.
- TASK-46: explicit stop and restart of a session runner.
- TASK-9: editor lifetime versus agent lifetime.
- TASK-17.2.7: nested cancellation scope decision.
- [M3 detached work](m3-detached-work.md): section 2.2 (lifecycle, ownership and
  controls), section 5 (ownership and restart survival), section 19 (component
  ownership).
- [Daemon lifecycle](daemon-lifecycle.md): single-daemon ownership and restart.
- [State refresh](state-refresh.md): transcript and sidecar refresh.
- [Detached job completion delivery](detached-job-completion-delivery.md).
- [System architecture](../../basicTruths/systemArchitecture.md): composer
  interruption and queue, runner abstraction, Claude observer.
