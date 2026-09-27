---
id: TASK-31.8
title: Switch a session between agents (Claude and Codex) from the composer
status: To Do
assignee: []
created_date: '2026-09-27 02:19'
labels: []
dependencies:
  - TASK-31.7
documentation:
  - _memory/knowledgeBase/designs/session-profile-selection.md
parent_task_id: TASK-31
ordinal: 186152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
TASK-31.7 lets the composer move a live session between provider profiles that serve the same agent: a Claude session between Claude-compatible endpoints, a Codex session between Codex-compatible endpoints. Moving a conversation across agents, from Claude to Codex or back, is out of its scope because the two agents keep history in incompatible stores (Claude JSONL transcripts under ~/.claude versus Codex app-server threads), use different runners and feeds, and have no shared resume format. A user who wants to continue a Claude conversation under Codex (or the reverse) currently has to start a new session and lose the context.

This task covers offering the other agent's profiles in the composer profile picker and carrying the conversation across. How the context is carried (transcript replay, generated summary, or a native import if either CLI gains one) is an open design question to settle before implementation; record the design in _memory/knowledgeBase/designs/session-profile-selection.md.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The composer profile picker offers profiles for the other agent, clearly marked as a cross-agent switch
- [ ] #2 Choosing one starts the session under the other agent with the prior conversation available as context, using an approach recorded in the design doc
- [ ] #3 The original session remains readable and is linked to the new one, so neither history is lost
- [ ] #4 The switch is recorded in profile history as a user-initiated cross-agent switch
- [ ] #5 No secret is written to any persisted store or log line
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
