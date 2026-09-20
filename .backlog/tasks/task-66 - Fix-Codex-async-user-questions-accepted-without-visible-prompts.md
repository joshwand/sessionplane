---
id: TASK-66
title: Fix Codex async user questions accepted without visible prompts
status: To Do
assignee: []
created_date: '2026-09-08 16:58'
labels:
  - codex
  - turn-loop
dependencies: []
references:
  - packages/daemon/src/runners/codex.ts
type: bug
ordinal: 77000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Observed 2026-09-08: request_user_input_async asked whether to build a settings panel now or record it for later, with suggested options. The tool returned accepted:true, but Alex reported no question appeared. Resolve prompt display and answer delivery. Root cause is unconfirmed: the runner handles item/tool/requestUserInput, but initial inspection found no explicit async handling. Trace actual events before assuming a format mismatch. Related: TASK-18.2 and TASK-61. Recorded for future investigation; no implementation started. Executor: codex. Session: 01a081ed-870f-7742-9324-da20b25b0631. Working directory: /Users/dev/work/vsagent.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Async user-input requests display questions and suggested answers while the agent can continue working.
- [ ] #2 Suggested answers and free-text responses reach the originating agent and resolve the visible question.
- [ ] #3 Unsupported or failed question delivery produces a visible failure rather than silent loss.
- [ ] #4 Regression coverage verifies async prompt display and answer delivery, preserving synchronous questions.
<!-- AC:END -->
