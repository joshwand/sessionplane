---
id: TASK-59.3
title: Map Codex thread status onto session status honestly
status: To Do
assignee: []
created_date: '2026-09-05 05:57'
labels: []
dependencies: []
parent_task_id: TASK-59
ordinal: 73000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
packages/daemon/src/codex-catalog.ts lines 34-40 map the app-server ThreadStatus onto Session.status: active becomes running, idle becomes done, systemError becomes error, notLoaded becomes unknown, and anything else becomes done. Two of those are wrong for a reader. notLoaded only means the app-server does not hold the thread in memory, which is true of every thread in a catalog listing that is not being driven, so the entire Codex history renders as unknown; a thread on disk with no live process is what done already means for Claude. And the active case drops ThreadActiveFlag (waitingOnApproval, waitingOnUserInput), so a Codex session blocked on the user draws the running spinner instead of the needs-you mark. See packages/daemon/src/generated/codex/v2/ThreadStatus.ts and ThreadActiveFlag.ts for the source vocabulary.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A Codex thread the app-server reports as notLoaded renders with the same status a cold Claude session with no live process renders with
- [ ] #2 A Codex thread whose active flags say it is waiting on approval or on user input renders as needs-input, not running
- [ ] #3 A Codex thread that is active with no waiting flag still renders as running
- [ ] #4 Unit tests in packages/daemon cover each ThreadStatus case including both active flags
<!-- AC:END -->
