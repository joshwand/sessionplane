---
id: TASK-62
title: Restore permission state and approval cards on session reopen
status: Done
assignee:
  - '@codex'
created_date: '2026-09-05 08:18'
updated_date: '2026-09-05 08:45'
labels: []
dependencies: []
type: bug
ordinal: 75000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Session 01a07028-6669-7982-a7ea-625789b58b78 lost Auto on cold resume, and remained needs-input after closing its window because permission requests are not replayed.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Reopening or reconnecting replays unresolved permission requests with original payloads; resolved requests are not replayed
- [x] #2 Codex resume without a permission override preserves effective settings for subsequent turns
- [x] #3 Active-turn permission policy limitations are disclosed
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Retain full permission requests and replay on subscribe with regression coverage. 2. Preserve effective Codex resume policies and explain next-turn changes. 3. Focused tests, build, full suite, and live recovery verification.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a070a1-f55d-7db1-9e29-d81122481028] Live recovery: targeted sessions.interrupt succeeded; read-only follow-up confirmed session 01a07028-6669-7982-a7ea-625789b58b78 idle with auto selected. Daemon now retains complete approval payloads and replays on subscribe. Codex cold resume omits unrequested overrides and retains effective response policies including custom sandbox roots/network; running-turn notices explain next-turn boundary. Focused regressions: 59 passed. Build passed. Workspace suite: 2085 passed, 4 opt-in live tests skipped. Existing unrelated work preserved. Built fixes require the daemon to restart; the currently running daemon was not restarted.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-05 08:19
---
executor: codex
session: 01a070a1-f55d-7db1-9e29-d81122481028
starting: Fix approval replay and cold resume policies in main checkout /Users/dev/work/vsagent; live stuck turn interrupted successfully.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a070a1-f55d-7db1-9e29-d81122481028] Restored pending approval replay on reopen/reconnect, preserved effective Codex resume permissions, and disclosed active-turn mode boundaries. Verified RPC replay/resolution and Codex policy regressions, full build, and 2085 workspace tests. Recovered reported session to idle/Auto by interrupting only its waiting turn.
<!-- SECTION:FINAL_SUMMARY:END -->
