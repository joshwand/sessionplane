---
id: TASK-75
title: Restore configured Chrome DevTools MCP in vsagent Codex sessions
status: Done
assignee:
  - '@codex'
created_date: '2026-09-16 16:08'
updated_date: '2026-09-16 16:17'
labels: []
dependencies: []
type: bug
ordinal: 174152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Chrome DevTools MCP works in Codex CLI but is absent in vsagent Codex agents. Diagnose the configuration/startup difference and restore availability.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Configured Chrome DevTools tools load for vsagent Codex sessions
- [x] #2 Any code fix has focused regression coverage and passes build and tests
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Compare CLI and app-server configuration and MCP startup; implement the evidenced fix in an isolated worktree; review and verify.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0aaf7-5231-73b1-8a6b-150d12c45faa] executor: codex; starting diagnosis in /Users/dev/work/vsagent

[01a0aaf7-5231-73b1-8a6b-150d12c45faa] Verified running daemon/app-server PATH omits asdf shims and resolves neither npx nor node; CODEX_HOME is correct. Config launches chrome-devtools through npx. Implementation delegated to mcp_fix in /private/tmp/vsagent-codex-mcp.

[01a0aaf7-5231-73b1-8a6b-150d12c45faa] Direct MCP initialize/tools-list with terminal environment succeeded: 29 Chrome DevTools tools, including list_pages. Fix recovers login-shell PATH when extension spawns daemon, bounded with fallback; live daemon restart deferred because it owns this conversation.

[01a0aaf7-5231-73b1-8a6b-150d12c45faa] zsh login PATH alone omitted asdf; added existing asdf shims after current PATH, honoring ASDF_DATA_DIR and preserving command precedence. Scoped review completed by parent. Sandbox suite EPERM failures required unrestricted execution; full-concurrency daemon failures all passed serially.

[01a0aaf7-5231-73b1-8a6b-150d12c45faa] Installed vsagent-0.1.18.vsix successfully with VS Code CLI. User must reload VS Code and accept stale-daemon restart prompt after this turn.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0aaf7-5231-73b1-8a6b-150d12c45faa] Fixed daemon PATH recovery and existing asdf shim fallback. Fresh real Codex app-server using the repaired GUI environment exposed all 29 Chrome DevTools tools. Parent build and 368 extension tests passed; workspace daemon failures passed on a serial rerun of all nine affected files (139 tests). Aggregate 2490 passing tests, 4 skipped. Implementation 883e51a merged as 461964d. Package built; activation requires VS Code reload and daemon restart because the current daemon owns this conversation.
<!-- SECTION:FINAL_SUMMARY:END -->
