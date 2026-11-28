---
id: TASK-17.7
title: Stop counting finished background agents as current work in the dock header
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-28T08:56:09Z'
updated_date: '2026-11-28T09:12:54Z'
labels:
  - m3
  - detached
dependencies: []
parent_task_id: TASK-17
type: bug
ordinal: 291152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
With task-tree inspection on by default (TASK-17.6), the background-work dock header reads "1 agent · 0 jobs · quiet" after the only background subagent has exited. selectBackgroundWork in packages/webview/src/work-projection.ts keeps every background subagent and tool run regardless of state, and BackgroundWorkDock.tsx shows agents.length as the header count and keeps the dock visible while it is non-zero. The status word changes to quiet, but the count reads as live work, so users think an agent is still running. Dock spec: _memory/knowledgeBase/designs/m3-detached-work.md section 10.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Finished background agents (any non-running state) are not counted in or shown as rows in the background-work dock
- [ ] #2 With no running background agents and no jobs, the dock is hidden, apart from the existing retainEmpty focus-restoration case
- [ ] #3 Running background agents are still counted and listed; finished agents stay reachable from the sidebar task tree
- [ ] #4 Composer chip counts and job counts are unchanged
- [ ] #5 Webview tests cover running-only, finished-only, and mixed background agents
- [ ] #6 Design doc section 10 describes the resulting dock behavior
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. selectBackgroundWork: keep only running agent nodes.
2. BackgroundWorkDock: header/rows follow; check retainEmpty.
3. Check other consumers of agents.
4. Tests: running-only, finished-only, mixed.
5. Update design doc section 10; review systemArchitecture.md.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[8397308f-1c2a-42fd-b874-f3d280d2385e] agent-a40a08d91ccd4400e (claude) picked up; fast-forwarded worktree to main.

[8397308f-1c2a-42fd-b874-f3d280d2385e] agent-a40a08d91ccd4400e: selectBackgroundWork now keeps only running background agents (work-projection.ts); dock follows; selectWorkSummary uses only job fields from the selection, so composer/job counts unchanged. Tests: 17 dock tests incl. running-only/finished-only/mixed/focus-restore. Before fix (src reverted) 4 of the new dock tests fail (e.g. mixed: header not '1 agent 1 job'); after, 62 files / 1195 tests pass; webview build (tsc + vite) ok. Evidence (untracked): /Users/josh/Dropbox/documents/_code/vsagent/.claude/worktrees/agent-a40a08d91ccd4400e/evidence/task-17.7/before.txt and after-full.txt. No screenshots: a visual fixture exists (packages/webview/test/background-work-dock.visual.tsx) but was not run. Docs: design doc section 10 updated; systemArchitecture.md one phrase updated (running tasks). Note: fresh worktrees need 'pnpm -r --filter @vsagent/webview^... build' before webview tests resolve workspace packages.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-28T08:57:28Z

---

executor: claude
session: 8397308f-1c2a-42fd-b874-f3d280d2385e
User decision: drop finished background agents from the dock entirely (option c); transcripts remain reachable from the sidebar task tree. Leave queued; do not start implementation yet.

---

created: 2026-11-28T09:09:55Z

---

executor: claude
session: 8397308f-1c2a-42fd-b874-f3d280d2385e
starting: delegating implementation to a Sonnet worktree agent

---
<!-- COMMENTS:END -->
