---
id: TASK-83
title: Expand current-session agents from the composer summary
status: Done
assignee:
  - '@codex'
created_date: '2026-09-17 05:51'
updated_date: '2026-09-17 06:01'
labels: []
dependencies: []
type: bug
ordinal: 181152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Current Codex subagents appear as Agents · 1 active in this session, but the chip is noninteractive because optional task-tree inspection is unavailable. Expose the known current-session agent details from this summary.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Current-session agent chip expands accessible details without optional detached-task infrastructure
- [x] #2 Rows show reported agent identity, state and available progress; inspection uses supported provider routes without invented controls
- [x] #3 App regression covers expansion and live task updates; existing background dock behavior remains intact
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Inspect existing delegation routes; implement a scoped expandable session-agent view; verify UI regressions and workspace checks; reconcile canonical design and architecture.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0a1a6-448e-77d3-ba37-70bd68eb0899] executor codex; starting user-reported unexpandable Codex agent summary fix.

[01a0a1a6-448e-77d3-ba37-70bd68eb0899] Implementer /root/agent_details, executor codex, checkpoint 0c51a3c on fix/agent-summary-details. Root reviewed disclosure/provider routes and independently passed composer tests (9) and webview typecheck. Other-package verification passed: protocol 49 + type tests, session-view 73, transcript 213, extension 375, daemon 944 + 4 skipped. Localhost-dependent suites required sandbox escalation. Final session-switch reset adjustment and full webview/build checks pending.

[01a0a1a6-448e-77d3-ba37-70bd68eb0899] Integrated 0c51a3c and 0a9f969 with ancestry-preserving merge. Parent independently verified final composer DOM regression (9 tests), full webview suite (863), workspace build and all other packages (1654 passed, 4 skipped), plus protocol type tests. The initial webview run overlapped the final reset edit; rerun on integrated main passed all 863. No tests removed. Root reconciled _memory/basicTruths/systemArchitecture.md, _memory/knowledgeBase/designs/m3-detached-work.md and session-view-visual-spec.md against integrated behavior. Repo structure and other basic truths unchanged. Completed worktree and branch removed; installed extension unchanged.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0a1a6-448e-77d3-ba37-70bd68eb0899] Current-session Agents summary now expands labels, state and reported progress, with supported Codex child-conversation and Claude sidecar inspection. Open details retain completed results and reset on session change. Parent verification: workspace build, 2517 tests passed and 4 skipped, protocol type tests passed. Canonical architecture and designs reconciled on main.
<!-- SECTION:FINAL_SUMMARY:END -->
