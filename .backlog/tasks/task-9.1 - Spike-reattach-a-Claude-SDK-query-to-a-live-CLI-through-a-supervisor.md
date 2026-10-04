---
id: TASK-9.1
title: 'Spike: reattach a Claude SDK query() to a live CLI through a supervisor'
status: Done
assignee:
  - '@claude'
created_date: '2026-10-04 05:28'
updated_date: '2026-10-04 05:46'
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
- [x] #1 A throwaway prototype attaches a second query() to a live stream-json CLI via spawnClaudeCodeProcess and completes a further turn
- [x] #2 Records how the SDK reacts to the 'Already initialized' error and to output arriving before its first turn, and what the adapter must synthesize or suppress
- [x] #3 Demonstrates re-surfacing and answering a can_use_tool request issued before the detach, using its original request_id
- [x] #4 Findings and a go or no-go are recorded in agent-lifecycle.md section 6.9
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] Checkpoint a/b: supervisor+driver in spikes/claude-reattach. Real model auth fails in this environment (OAuth expired), but CLI still returns synthetic turns, enough for protocol tests. A new query() process attached via spawnClaudeCodeProcess (socket-backed) to a live initialized CLI completed a further turn. CLI 2.1.287 answered a second initialize with success (no 'Already initialized' error seen) and re-emitted system init; supervisor-side interception from cached response also works.

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] Checkpoint c (branch worktree-agent-a3fb71ab1ffefa85c, commit 8146299): with a local mock /v1/messages (spikes/claude-reattach/mock-api.mjs; real auth is expired here), a can_use_tool control_request issued before detach was replayed by the supervisor on reattach, the new query() invoked canUseTool, answered with the original request_id, the Bash tool ran and the turn completed (DONE). Not done: agent-lifecycle.md 6.9 edit (memory is orchestrator-owned).

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] Orchestrator reproduced perm1/perm2 (mock API): replayed can_use_tool answered under original request_id, tool ran, turn completed. Findings in agent-lifecycle.md 6.9 'Spike results'. Prototype merged to main at 343f5ec (spikes/claude-reattach/).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-04 05:39
---
executor: claude, session: 925043ea-f30c-4ceb-90e8-3dc0cf1171c5 (subagent), starting: prototype supervisor reattach
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] GO for supervisor reattach with Claude CLI 2.1.287 / SDK 0.3.283: fresh query() attaches via spawnClaudeCodeProcess, cached initialize answer works, pending can_use_tool replays under its original request_id. Verified by running the prototype (orchestrator reproduced permission replay). No real-model turn (CLI OAuth expired in agent shell).
<!-- SECTION:FINAL_SUMMARY:END -->
