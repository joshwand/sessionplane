---
id: TASK-31.2
title: Launch Claude and Codex runners under a provider profile
status: To Do
assignee: []
created_date: '2026-08-26 18:50'
updated_date: '2026-08-27 07:25'
labels: []
dependencies:
  - TASK-31.1
parent_task_id: TASK-31
ordinal: 53000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Wire the profile resolver from TASK-31.1 into both runners so a session can actually run against a non-subscription endpoint, on the models that profile designates.

Codex is the straightforward side: the child process already receives `{ ...process.env, ...options.env }` (packages/daemon/src/runners/codex-app-server.ts:66), so the resolved profile env merges in there. Claude is the open question - it runs through the Agent SDK query() call (packages/daemon/src/runners/claude-sdk.ts:200) rather than a process this code spawns, so the implementer needs to establish how environment reaches the underlying `claude` binary and record the answer in the task notes. If the SDK offers no supported path, raise it rather than reaching around the SDK.

The same question applies to the subagent designation: the mechanism for telling each harness which model to use for delegated work is unestablished, and TASK-31.1 leaves it to be determined here. Find the supported path for each harness rather than inferring one from an env var name that looks plausible.

Verification must include a real run against one non-subscription endpoint, not just a unit test asserting the env was assembled.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A Codex session launched with a profile reaches the profile base URL using the resolved credential
- [ ] #2 A Claude session launched with a profile reaches the profile base URL, or the task records why the SDK makes that impossible
- [ ] #3 Sessions started without a profile launch with an unchanged environment and existing behaviour is unaffected
- [ ] #4 Credentials never appear in debug runner output or any log line
- [ ] #5 A real end-to-end run against one non-subscription endpoint is demonstrated, not just asserted in a unit test
- [ ] #6 A subagent spawned inside a session runs on the profile designated subagent model, verified in a real run rather than asserted from the assembled options
<!-- AC:END -->
