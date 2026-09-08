---
id: TASK-60
title: Consolidate shared agent workflows
status: Done
assignee:
  - '@codex'
created_date: '2026-09-05 04:42'
updated_date: '2026-09-05 04:45'
labels: []
dependencies: []
type: docs
ordinal: 72000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Make AGENTS.md the shared workflow source imported by CLAUDE.md, preserving existing agreements and adapting executor-specific model, delegation, and session logging details.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 CLAUDE.md points to AGENTS.md without duplicating workflows
- [x] #2 Shared instructions retain shell, delegation, integration, testing, memory, and Backlog workflows
- [x] #3 Claude and Codex model selection, tool differences, and task provenance are explicit
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Preserve shared workflows in AGENTS.md; import from CLAUDE.md; adapt executor-specific guidance; verify coverage and finalize.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a06fdd-c512-7571-b492-aeb1b8141675] Consolidated the union of both instruction files in AGENTS.md; CLAUDE.md imports it. Preserved shared workflows and adapted model selection, tool isolation/background behavior, shell cwd, quota guidance, and session provenance. Backlog.md is the current queue. Reviewed source coverage; automated checks confirmed the one-way import and unique workflow sections; executed logging examples against a zsh stub to verify executor/session arguments. git diff --check passed. Documentation-only change; application tests not run.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-05 04:44
---
session: 01a06fdd-c512-7571-b492-aeb1b8141675
executor: codex
starting: Consolidate both instruction files and adapt executor-specific details.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a06fdd-c512-7571-b492-aeb1b8141675] AGENTS.md is the canonical shared workflow source and CLAUDE.md imports it. Claude keeps role-based model choices; Codex inherits configured models absent explicit role mappings. Verified workflow coverage, import structure, shell logging examples, and diff whitespace.
<!-- SECTION:FINAL_SUMMARY:END -->
