---
id: TASK-98
title: >-
  Composer agents disclosure lists only active agents, with closed ones
  collapsed
status: Done
assignee:
  - '@claude'
created_date: '2026-09-28 17:45'
updated_date: '2026-11-21 03:38'
labels:
  - bug
  - webview
dependencies: []
ordinal: 206152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In an idle session the composer chip 'Agents · N active in this session' counts only running tasks, but expanding it lists every subagent the session ever ran (ComposerWorkSummary.tsx sessionAgents(), ~lines 62-69, has no state filter; the label uses summary.activeTaskCount). Observed on session f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05: '2 active' expanded to ~25 mostly-closed rows. Decision (user, d0516402-3756-4f0b-8e49-57b1e704c6f1): show active agents plus any that settle while the disclosure is open; put the rest behind a 'show N closed' control.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Expanded list shows running agents and ones that settled while the disclosure was open this UI session
- [x] #2 Other closed agents are hidden behind a 'show N closed' control that expands them
- [x] #3 Chip count and visible active rows agree
- [x] #4 Webview tests cover active-only, settled-while-open, and show-closed expansion
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Read ComposerWorkSummary.tsx and composer-work-summary.test.tsx. 2. Track agent ids seen while disclosure open (ref/state) to partition running+settled-while-open vs closed. 3. Add show-N-closed control. 4. Add/update tests: active-only, settled-while-open, show-closed expansion. 5. Run narrow vitest, then full webview test + typecheck/build. 6. Report on _memory design reconciliation (no edits in worktree).
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[d0516402-3756-4f0b-8e49-57b1e704c6f1 / claude worktree agent agent-abbedb205fc97deb3] Implemented on branch task-98-composer-agents-disclosure (commits b6cbdb2, 185d721). ComposerWorkSummary.tsx: fallbackAgents now split into visibleFallbackAgents (state==running or previously seen running while the disclosure was open this UI session, tracked via watchedAgentIds state reset on sessionKey change) and closedFallbackAgents (shown behind a new 'Show N closed' control, showClosedAgents state). Extracted SessionAgentRow to avoid duplicating row markup. Added test 'hides closed agents behind a show-closed control and keeps settled-while-watched rows visible' to composer-work-summary.test.tsx; kept the existing settled-while-open retention test passing unchanged. Verified: narrow vitest file 10/10 passed; pnpm --filter @vsagent/webview test 47 files / 909 tests passed; pnpm --filter @vsagent/webview build (tsc --noEmit + vite build) passed after fixing an exactOptionalPropertyTypes mismatch on SessionAgentRow's onInspectSessionTask prop. Did not run pnpm -r test workspace-wide (not requested; ran the webview-scoped equivalents instead). Memory: checked _memory/knowledgeBase/designs (no file describes ComposerWorkSummary's session-agent disclosure specifically) and _memory/basicTruths/systemArchitecture.md line ~105-113 ('Shared work UI'), which already describes the composer's scoped agent count and expandable agent details generically and remains accurate after this filtering change (it does not claim the list shows every historical agent). No design/architecture edit made; none appears needed. Task left In Progress per instructions; not moved to Done.

[d0516402-3756-4f0b-8e49-57b1e704c6f1] Adversarial review (Sonnet) found no defects; merged to main as 1fe5815. Orchestrator reran composer-work-summary.test.tsx (10/10) and webview build (ok). Note: an agent watched while running keeps showing after it settles with the disclosure closed; accepted as intended. Live VS Code check pending.

[d0516402-3756-4f0b-8e49-57b1e704c6f1] Docs: systemArchitecture.md 'Shared work UI' already describes the scoped agent count and expandable details generally; no architecture or design update needed.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-20: confirmed 1fe5815 on main. Owner confirmed it works in VS Code; ACs ticked. Docs: systemArchitecture.md 'Shared work UI' already covers the scoped agent count; no design update needed.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-28 17:46
---
executor: claude / session: d0516402-3756-4f0b-8e49-57b1e704c6f1 (worktree agent agent-abbedb205fc97deb3) / starting: implement running+settled-while-open agent list with show-N-closed control in ComposerWorkSummary.tsx
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Composer Agents disclosure lists running agents plus ones that settled while it was open, with the rest behind a 'Show N closed' control. Merged as 1fe5815; composer-work-summary tests pass, webview build ok, adversarial review clean. Confirmed by the owner in VS Code.
<!-- SECTION:FINAL_SUMMARY:END -->
