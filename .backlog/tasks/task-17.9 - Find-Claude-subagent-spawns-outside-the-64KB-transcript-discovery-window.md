---
id: TASK-17.9
title: Find Claude subagent spawns outside the 64KB transcript discovery window
status: To Do
assignee: []
created_date: '2026-12-01T22:05:58Z'
labels:
  - m3
  - detached
dependencies: []
parent_task_id: TASK-17
type: bug
ordinal: 325152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
discoverClaudeTasks in packages/daemon/src/claude-task-discovery.ts reads only a 32KB head and 32KB tail of the parent transcript (DEFAULT_PER_TRANSCRIPT_BYTES 64KB, DEFAULT_TOTAL_BYTES 1MB across root and sidecars). Real transcripts in this project run 0.8 to 2MB. A spawn (Agent/Task tool_use) and its launch result are only seen if they sit in one of those windows. Right after a launch they are in the tail, so live classification works, and task-service.ts keeps a known lifetime when a later scan reports unknown. But an agent first noticed after its spawn has scrolled out of the tail (daemon restart, registry loss, a session opened later) gets no parent edge evidence from the spawn and lifetime "unknown", even when it passed run_in_background: true. Verified 2026-12-01 against transcripts 321db12a, bd367283 and a853beb6: a full re-scan returns unknown for every agent; cutting each transcript just after the launch returns background.

The fix must keep discovery bounded (the caps exist to stop unbounded reads on large transcripts) while finding the spawn for a known sidecar. Candidate approaches, to be chosen during planning: index spawn offsets incrementally as the transcript grows, scan for the specific tool_use_id named by the sidecar metadata, or persist spawn facts when first seen. Related: TASK-17.8 (async launch classification).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 An agent whose spawn lies outside the head and tail windows is still matched to its spawn and parent, and its lifetime is classified from the spawn input or launch result
- [ ] #2 Discovery stays bounded in bytes read per scan, and the bound is documented
- [ ] #3 Tests cover a spawn in the middle of a transcript larger than the window
- [ ] #4 Re-scanning transcripts 321db12a and bd367283 in full classifies their background agents as background
- [ ] #5 The workspace build and test suite pass
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
