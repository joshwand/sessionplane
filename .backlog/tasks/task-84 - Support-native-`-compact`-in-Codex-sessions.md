---
id: TASK-84
title: Support native `/compact` in Codex sessions
status: Done
assignee:
  - '@codex'
created_date: '2026-09-17 06:27'
updated_date: '2026-09-17 07:02'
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
- [x] #1 Codex command completion offers `/compact` while unsupported Codex slash commands remain unavailable.
- [x] #2 Submitting exactly `/compact` for an idle attached Codex session invokes `thread/compact/start` for that thread and never starts an ordinary user turn.
- [x] #3 Busy or non-Codex sessions do not invoke compaction; a rejected request reports the error and restores the composer draft.
- [x] #4 Existing Codex turn events drive busy/idle state, the feed renders the authoritative compaction boundary, and focused automated coverage plus one disposable-thread live check verify the flow.
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add typed sessions.command(compact), provider-aware commands.list, runner native invocation and backend tests.
2. Wire Codex composer completion and exact-command dispatch with draft restoration and focused UI/host tests.
3. Review and integrate worktree branches; run workspace build/tests and disposable-thread live compaction.
4. Reconcile system architecture and Codex designs, record evidence and broader-suite limitations.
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

[01a0ae0f-bafa-7fb1-97a3-f2431b0f769f; executor codex; /root] Integrated both branches with ancestry preserved. Review fixes 6468f52/0083a55 protect compaction ownership through matching terminal events and preserve transport-exit errors; UI 89637ff holds request lock until explicit acknowledgement/refusal. Parent independently built backend and integrated workspace successfully. Disposable live test on installed Codex 0.153.4 passed (18.42s): native compaction settled idle, emitted authoritative contextCompaction boundary, preserved token accounting, and created no /compact user turn. Local pnpm automatic reinstall was bypassed with --config.verify-deps-before-run=false; source/dependency declarations unchanged.

[01a0ae0f-bafa-7fb1-97a3-f2431b0f769f; executor codex; /root] Final parent verification: integrated workspace build passed. Protocol 49, session-view 73, transcript 213, webview 867, daemon 973, extension 377 tests passed across completed runs (2552 total); 5 opt-in daemon tests skipped. Six broader-suite failures remain: 2 sidebar clock cases reproduced without TASK84 UI, 2 detached-job timeout cases, built-job lifecycle unknown-vs-terminal assertion, and a provider-fallback timeout. A clean pre-TASK84 b1b79ce baseline reproduced provider-fallback never-settled failures (27 passed/2 failed; specific case varied). Initial unconstrained daemon run had more timeouts; two-worker run reduced them. Extension localhost EPERM failures passed after permitted unsandboxed rerun. All TASK84-focused tests passed. Logs: /private/tmp/task-84-build.log, task-84-tests.log, task-84-daemon-limited.log, task-84-extension-tests.log; live result recorded above. Broader job defects are outside this task and were not silently modified.

[01a0ae0f-bafa-7fb1-97a3-f2431b0f769f; executor codex; /root] Documentation reconciled on main: systemArchitecture.md describes command routing/runner ownership; codex-compact-command.md is Implemented and distinguishes request acceptance from terminal lifecycle errors; codex-parity.md and designs/README.md advertise/link native compact. Other basic truths need no change because package ownership, persistence and provider scope are unchanged. Implementation worktrees and branches removed after clean-state and ancestry checks; unrelated user changes preserved.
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

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0ae0f-bafa-7fb1-97a3-f2431b0f769f] Implemented and merged native Codex /compact completion and typed dispatch, idle/attached validation, exact rejected-draft restoration, and authoritative boundary rendering. Workspace build, all scoped tests and disposable Codex 0.153.4 live compaction passed. Broader suite retains six sidebar/job/fallback failures documented in notes. Architecture and Codex designs reconciled; merged worktrees cleaned.
<!-- SECTION:FINAL_SUMMARY:END -->
