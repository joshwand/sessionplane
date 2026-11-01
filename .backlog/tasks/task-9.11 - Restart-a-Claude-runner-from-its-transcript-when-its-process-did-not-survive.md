---
id: TASK-9.11
title: Restart a Claude runner from its transcript when its process did not survive
status: To Do
assignee: []
created_date: '2026-11-01 22:05'
labels:
  - lifecycle
  - daemon
  - claude
  - remote
dependencies:
  - TASK-9.5
references:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-9
ordinal: 251152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
agent-lifecycle.md 6.10: the runtime host (the TASK-9.4 supervisor core, locally or inside a cloud sandbox) must recover a session whether or not its agent process survived. TASK-9.5 covers reattaching to a live CLI. This task covers the other path: when the supervisor or sandbox comes back without the CLI (cold sandbox resume, retention expiry, crash), the runtime host starts a new CLI that resumes the session from its on-disk transcript, and the session remains usable from the panel.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 When the supervised CLI is gone at reattach, the session is resumed from its transcript in a new CLI process and accepts a new turn
- [ ] #2 A turn that was in flight when the process was lost is reported to the user as interrupted, not as running or completed
- [ ] #3 A permission request pending when the process was lost is cleared from the UI rather than left answerable
- [ ] #4 Reattach to a live process (TASK-9.5) and restart from transcript are distinguished in daemon logs and session status
- [ ] #5 Verified against a real model turn, not only a mock API
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
