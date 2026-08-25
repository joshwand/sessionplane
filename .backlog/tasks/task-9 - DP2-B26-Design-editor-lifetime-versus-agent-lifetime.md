---
id: TASK-9
title: DP2 / B26 Design editor lifetime versus agent lifetime
status: To Do
assignee: []
created_date: '2026-08-24 06:04'
labels:
  - next
  - design
  - lifecycle
dependencies: []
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
