---
id: TASK-9
title: DP2 / B26 Design editor lifetime versus agent lifetime
status: To Do
assignee: []
created_date: '2026-08-24 06:04'
updated_date: '2026-10-04 05:05'
labels:
  - next
  - design
  - lifecycle
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
type: feature
ordinal: 9000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Design with Alex which agent processes may outlive the VS Code Extension Development Host, how adoption works, and how users learn a process died mid-work. An EDH restart killing an integrated-terminal agent is terminal parentage, not itself a vsagent defect. First deliverable: force-background an agent session so an EDH can detach.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The lifecycle and ownership model is reviewed with Alex
- [ ] #2 A hosted agent session can be explicitly backgrounded before the editor detaches
- [ ] #3 The UI communicates ownership and unexpected process death
- [ ] #4 Any incompatible daemon RPC change receives explicit review
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] Part of TASK-96. Decision 6.7 (refuse restart while work is live) is TASK-96.5; runner detachment across daemon restarts is revisited here after design unknowns 7.1 and 7.2 are verified.

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] Field incident 2026-10-03: a hosted Claude CLI for mail-sorter session d6a6ef7f outlived its daemon (reparented to launchd, still working ~40 min, survived a later daemon.shutdown RPC restart). vsagent showed the session but interrupt and interrupt-and-send failed with 'no running agent', with no recovery offered. The orphan was stopped by hand so the session could be resumed. Evidence recorded under unknown 7.1 in agent-lifecycle.md. The user wants orphan adoption or recovery decided as part of the agent-lifetime discussion here, not as a standalone fix.
<!-- SECTION:NOTES:END -->
