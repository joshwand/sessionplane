---
id: TASK-93
title: >-
  Chat panel stops updating during back-to-back turns and interrupt-and-send
  stays on Sending
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-27 05:23'
updated_date: '2026-09-27 05:38'
labels: []
dependencies: []
type: bug
ordinal: 195152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Observed on 2026-09-26: a Claude session driven by background-agent completion notifications ran many consecutive turns. The open chat panel stopped showing new items after one assistant message, while the session kept working and its transcript on disk kept growing. The user used Interrupt and send; the composer showed Sending... indefinitely with no feedback. Restarting the daemon did not recover the panel; closing and reopening the chat did, and showed all the missing turns from disk, with the queued message delivered. Cause unknown: candidates include the SessionFeed/panel live subscription stalling, and the interruptAndSend path (see TASK-36 and the composer interruption section of systemArchitecture.md) waiting for an idle event that back-to-back turns never produce.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Root cause of the panel no longer showing new items is identified and recorded in the task
- [ ] #2 An open panel keeps showing new items while a session runs consecutive turns without user input
- [ ] #3 Interrupt and send either delivers promptly or shows the user what it is waiting on; it never sits on Sending with no feedback
- [ ] #4 A regression test reproduces the failure before the fix
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] New evidence from the user: in another VS Code window the stuck Interrupt and send eventually surfaced "Could not send the message: rpc timeout: sessions.interruptAndSend". The extension RPC client timed out waiting for the daemon response, so the daemon did not resolve the call within the client timeout. Check whether the wait for interruption plus idle can outlast the client timeout during back-to-back turns, and whether a timed-out replacement stays staged in the daemon and is later sent as a duplicate. The first investigation agent was stopped by the user before reporting; no findings recorded from it.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-27 05:38
---
executor: claude
session: f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05
starting: diagnosing stalled panel and interrupt-and-send timeout
---
<!-- COMMENTS:END -->
