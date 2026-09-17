---
id: TASK-84
title: Support native `/compact` in Codex sessions
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-17 06:27'
updated_date: '2026-09-17 06:55'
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
1. Inspect existing session RPC and Codex runner lifecycle.
2. Add typed command contract and provider command discovery.
3. Route and validate compact through the attached idle Codex runner.
4. Add focused protocol, runner, RPC, and feed tests; verify and commit.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0ae0f-bafa-7fb1-97a3-f2431b0f769f] executor: codex
agent: /root/backend_resume
resuming: inspected existing isolated task-84-backend worktree; reviewing interrupted backend compact implementation and focused tests.

[01a0ae0f-bafa-7fb1-97a3-f2431b0f769f] executor: codex
agent: /root/backend_resume
checkpoint: committed typed sessions.command contract as 4b5fb58 and sent it to UI agent. Focused runner, command catalog, feed, and RPC coverage now passes (66 focused assertions); daemon RPC test required unsandboxed localhost binding. Design reviewed; parent owns main-checkout memory reconciliation.

[01a0ae0f-bafa-7fb1-97a3-f2431b0f769f] executor: codex
agent: /root/backend_resume
verified: `tsc -b packages/protocol packages/daemon` and focused Codex tests (66) pass. Added opt-in disposable-thread live compaction acceptance to codex-live.test.ts; parent will run it after integration with VSAGENT_CODEX_LIVE=1.

[01a0ae0f-bafa-7fb1-97a3-f2431b0f769f; executor codex; /root/compact_ui -> /root/ui_resume] UI/host work resumed after interruption and protocol 4b5fb58 merge. Dependency installation initially failed; restored local dependency links and disabled pnpm automatic install for verification. ccf6e24 implements exact native routing, completion, draft/attachment restoration, and boundary rendering. TypeScript webview/extension build passed; 57 focused webview and 21 host tests passed. 89637ff removes premature status-driven request unlock and adds synchronous double-submit guards; webview TypeScript and 41 focused tests passed. Parent preserved these notes via CLI while resolving the task-log-only merge conflict.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-17 06:31
---
executor: codex
session: 01a0ae0f-bafa-7fb1-97a3-f2431b0f769f
starting: native Codex compact command in isolated backend and UI worktrees
---

created: 2026-09-17 06:32
---
executor: codex
session: 01a0ae0f-bafa-7fb1-97a3-f2431b0f769f
agent: /root/compact_backend
starting: Implement backend protocol, daemon routing, and Codex runner compaction contract in isolated worktree.
---
<!-- COMMENTS:END -->
