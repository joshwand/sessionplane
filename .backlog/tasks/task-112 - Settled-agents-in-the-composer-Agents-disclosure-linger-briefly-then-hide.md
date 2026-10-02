---
id: TASK-112
title: 'Settled agents in the composer Agents disclosure linger briefly, then hide'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-10-02 02:17'
updated_date: '2026-10-02 02:17'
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
- [ ] #1 A row that settles while the disclosure is open stays visible for a named-constant grace period, then moves behind 'Show N closed'
- [ ] #2 Collapsing and re-expanding the disclosure shows only running rows plus the show-closed control
- [ ] #3 Rows that are still running are never hidden
- [ ] #4 Webview tests cover grace-period expiry (fake timers) and collapse reset
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-02 02:17
---
executor: claude
session: fc72f19a-e4d2-4d59-b579-113f28f24cc7
starting: delegate grace-period + collapse-reset fix in ComposerWorkSummary.tsx to a Sonnet worktree agent
---
<!-- COMMENTS:END -->
