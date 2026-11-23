---
id: TASK-76
title: Add explicit VS Code daemon restart command
status: Done
assignee:
  - '@codex'
created_date: '2026-09-16 16:59'
updated_date: '2026-09-16 17:13'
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
- [x] #1 Command Palette exposes vsagent: Restart Daemon
- [x] #2 Command restarts idle daemon and preserves busy-session confirmation and error reporting
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Reuse existing daemon restart flow for explicit invocation; register command and manifest; verify, merge and install.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0aaf7-5231-73b1-8a6b-150d12c45faa] executor codex; delegated restart_command in /private/tmp/vsagent-restart-command; parent handles validation and integration.

[01a0aaf7-5231-73b1-8a6b-150d12c45faa] User requested main integration and release. Feature already merged; preparing patch v0.1.19 with release_version agent in /private/tmp/vsagent-release-019. GitHub Actions tag workflow builds/tests/packages/publishes VSIX.

[01a0aaf7-5231-73b1-8a6b-150d12c45faa] Released v0.1.19 from main at 9c13456. GitHub Actions run 35126448246 passed typecheck/build/full tests and published vsagent-0.1.19.vsix. Release: https://github.com/joshwand/vsagent/releases/tag/v0.1.19
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0aaf7-5231-73b1-8a6b-150d12c45faa] Added and installed vsagent: Restart Daemon (vsagent.restartDaemon). Idle restarts directly; active sessions can cancel or force; existing race/error handling is shared. Verified built VSIX manifest and handler, full workspace tests (2495 passed, 4 skipped), including 5 new restart behavior tests; build passed. Implementation e475fed merged into main. Reload VS Code to activate command.
<!-- SECTION:FINAL_SUMMARY:END -->
