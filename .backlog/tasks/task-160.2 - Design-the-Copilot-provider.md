---
id: TASK-160.2
title: Design the Copilot provider
status: Done
assignee:
  - '@claude'
created_date: '2026-12-01T20:35:52Z'
updated_date: '2026-12-01T21:44:33Z'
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
- [x] #1 A design in _memory/knowledgeBase/designs/ covers runner, history feed, item adapters, catalog and status, profiles and auth, and process lifecycle
- [x] #2 The design includes a feature parity table against Claude and Codex with each gap marked supported, scoped later, or not possible
- [x] #3 Implementation subtasks of TASK-160 are created from the design, each sized for one brief
- [x] #4 The user approves the design
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[321db12a-5262-4555-9b1f-dfcc05a218e5] Opus planning agent drafted the design; orchestrator saved it to _memory/knowledgeBase/designs/copilot-provider.md (status proposed) and indexed it. Awaiting adversarial review and user approval before creating implementation subtasks.

[321db12a-5262-4555-9b1f-dfcc05a218e5] Sonnet review found factual errors (streaming event, optional toolCallId, missing permission kinds), status gaps for unattached sessions, file collisions and oversized subtasks. User decisions 2026-12-01: download the runtime on demand pinned by sha256; shared ~/.copilot store with live-driver detection as a gate; GitHub MCP server on by default behind a setting; SDK telemetry off. A Sonnet agent applied the fixes and decisions (16 subtasks); orchestrator verified the ephemeral-event claims against session-events.d.ts and corrected the titles section. Awaiting user approval before creating subtasks.

[321db12a-5262-4555-9b1f-dfcc05a218e5] User approved the design 2026-12-01. Created TASK-160.3 to TASK-160.18 from section 10 (row N is TASK-160.(N+2)), with dependencies. Design status set to approved and indexed. systemArchitecture.md unchanged because nothing is implemented yet; TASK-160.18 updates it.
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

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[321db12a-5262-4555-9b1f-dfcc05a218e5] Copilot provider design approved: _memory/knowledgeBase/designs/copilot-provider.md. Opus drafted it from the TASK-160.1 spike; a Sonnet review found factual errors, file collisions and oversized slices, which were fixed and checked against the SDK types. User decisions: runtime downloaded on demand pinned by sha256; shared ~/.copilot store with live-driver detection as a gate (TASK-160.12); GitHub MCP server on by default behind a setting; SDK telemetry off as far as the SDK allows. 16 implementation subtasks created (TASK-160.3 to TASK-160.18).
<!-- SECTION:FINAL_SUMMARY:END -->
