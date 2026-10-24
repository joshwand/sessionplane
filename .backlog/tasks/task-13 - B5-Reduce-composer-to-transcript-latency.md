---
id: TASK-13
title: B5 Reduce composer-to-transcript latency
status: In Progress
assignee:
  - '@claude'
created_date: '2026-08-24 06:05'
updated_date: '2026-10-24 00:27'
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
Draft, awaiting user approval of the open decisions.
Likely main cause (unmeasured): the queue clears inFlight when the status becomes running, which for Claude happens synchronously in runner.send, so the message is visible nowhere until the CLI writes JSONL and the watcher (debounce 50ms, poll fallback 5s) emits chat.append. The first send also pays ensureResumed (runner spawn).
1. D1: env-gated latency tracing (VSAGENT_TRACE_LATENCY) plus an optional clientMessageId threaded through ViewMessage, the sessions.send/interruptAndSend RPCs and Runner.send. No behaviour change when the flag is off.
2. D2: measure hosted Claude (idle and first-send), hosted Codex, busy/queued sends and external CLI sessions. Verify that Claude persists SDKUserMessage.uuid as the record uuid and whether Codex turn/start accepts a clientId. Write _memory/knowledgeBase/designs/composer-latency.md with the per-hop table, the source of delay and the target.
3. D3: runner id passthrough (claude-sdk uuid, Codex clientId or turn-order mapping, server buffered/switch queues keep the id).
4. D4: webview-owned pending rows keyed by clientMessageId, added on queue release and reconciled by exact id on append, removed on sendFailed. queue.ts semantics unchanged.
5. D5: hardening: stable virtualizer key/height across the swap, hydration while a row is pending, the not-confirmed fallback, and fallback matching.
Optional D6: pre-resume to take the runner spawn off the first send (needs approval).
Machine-wide observer polling stays untouched.
<!-- SECTION:PLAN:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-24 00:22
---
executor: claude
session: 48f21445-4b79-4d74-88a0-6a8fcb27b5b6
starting: research send path and draft implementation plan (no code yet)
---
<!-- COMMENTS:END -->
