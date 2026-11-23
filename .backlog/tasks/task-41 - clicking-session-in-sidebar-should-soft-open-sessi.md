---
id: TASK-41
title: clicking session in sidebar should *soft-open* session
status: Done
assignee:
  - '@codex'
created_date: '2026-08-28 00:34'
updated_date: '2026-09-06 18:34'
labels:
  - sidebar
  - ux
dependencies: []
ordinal: 1000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
(like vscode file explorer behavior)
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Single-click opens a native preview tab with italic title when VS Code preview editors are enabled.
- [x] #2 Double-clicking a session row keeps that tab open when another session is clicked.
- [x] #3 Typing in the composer promotes the preview tab to a normal tab without interrupting input.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Replace synthetic soft-panel tracking with native custom-editor preview tabs. 2. Route sidebar double-clicks to durable opens, ignoring embedded row controls. 3. Verify preview/promotion lifecycle in a real isolated VS Code host plus focused and workspace tests.

4. Promote the session preview on first composer input without moving focus; verify routing and native editor behavior.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[unavailable-in-codex] Subagent implemented and committed TASK-41 as c7976d6. Root reviewed the message contract, routing, and panel lifecycle diff; git diff --check passes. Design constraint: VS Code exposes no native WebviewPanel preview/pinned API, so the implementation provides one replaceable sidebar-click slot without synthetic double-click pinning.

[unavailable-in-codex] Final branch validation passed: full workspace 1,951 tests passed / 2 live tests skipped; production build passed.

[01a07028-6669-7982-a7ea-625789b58b78] Root cause: prior completion was recorded without integration; main lacked all TASK-41 code. Cherry-picked source c7976d6509d6df60c6d6becfb069d8145483574f as c08dd24 because task-49-41-37 also contains unrelated TASK-49 and TASK-37 commits. Preserved newer Codex/session-root bookkeeping when resolving two conflicts. Focused extension tests: 78 passed. Production build passed. Initial full suite was blocked by sandbox process/socket permissions; rerunning with escalation. Source worktree retained because other commits remain unintegrated.

[01a07028-6669-7982-a7ea-625789b58b78] Integrated-tree verification: full workspace suite 2,070 passed / 4 skipped; production build passed; git diff --check passed. Awaiting live verification after loading the rebuilt extension; user asked whether installed extension or Development Host so activation instructions can match their setup.

[01a07028-6669-7982-a7ea-625789b58b78] Replaced synthetic softSessionId disposal with a CustomReadonlyEditorProvider over virtual vsagent-session URIs and vscode.openWith preview options. Native VS Code now owns italic preview styling, per-group replacement, and keep-open promotion. Sidebar double-click sends durable open; embedded buttons are ignored. Soft opens preserve sidebar focus so the second click can land. Open requests serialize to handle cold rapid double-clicks. Verified isolated real VS Code host with CDP computed font styles (italic before promotion, normal after), replacement, durable re-selection, and rapid double-click sequence. Sidebar DOM tests cover double-click routing. Full workspace: 2,078 passed / 4 skipped (peer daemon tests increased count by 7); production dependency builds passed and extension build passed after correcting the test helper ws import. A redundant sandboxed extension run was stopped because daemon-client-skew needs sockets; the complete escalated suite passed.

[01a07028-6669-7982-a7ea-625789b58b78] First composer edit now emits keepOpen once; host promotes the native preview with preserveFocus true. Focus alone does not promote. Verified composer and host routing tests, isolated native VS Code promotion and persistence while browsing, production build, full workspace suite (2,080 passed / 4 skipped), and git diff --check. User approved commit.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-04 06:21
---
session: unavailable-in-codex
starting: queued for the same isolated subagent after TASK-49
---

created: 2026-09-05 06:02
---
executor: codex
session: 01a07028-6669-7982-a7ea-625789b58b78
starting: Investigate failed soft-open; commit c7976d6 exists only on unmerged task-49-41-37 branch. Working directory: /Users/dev/work/vsagent
---

created: 2026-09-05 06:10
---
executor: codex; session: 01a07028-6669-7982-a7ea-625789b58b78; starting: User requires italic preview titles and double-click durable opening.
---

created: 2026-09-05 08:11
---
executor: codex; session: 01a07028-6669-7982-a7ea-625789b58b78; starting: Promote preview tab on first composer edit, preserving typing focus.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a07028-6669-7982-a7ea-625789b58b78] Native preview chat tabs now show italic titles on single-click; sidebar double-click keeps the same tab open with a normal title. Verified real VS Code font styles, replacement and promotion lifecycle, rapid-click ordering, sidebar DOM routing, full workspace tests (2,078 passed / 4 skipped), and production build.

[01a07028-6669-7982-a7ea-625789b58b78] Typing now promotes the preview automatically without moving input focus. Native VS Code verification and full suite passed (2,080 tests / 4 skipped); build passed.
<!-- SECTION:FINAL_SUMMARY:END -->
