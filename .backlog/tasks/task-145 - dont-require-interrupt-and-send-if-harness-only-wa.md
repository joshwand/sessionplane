---
id: TASK-145
title: >-
  dont require interrupt and send if harness only waits for background/subagent
  tasks
status: To Do
assignee: []
created_date: '2026-11-21 22:37'
updated_date: '2026-11-21 22:38'
labels: []
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
if the harness isn't waiting for inference, we should be able to send messages without it being an "interrupt" operation. Not clear what the actual event loop harness state is in this scenario, and if we need to be adding something to system prompt, or just interpreting harness state differently? related: mid-turn steering, TASK-126

<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
<!-- AC:END -->
