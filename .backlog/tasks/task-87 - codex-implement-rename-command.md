---
id: TASK-87
title: 'codex: implement /rename command'
status: Done
assignee:
  - '@codex'
created_date: '2026-09-21 05:10'
updated_date: '2026-09-21 23:02'
labels: []
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Support explicit and model-generated Codex session names. Slash-command prefixes stay quiet until the token is completed with whitespace or no longer matches a supported command. /rename <name> sets that name; bare /rename generates a name from the conversation through the current Codex model.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Codex autocomplete offers /rename and /rename <name> renames the current thread without sending a prompt.
- [x] #2 Renamed titles propagate to session projections and persist through provider history.
- [x] #3 Invalid commands and provider failures preserve the draft and attachments; compact and Claude behavior remain compatible.
- [x] #4 Supported slash-command prefixes show no error until a command token is completed with whitespace or ceases to match any supported command.
- [x] #5 Bare /rename asks the current Codex model to generate a title from conversation context and persists it, with failures restoring the draft.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Make command validation prefix-aware and allow both /rename forms through composer and host.
2. Extend the native command with optional name; generate an omitted name through an ephemeral Codex fork using the current model and apply thread/name/set.
3. Verify cancellation and failure handling, review and merge isolated branches, run build/tests, and reconcile docs.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0c5d0-5b67-7470-b982-ac673223bfb6] Native CLI smoke check passed using isolated temporary CODEX_HOME: initialize, thread/start, thread/name/set, and thread/read returned the exact name with spaces; no model turns started. Installed CLI schema confirms request name and notification threadName fields. Backend and UI delegated to rename_backend and rename_ui on isolated branches.

[01a0c5d0-5b67-7470-b982-ac673223bfb6] executor=codex; delegated backend /root/rename_backend (thread 01a0c5d1-b1f7-7901-95b2-9e3b1955f0d2, commit 67789a4) and frontend /root/rename_ui (own thread unavailable, commit d306e9b) completed in isolated worktrees and merged preserving ancestry. Reviewer /root/rename_review flagged reliance on rereading history after name notifications; fixed by publishing authoritative threadName directly for current projections. Parent verified 23 extension-host and 44 webview tests. Architecture, Codex parity, compact design, and new rename design reconciled on main.

[01a0c5d0-5b67-7470-b982-ac673223bfb6] Final parent validation: pnpm build and pnpm typecheck passed. Workspace run passed protocol 49, session-view 73, transcript 213, webview 890, and daemon 985 tests, with 5 opt-in live tests skipped and three unrelated job tests failing under the full run (two registry timeouts and one lifecycle terminal-state assertion). The failed files passed isolated recheck: 49/49. Extension full suite then passed 409/409. Initial sandboxed run could not bind localhost; corrected run used required socket permission. Native installed CLI rename/read smoke passed without model turns. No live Extension Host acceptance claimed. Branches merged preserving ancestry, temporary worktrees removed, delegated notes preserved here and in temporary patch backups.

[] /root/rename_generation checkpoint 3a449da: optional rename contract; explicit native rename retained; bare/blank rename uses an ephemeral read-only fork and schema-constrained turn with helper event/request fencing, 90s shared abort deadline, cancellation cleanup and no source turn. Added runner/RPC regression coverage. Isolated worktree has no dependency install and registry DNS is unavailable, so Vitest/typecheck could not run here; git diff --check passed. Memory unchanged by delegation; parent will reconcile.

[] /root/rename_generation lifecycle increment c444c3e: checks cancellation after fork resolution, blank title rejection, pending-fork 90s timeout and late cleanup, prompt interrupt/stop/disconnect, and source send/compact/rename exclusion. Direct worktree Vitest remains blocked because its package resolution lacks vitest despite symlinked root dependencies; no network install attempted. Parent reports focused tests and real-model smoke passing from integrated 3a449da. Memory unchanged by delegation; parent reconciles.

[01a0c5d0-5b67-7470-b982-ac673223bfb6] Corrections integrated: /root/rename_corrections_ui b7a992b implements quiet unsendable prefixes and optional-name host routing. /root/rename_generation 3a449da, c444c3e, 032f7e2 adds structured naming in ephemeral Codex forks, source reservation, 90s operation deadline, cancellation/late-response cleanup and tests; reviewer /root/rename_review completed read-only review. Parent focused runner/RPC run passed 60/60 after fixing timeout-test rejection handler ordering. Real-model smoke generated 'Rainfall and Temperature Weather Widget' from injected conversation context, used one helper model turn and zero source model turns, and confirmed helper absent from stored listings. Build/typecheck passed before final cancellation guards; final full verification follows.

[01a0c5d0-5b67-7470-b982-ac673223bfb6] Final corrections verification passed: pnpm build, pnpm typecheck, and pnpm -r test (2,634 passed, 5 opt-in live tests skipped). Native real-model naming smoke also passed; this is separate from live Extension Host acceptance. Integrated UI wording followup f566b12. All TASK-87 branches merged preserving ancestry and worktrees removed. Reconciled systemArchitecture.md, codex-rename-command.md, codex-compact-command.md, and codex-parity.md. Delegated notes above with empty session brackets belong to this parent session; executor codex, agents rename_generation and rename_corrections_ui, own thread IDs unavailable.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-21 21:13
---
executor: codex
session: 01a0c5d0-5b67-7470-b982-ac673223bfb6
starting: Implement native Codex /rename through the existing command path.
---

created: 2026-09-21 21:46
---
executor: codex; session: 01a0c5d0-5b67-7470-b982-ac673223bfb6; restarting: user requests quiet supported command prefixes and model-generated names for bare /rename.
---

created: 2026-09-21 21:47
---
executor: codex
session: 01a0c5d0-5b67-7470-b982-ac673223bfb6
agent: /root/rename_generation
starting: implement optional generated Codex rename backend in isolated task87 worktree
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0c5d0-5b67-7470-b982-ac673223bfb6] Implemented both requested corrections: supported command prefixes stay quiet until whitespace or mismatch; bare /rename generates a context-based title with the current Codex model in an ephemeral fork, then persists it on the original thread. Explicit names still use direct metadata updates. Timeout/cancellation and draft recovery are covered. Build/typecheck and full workspace suite passed (2,634 tests; 5 opt-in tests skipped); a real-model smoke produced a context-appropriate title with one temporary model turn and zero source model turns. Architecture and command/parity designs reconciled. All changes merged to main; no release performed.
<!-- SECTION:FINAL_SUMMARY:END -->

<!-- SECTION:DESCRIPTION:END -->
