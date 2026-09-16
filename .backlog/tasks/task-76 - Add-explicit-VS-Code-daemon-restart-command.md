---
id: TASK-76
title: Add explicit VS Code daemon restart command
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-16 16:59'
labels: []
dependencies: []
type: enhancement
ordinal: 175152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Expose daemon restart through the VS Code Command Palette independently of build mismatch prompts.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Command Palette exposes vsagent: Restart Daemon
- [ ] #2 Command restarts idle daemon and preserves busy-session confirmation and error reporting
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Reuse existing daemon restart flow for explicit invocation; register command and manifest; verify, merge and install.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0aaf7-5231-73b1-8a6b-150d12c45faa] executor codex; delegated restart_command in /private/tmp/vsagent-restart-command; parent handles validation and integration.
<!-- SECTION:NOTES:END -->
