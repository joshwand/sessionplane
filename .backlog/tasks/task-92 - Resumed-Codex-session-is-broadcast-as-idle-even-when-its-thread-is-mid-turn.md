---
id: TASK-92
title: Resumed Codex session is broadcast as idle even when its thread is mid-turn
status: To Do
assignee: []
created_date: '2026-09-27 05:23'
labels: []
dependencies: []
type: bug
ordinal: 194152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Daemon resume() in packages/daemon/src/server.ts (around line 3436) broadcasts session status 'idle' to subscribers after attach() regardless of the runner's settled status. CodexRunner.start() reads the real thread status on resume (runners/codex.ts resumedThreadStatus), so a Codex thread that is genuinely mid-turn can be shown as idle in the sidebar and other subscribers until the next status event. Found during TASK-31.7 review; does not affect profiles.set, which reads live runner status.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 After resuming a Codex thread that is mid-turn, subscribers receive its real status rather than idle
- [ ] #2 A test resumes a busy Codex thread and asserts the broadcast status
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
