---
id: TASK-149.3
title: Computer-use MCP server for the sandbox display
status: Done
assignee:
  - '@claude'
created_date: '2026-11-26 07:28'
updated_date: '2026-11-26 08:32'
labels: []
dependencies:
  - TASK-149.1
references:
  - _memory/knowledgeBase/designs/cloud-verification.md
parent_task_id: TASK-149
ordinal: 276152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Small MCP server run inside the sandbox giving Claude Code screenshot, click, double-click, type, key, scroll and wait on the X display; each screenshot saved with a step label.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Tools work against Xvfb via xdotool and a screenshot utility, with unit tests for argument handling
- [x] #2 Each screenshot is written to the artifact directory with a monotonically numbered step label
- [x] #3 Screenshots are scaled to fit model image limits and click coordinates map back correctly
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[a2e64c46-81e2-4890-a394-c67bac0714a8] MCP server built by Sonnet worktree subagent; branch worktree-agent-af8d179e157fea31c (7894fab, 3de95ba) merged as 8b044b0. 18 unit tests pass (pnpm test:verify-mcp); bundle builds (pnpm build:verify-mcp). Live check in a stock sandbox: orchestrator inspected 002-after-typing.png, typed command and its output appear in the clicked terminal. scroll is unit-tested only. pnpm -r test passed on main. Docs: cloud-verification.md updated. systemArchitecture.md and repoStructure.md unchanged: verify-cloud is developer tooling outside the extension/daemon architecture, and repoStructure does not enumerate root scripts/.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-26 08:08
---
executor: claude
session: a2e64c46-81e2-4890-a394-c67bac0714a8
starting: delegated to a Sonnet worktree subagent
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added a stdio computer-use MCP server (screenshot, click, type, key, scroll, move, wait) bundled to one file, with zod validation, execFile-only xdotool/ffmpeg calls, numbered artifact screenshots and coordinate mapping from scaled images. Verified by 18 unit tests and a live E2B check where a mapped click and typed text landed in a terminal.
<!-- SECTION:FINAL_SUMMARY:END -->
