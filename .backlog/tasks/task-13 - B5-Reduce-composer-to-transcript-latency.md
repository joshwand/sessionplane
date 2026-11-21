---
id: TASK-13
title: B5 Reduce composer-to-transcript latency
status: In Progress
assignee:
  - '@claude'
created_date: '2026-08-24 06:05'
updated_date: '2026-11-21 09:42'
labels:
  - unscheduled
  - composer
  - performance
dependencies: []
type: bug
ordinal: 13000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
There is noticeable lag from Enter until the composer message appears in the transcript. Measure the round trip before choosing a fix. Do not simply lower the machine-wide watcher polling default: any optimistic echo must coexist with the queue state machine and virtualized height measurement.

Need to add the pending message to the transcript view optimistically / in memory.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Enter-to-visible-message latency is measured in representative hosted and observed sessions
- [ ] #2 The chosen latency target and source of delay are documented
- [ ] #3 The fix preserves queue ordering and avoids duplicate transcript rows
- [ ] #4 Virtualized height measurement remains stable
- [ ] #5 Machine-wide watcher polling is not lowered without separate evidence and approval
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Approved decisions: the target covers the pending echo only (visible within one frame of Enter). Runner-to-disk latency is outside our control and is measured and recorded, with no target. The pending row is styled differently from a confirmed row, with no height change on swap. No pre-resume. Daemon-published pending rows for other clients are deferred to TASK-129.
Likely main cause (unmeasured): the queue clears inFlight on status running, which for Claude is set synchronously in runner.send, so the message is visible nowhere until the CLI writes JSONL and the watcher (debounce 50ms, poll fallback 5s) emits chat.append. The first send also pays ensureResumed.
1. D1: env-gated latency tracing (VSAGENT_TRACE_LATENCY) plus an optional clientMessageId threaded through ViewMessage, the sessions.send/interruptAndSend RPCs and Runner.send. No behaviour change when the flag is off.
2. D2: measure hosted Claude (idle and first-send), hosted Codex, busy/queued sends and external CLI sessions. Verify that Claude persists SDKUserMessage.uuid as the record uuid, whether Codex turn/start accepts a clientId, and which SDK option echoes user messages. Write _memory/knowledgeBase/designs/composer-latency.md with the per-hop table, the source of delay and the target.
3. D3: runner id passthrough (claude-sdk uuid, Codex clientId or turn-order mapping, server buffered/switch queues keep the id). The Claude SDK user echo is forwarded as a delivery-status event only, never as a transcript item.
4. D4: webview-owned pending rows keyed by clientMessageId, added on queue release, moved sending->delivered on the SDK echo, reconciled by exact id on append. queue.ts semantics unchanged.
5. D5: failure and stability: "Send failed" only on an actual daemon/RPC send failure; "Not confirmed" with Resend when the turn ends with no matching row. Stable virtualizer key/height across the swap, hydration while a row is pending, fallback matching.
Machine-wide observer polling stays untouched.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[48f21445-4b79-4d74-88a0-6a8fcb27b5b6] D1a merged to main (branch worktree-agent-a604ca08b2de11925: 07a4b96, d1299d8, e465353, 740a5b2). Optional clientMessageId on sessions.send/interruptAndSend and ViewMessage send/interruptAndSend; ViewMessage latencyTrace; extension E1/E2(+resumed)/E3 line with outcome ok/retried/failed; daemon D1/D2 (incl. deferred interrupt and switch-queue paths) and feed D4 (Claude: trigger source watch|poll + mtime; Codex: clientId) via packages/daemon/src/latency-trace.ts, gated on VSAGENT_TRACE_LATENCY=1. No polling/debounce values changed; id not yet passed to Runner.send (D3). Sonnet review: no flag-off behaviour change; trace-only findings fixed. Verified by orchestrator: full workspace 3143 passed / 5 skipped; after fixes daemon 1263, extension 502, transcript 215 passed. Gaps: no D2 on bufferedTurns replay after profile switch; queued-trigger source and extension failure paths untested. Next: D1b webview marks W0-W3 + clientMessageId minting.

[48f21445-4b79-4d74-88a0-6a8fcb27b5b6] D1b merged to main (branch worktree-agent-ade0471c7081f1da1: 6505700, 7045b01; written by a Sonnet subagent whose sandbox blocked backlog edits, logged here by the orchestrator). Webview mints a UUID clientMessageId per queue item (queue.ts mint) and sends it on send/interruptAndSend; host message traceConfig on ready gates the webview LatencyTracer (W0, Wq, W1, W2, W3) which posts latencyTrace with appendedItemId; failed sends discard their tracer entry. W2 correlation is first user append after release until D3. Verified by orchestrator: webview 1036 passed, extension 506 passed after build. Sonnet review open question for D3: queue sendFailed retry reuses the same clientMessageId, so the same SDKUserMessage.uuid would be resent; D2 must check how the CLI treats a repeated uuid (dedupe would make reuse desirable, rejection would require a fresh id per attempt). Not verified in a real VS Code webview yet. Next: D2 measurement run with the user.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-21: kept In Progress by owner decision. State: D1a and D1b (latency tracing, clientMessageId plumbing) merged; D2 (measure, write designs/composer-latency.md), D3 (runner id passthrough), D4 (webview pending rows) and D5 (failure handling) not started; no activity since 2026-10-26.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-24 00:22
---
executor: claude
session: 48f21445-4b79-4d74-88a0-6a8fcb27b5b6
starting: research send path and draft implementation plan (no code yet)
---
<!-- COMMENTS:END -->
