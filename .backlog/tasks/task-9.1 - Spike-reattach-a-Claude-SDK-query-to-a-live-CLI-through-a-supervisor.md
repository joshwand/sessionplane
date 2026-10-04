---
id: TASK-9.1
title: 'Spike: reattach a Claude SDK query() to a live CLI through a supervisor'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-10-04 05:28'
updated_date: '2026-10-04 05:39'
labels:
  - lifecycle
  - spike
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-9
ordinal: 227152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Decision 6.9 in agent-lifecycle.md makes a generic per-session supervisor own runner processes, with the daemon reattaching after restart or crash. For Claude the seam is the SDK spawnClaudeCodeProcess hook. Before building the supervisor, prove a fresh query() can be attached to a CLI that is already initialized and possibly mid-turn, given that a second initialize returns an 'Already initialized' error.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A throwaway prototype attaches a second query() to a live stream-json CLI via spawnClaudeCodeProcess and completes a further turn
- [ ] #2 Records how the SDK reacts to the 'Already initialized' error and to output arriving before its first turn, and what the adapter must synthesize or suppress
- [ ] #3 Demonstrates re-surfacing and answering a can_use_tool request issued before the detach, using its original request_id
- [ ] #4 Findings and a go or no-go are recorded in agent-lifecycle.md section 6.9
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-04 05:39
---
executor: claude, session: 925043ea-f30c-4ceb-90e8-3dc0cf1171c5 (subagent), starting: prototype supervisor reattach
---
<!-- COMMENTS:END -->
