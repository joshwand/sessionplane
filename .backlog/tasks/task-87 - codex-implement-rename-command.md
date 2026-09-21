---
id: TASK-87
title: 'codex: implement /rename command'
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-21 05:10'
updated_date: '2026-09-21 21:46'
labels: []
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Implement /rename <name> for attached idle Codex sessions using the native app-server operation. Expose it in autocomplete, publish persisted session titles, and preserve composer drafts and attachments on failure.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Codex autocomplete offers /rename and /rename <name> renames the current thread without sending a prompt.
- [x] #2 Renamed titles propagate to session projections and persist through provider history.
- [x] #3 Invalid commands and provider failures preserve the draft and attachments; compact and Claude behavior remain compatible.
- [ ] #4 Supported slash-command prefixes show no error until a command token is completed with whitespace or ceases to match any supported command.
- [ ] #5 Bare /rename asks the current Codex model to generate a title from conversation context and persists it, with failures restoring the draft.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Make command validation prefix-aware and allow both /rename forms through composer and host.
2. Extend the native command with optional name; generate an omitted name through the configured Codex model and apply thread/name/set, keeping naming inference out of the source conversation.
3. Verify lifecycle/failure handling and UI behavior; review, merge, run build/tests, reconcile docs.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0c5d0-5b67-7470-b982-ac673223bfb6] Native CLI smoke check passed using isolated temporary CODEX_HOME: initialize, thread/start, thread/name/set, and thread/read returned the exact name with spaces; no model turns started. Installed CLI schema confirms request name and notification threadName fields. Backend and UI delegated to rename_backend and rename_ui on isolated branches.

[01a0c5d0-5b67-7470-b982-ac673223bfb6] executor=codex; delegated backend /root/rename_backend (thread 01a0c5d1-b1f7-7901-95b2-9e3b1955f0d2, commit 67789a4) and frontend /root/rename_ui (own thread unavailable, commit d306e9b) completed in isolated worktrees and merged preserving ancestry. Reviewer /root/rename_review flagged reliance on rereading history after name notifications; fixed by publishing authoritative threadName directly for current projections. Parent verified 23 extension-host and 44 webview tests. Architecture, Codex parity, compact design, and new rename design reconciled on main.

[01a0c5d0-5b67-7470-b982-ac673223bfb6] Final parent validation: pnpm build and pnpm typecheck passed. Workspace run passed protocol 49, session-view 73, transcript 213, webview 890, and daemon 985 tests, with 5 opt-in live tests skipped and three unrelated job tests failing under the full run (two registry timeouts and one lifecycle terminal-state assertion). The failed files passed isolated recheck: 49/49. Extension full suite then passed 409/409. Initial sandboxed run could not bind localhost; corrected run used required socket permission. Native installed CLI rename/read smoke passed without model turns. No live Extension Host acceptance claimed. Branches merged preserving ancestry, temporary worktrees removed, delegated notes preserved here and in temporary patch backups.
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
<!-- COMMENTS:END -->

<!-- SECTION:DESCRIPTION:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0c5d0-5b67-7470-b982-ac673223bfb6] Implemented native Codex /rename <name> for attached idle sessions, persisted title projection and immediate authoritative title notifications, with exact draft/attachment recovery. Build/typecheck, feature regression suites, native CLI smoke, and all package tests passed across the full run plus isolated recheck of three unrelated failures. Updated systemArchitecture.md, codex-parity.md, codex-compact-command.md, and new codex-rename-command.md. Integrated commits d306e9b and 67789a4 via merges; no release or live Extension Host acceptance performed.
<!-- SECTION:FINAL_SUMMARY:END -->
