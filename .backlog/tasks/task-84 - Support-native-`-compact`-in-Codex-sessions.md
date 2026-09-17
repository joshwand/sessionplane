---
id: TASK-84
title: Support native `/compact` in Codex sessions
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-17 06:27'
updated_date: '2026-09-17 06:54'
labels: []
dependencies: []
references:
  - _memory/knowledgeBase/designs/codex-parity.md
documentation:
  - _memory/knowledgeBase/designs/codex-compact-command.md
priority: medium
type: feature
ordinal: 183152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Users can explicitly compact an attached Codex conversation from the vsagent composer. The command must use the Codex app-server native compaction operation, preserve provider-authoritative history and context accounting, and never send `/compact` as ordinary model input.

The complete proposed behavior, ownership boundaries, compatibility rules, and verification scope are defined in the linked design.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Codex command completion offers `/compact` while unsupported Codex slash commands remain unavailable.
- [ ] #2 Submitting exactly `/compact` for an idle attached Codex session invokes `thread/compact/start` for that thread and never starts an ordinary user turn.
- [ ] #3 Busy or non-Codex sessions do not invoke compaction; a rejected request reports the error and restores the composer draft.
- [ ] #4 Existing Codex turn events drive busy/idle state, the feed renders the authoritative compaction boundary, and focused automated coverage plus one disposable-thread live check verify the flow.
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add typed sessions.command(compact), provider-aware commands.list, runner native invocation and backend tests.
2. Wire Codex composer completion and exact-command dispatch with draft restoration and focused UI/host tests.
3. Review, integrate, run build/full suite and disposable-thread live compaction check.
4. Reconcile architecture and Codex designs; record evidence and finish TASK-84.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0ae0f-bafa-7fb1-97a3-f2431b0f769f; /root/compact_ui] UI/host increment started in task-84-ui worktree: inspect composer, bridge, panel routing, and focused tests; awaiting typed backend RPC contract.

[01a0ae0f-bafa-7fb1-97a3-f2431b0f769f; /root/ui_resume] Resumed UI/host increment after merging typed protocol contract 4b5fb58. Added exact native-command dispatch, immediate one-shot protection, host slash/malformed-command guards, draft/attachment restoration and compaction-boundary coverage. Focused test execution remains blocked by incomplete worktree dependency links (pnpm refuses the copied modules layout; direct vitest target is absent). Documentation reconciliation is owned by the integration parent; no memory edit in this worktree.

[01a0ae0f-bafa-7fb1-97a3-f2431b0f769f; /root/ui_resume] Verified UI/host increment: `node node_modules/typescript/bin/tsc -b packages/webview packages/extension`; focused webview tests (blocks, Codex honesty, attachment restoration): 57 passed; extension host capability tests: 21 passed. UI branch now has a reviewable checkpoint. Memory/design reconciliation remains the integration parent's main-checkout responsibility.

[01a0ae0f-bafa-7fb1-97a3-f2431b0f769f; /root/ui_resume] Follow-up UI lock correction: only explicit commandAccepted/commandFailed unlocks native compaction; removed status-transition unlock, added synchronous command/interrupt guards. Verified `tsc -b packages/webview` and focused Codex composer + attachment tests (41 passed).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-17 06:31
---
executor: codex
session: 01a0ae0f-bafa-7fb1-97a3-f2431b0f769f
starting: native Codex compact command in isolated backend and UI worktrees
---
<!-- COMMENTS:END -->
