---
id: TASK-86
title: token usage display for non-active sessions
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-20 21:49'
updated_date: '2026-09-21 21:20'
labels: []
dependencies: []
references:
  - _memory/knowledgeBase/designs/session-context-rehydration.md
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
sidebar needs to show token usage for each session (ux tbd!), but most importantly for sessions that dont have an active runner, like resuming after a while, the session window doesn't show the context size anywhere. i have no way of knowing the token/cost impact of resuming a session. this figure should be displayed regardless of session status.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Session sidebar metadata displays Context plus the last known token count, or an explicit unavailable state, for active and closed sessions.
- [ ] #2 Opening a closed session restores available composer session settings and readouts without starting a runner; missing facts are not fabricated.
- [ ] #3 Known context and composer metadata survive session close and daemon restart where recoverable from provider history or vsagent persistence.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Approved UX: compact Context 42k on sidebar metadata; rehydrate available composer settings/readouts when viewing closed sessions.
2. Delegate closed-session metadata recovery and persistence to a daemon worktree; independently delegate sidebar/composer presentation to a webview worktree.
3. Review and integrate each branch, independently build/test, and reconcile canonical architecture/design documentation.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0c4e7-d094-71b2-b9d4-a2a6fc3e7860] Initial inspection: session header already renders contextUsage regardless of status; sidebar currently exposes context in tooltip only. Claude store derives bounded-tail usage; Codex catalog does not project context usage. Sidebar UX is explicitly TBD in task; awaiting confirmation of compact metadata count before implementation.

[01a0c4e7-d094-71b2-b9d4-a2a6fc3e7860] UI merged via 2086efd/8e20e8d. Chromium verified cold model/mode/context/spend hydration and unknown-session reset; narrow sidebar prompted reserving count width. Focused UI checks passed (309 webview, 22 extension tests and webview typecheck). User reported many unavailable readings: read-only live daemon census found 97 cold Codex missing and 80 Claude missing; all missing Claude files are small (60 no assistant, 20 no positive usage), so not a bounded-scan omission. Bounded usage-only tail inspection found historical last_token_usage in 96/97 missing Codex files. Canonical design now proposes a metadata-only local rollout fallback requiring approval because current design restricts recovery to app-server. Backend persistence checkpoint 6c03994/f75891c remains in task86-data; freshness/remap follow-up in progress.

[01a0c4e7-d094-71b2-b9d4-a2a6fc3e7860] Backend agent stopped at clean verified checkpoint d90c8f2 atop 6c03994/f75891c: per-field model/mode freshness, provider-ID fact/cost remap, undefined Codex context until reported, runner-identity guard on lazy usage response. Agent verified TypeScript and 71 focused tests. Parent independently reran integrated UI: 285 webview and 22 extension tests passed. Remaining: approve/reject proposed historical Codex metadata exception, review/integrate backend, complete final build/full suite and documentation reconciliation. All implementation agents stopped before requesting approval.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-21 16:59
---
executor: codex
session: 01a0c4e7-d094-71b2-b9d4-a2a6fc3e7860
starting: Inspect cold-session context recovery and sidebar presentation; define implementation scope.
---

created: 2026-09-21 17:02
---
executor: codex
session: 01a0c4e7-d094-71b2-b9d4-a2a6fc3e7860
User approved sidebar placement and added full composer rehydration when viewing closed sessions.
---
<!-- COMMENTS:END -->
