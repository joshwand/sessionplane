---
id: TASK-57
title: Render shared per-file edit cards matching mock 13a
status: Done
assignee:
  - '@codex'
created_date: '2026-09-05 04:35'
updated_date: '2026-09-05 04:47'
labels: []
dependencies: []
type: enhancement
ordinal: 68000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Replace generic edit tool rows with one shared per-file renderer for Claude and Codex matching Alex supplied mock 13a: compact bordered headers, relative left-truncated paths, colored counts, direct hunks, and faithful new/deleted/renamed/pathless/failed states.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Claude and Codex edits use the same per-file renderer without a generic outer tool fold.
- [x] #2 Headers show relative paths preserving filenames, colored per-file counts, and only supported navigation actions.
- [x] #3 New, deleted, renamed, pathless, pending, and failed edits retain truthful state and diagnostics.
- [x] #4 Automated interaction checks and browser visual verification cover the mock layouts.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Normalize edit metadata at provider boundaries; implement a shared file card and session-root context; keep edit cards out of generic tool grouping; add adapter and DOM coverage; visually inspect a browser fixture; review, build, test, merge worktree, and clean up.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
session: Codex shared-edit renderer conversation 2026-09-04 (session ID environment variables unavailable). Starting implementation from user supplied mock; prior summary-only approach superseded.

session: Codex shared-edit renderer conversation 2026-09-04 (session ID variables unavailable). Shared DiffCard now owns the only disclosure, per-file header, counts, operation badges and capability-specific actions; EditCards normalizes compatible tool payloads and bypasses generic tool groups. Added session-root context and provider metadata for create/delete/rename; preserved Claude error text alongside rich file payloads. Focused DOM tests pass. Chromium fixture at 960px and 420px confirmed eight per-file cards, direct expansion, no nested disclosures, distinct colors and no page overflow. Visual inspection caught and fixed RTL rename reversal; full-path tail ellipsis now preserves destination filenames. Worktree /private/tmp/vsagent-shared-edits; full build/regression next.

session: Codex shared-edit renderer conversation 2026-09-04 (session ID variables unavailable). Full worktree production build passed. Standard regression passed 2063 tests (protocol45, session-view73, transcript213, daemon600, webview822, extension310); four opt-in live tests skipped. Initial full run was sandbox-blocked on localhost listen/ps; rerun with reviewed local-test permissions passed. pnpm dependency verification tried reinstalling symlinked worktree dependencies and refused safely; disabled automatic dependency verification only for worktree commands, retaining existing locked dependencies. Final Chromium 960/420px checks and inspected screenshots passed; artifacts /private/tmp/vsagent-edit-cards-wide.png and /private/tmp/vsagent-edit-cards-narrow.png. Reviewing final diff found no further scoped issues; committing implementation and merging with ancestry.

session: Codex shared-edit renderer conversation 2026-09-04 (session ID variables unavailable). Implementation d748a42 merged into main as 9e39864 with ancestry preserved. Integrated production rebuild passed. All 2063 standard tests passed in the isolated worktree; four opt-in live tests skipped. Chromium wide/narrow fixture and screenshots verified before merge. Stopped only the temporary visual-test server/Chrome; removed completed worktree and branch after clean-state/ancestry checks. Screenshots remain in /private/tmp; source and fixture remain in main history. Shared-renderer rule recorded in systemArchitecture.md.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
session: Codex shared-edit renderer conversation 2026-09-04 (session ID variables unavailable). Built the shared per-file renderer matching mock 13a for Claude and Codex: relative left-truncated filenames, colored counts, direct hunks, operation badges, failed diagnostics, and supported file actions. Edit tools bypass generic tool folds. Full build and 2063 tests pass; Chromium 960px/420px screenshots checked with no overflow or nested disclosure. Merged d748a42 via 9e39864; rebuilt shipped bundles and cleaned worktree/branch. Four opt-in live tests skipped; no Alex manual recheck claimed.
<!-- SECTION:FINAL_SUMMARY:END -->
