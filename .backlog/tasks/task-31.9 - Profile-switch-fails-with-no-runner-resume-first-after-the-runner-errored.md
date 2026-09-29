---
id: TASK-31.9
title: Profile switch fails with 'no runner; resume first' after the runner errored
status: To Do
assignee: []
created_date: '2026-09-29 05:34'
labels: []
dependencies: []
references:
  - packages/extension/src/chat-panel.ts
parent_task_id: TASK-31
type: bug
ordinal: 214152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
After a Claude runner fails (for example a CLI 'Not logged in' error), the daemon removes the runner (packages/daemon/src/server.ts ~4389) but the extension's ChatPanel.resumed set in packages/extension/src/chat-panel.ts still lists the session. Selecting a provider profile in the composer calls ensureResumed, which is a no-op, and profiles.set then fails NotAttached: 'Could not switch provider profile: session X has no runner; resume first'. The send and setModel paths already recover from NotAttached; the setProfile path does not. Reported on v0.4.0 in a WSL remote window.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Switching profile on a session whose runner exited or errored after it was resumed resumes the session and completes the switch without a NotAttached error
- [ ] #2 setProfile retries once after clearing the resumed entry when profiles.set returns NotAttached, matching the send path
- [ ] #3 The resumed entry is cleared when a session update reports error, exited or done status
- [ ] #4 Tests cover the errored-runner switch and fail against the pre-fix code
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
