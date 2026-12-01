---
id: TASK-160.2
title: Design the Copilot provider
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-01T20:35:52Z'
updated_date: '2026-12-01T21:24:43Z'
labels:
  - copilot
  - design
dependencies:
  - TASK-160.1
references:
  - _memory/knowledgeBase/reference/github-copilot.md
  - _memory/knowledgeBase/designs/codex-parity.md
parent_task_id: TASK-160
ordinal: 302152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Turns the spike findings into a provider design and the implementation breakdown, following the structure of codex-parity.md so feature gaps are explicit.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A design in _memory/knowledgeBase/designs/ covers runner, history feed, item adapters, catalog and status, profiles and auth, and process lifecycle
- [ ] #2 The design includes a feature parity table against Claude and Codex with each gap marked supported, scoped later, or not possible
- [ ] #3 Implementation subtasks of TASK-160 are created from the design, each sized for one brief
- [ ] #4 The user approves the design
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[321db12a-5262-4555-9b1f-dfcc05a218e5] Opus planning agent drafted the design; orchestrator saved it to _memory/knowledgeBase/designs/copilot-provider.md (status proposed) and indexed it. Awaiting adversarial review and user approval before creating implementation subtasks.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-01T21:18:51Z

---

executor: claude
session: 321db12a-5262-4555-9b1f-dfcc05a218e5
starting: delegating the Copilot provider design to an Opus planning agent

---
<!-- COMMENTS:END -->
