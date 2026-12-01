---
id: TASK-160.1
title: 'Spike: drive the Copilot SDK headless from Node'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-01T20:35:50Z'
updated_date: '2026-12-01T21:08:21Z'
labels:
  - copilot
  - spike
dependencies: []
references:
  - _memory/knowledgeBase/reference/github-copilot.md
parent_task_id: TASK-160
ordinal: 301152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The Copilot SDK docs leave gaps that decide the runner and feed design: how history reads back after resume, whether permission requests can be held for a remote client, how the 30-minute idle cleanup interacts with SessionPlane's own idle release, and how auth and models are discovered. A throwaway script answers these against a real account before design.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Findings record the current npm package name and version, and how the runtime is hosted (in-process, stdio child or TCP server)
- [ ] #2 Findings record the event sequence for a turn with a tool call and a permission request, and whether a permission can stay pending until answered
- [ ] #3 Findings record how a session is resumed after the process restarts and what history getMessages returns, including tool events
- [ ] #4 Findings record auth options usable from the daemon and how the model list is obtained
- [ ] #5 Findings compare the SDK with Copilot CLI over ACP for these points, and are saved under spikes/ with the reference doc updated
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-01T21:08:21Z

---

executor: claude
session: 321db12a-5262-4555-9b1f-dfcc05a218e5
starting: delegating the Copilot SDK spike to a Sonnet agent in a worktree

---
<!-- COMMENTS:END -->
