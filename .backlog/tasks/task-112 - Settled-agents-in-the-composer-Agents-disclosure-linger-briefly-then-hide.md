---
id: TASK-112
title: 'Settled agents in the composer Agents disclosure linger briefly, then hide'
status: Done
assignee:
  - '@claude'
created_date: '2026-10-02 02:17'
updated_date: '2026-11-21 02:19'
labels:
  - bug
  - webview
dependencies: []
type: bug
ordinal: 219152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up to TASK-98. In ComposerWorkSummary.tsx, watchedAgentIds (agents seen running while the 'Agents · N active in this session' disclosure is open) only ever grows; collapsing the disclosure does not clear it. Settled subagents and tool runs accumulate for the rest of the UI session and eventually fill the screen. Decision (user, session fc72f19a-e4d2-4d59-b579-113f28f24cc7): a row that settles while watched stays visible for a short grace period, then moves behind 'Show N closed'; collapsing the disclosure clears all lingering rows.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A row that settles while the disclosure is open stays visible for a named-constant grace period, then moves behind 'Show N closed'
- [x] #2 Collapsing and re-expanding the disclosure shows only running rows plus the show-closed control
- [x] #3 Rows that are still running are never hidden
- [x] #4 Webview tests cover grace-period expiry (fake timers) and collapse reset
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[fc72f19a-e4d2-4d59-b579-113f28f24cc7] Sonnet worktree agent implemented in cee065c (SETTLED_AGENT_GRACE_MS=30s expiry via settledAt map + single re-arming timer; chip collapse clears watched/settled/showClosed state; 3 new fake-timer tests). Orchestrator verified: composer-work-summary.test.tsx 15/15, full webview suite 48 files / 926 tests, webview build ok. Sonnet adversarial review found no defects (noted the running-row test is weak). Merged to main as b2fcd0d. Docs: systemArchitecture.md Shared work UI stays accurate (does not describe row retention); no design file covers this disclosure. Live VS Code check pending.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-20: confirmed b2fcd0d on main. Owner confirmed live behavior; ACs ticked. Docs: no update needed (systemArchitecture.md does not describe row retention; no design covers the disclosure).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-02 02:17
---
executor: claude
session: fc72f19a-e4d2-4d59-b579-113f28f24cc7
starting: delegate grace-period + collapse-reset fix in ComposerWorkSummary.tsx to a Sonnet worktree agent
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Rows that settle while the composer Agents disclosure is open stay for SETTLED_AGENT_GRACE_MS (30s), then move behind 'Show N closed'; collapsing clears watched/settled state; running rows never hide. Merged as b2fcd0d; composer-work-summary 15/15, webview 926 pass, build ok. Confirmed by the owner in VS Code.
<!-- SECTION:FINAL_SUMMARY:END -->
