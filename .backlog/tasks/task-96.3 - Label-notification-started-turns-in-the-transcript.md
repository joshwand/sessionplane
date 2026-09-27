---
id: TASK-96.3
title: Label notification-started turns in the transcript
status: To Do
assignee: []
created_date: '2026-09-27 22:37'
labels:
  - lifecycle
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-96
ordinal: 200152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Design decision 6.4: turns started by a background task completion, subagent hand-back or job completion delivery, rather than user input, are labelled in the transcript view. Status-level distinction waits until the CLI transcript entry types (queue-operation, origin.kind) are confirmed stable.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Transcript view marks turns whose trigger was not user input, naming the trigger
- [ ] #2 Unknown or missing origin data renders as an ordinary turn, never an error
- [ ] #3 Tests cover each trigger kind from recorded transcript entries
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
