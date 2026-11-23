---
id: TASK-37
title: show session status in session tab icon
status: Done
assignee:
  - '@claude'
created_date: '2026-08-27 19:45'
updated_date: '2026-09-04 06:34'
labels: []
dependencies: []
ordinal: 5000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
icon, color
<!-- SECTION:DESCRIPTION:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Map every SessionStatus to distinct light/dark tab icon assets.
2. Set the icon from the initial session snapshot and update it on live status changes.
3. Test every status mapping and lifecycle updates.
4. Verify the SVG assets are included in the packaged extension.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[unavailable-in-codex] Subagent implemented and committed TASK-37 as c5de27f. Root reviewed status mapping, lifecycle updates, and all 12 theme-specific assets. Final branch verification: full workspace 1,951 passed / 2 skipped, build passed, and vsce listing includes every status SVG.

[unavailable-in-codex] Final branch validation also confirmed production build passed and all 12 SVGs ship in vsce output.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-04 06:21
---
session: unavailable-in-codex
starting: queued for the same isolated subagent after TASK-41
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Session tabs now show live, accessible status glyphs with light/dark colors and distinct shapes for all six statuses. Verified by lifecycle/mapping tests, full workspace suite (1,951 passed / 2 skipped), production build, and vsce asset listing. Implemented in worktree branch task-49-41-37, commit c5de27f.
<!-- SECTION:FINAL_SUMMARY:END -->
