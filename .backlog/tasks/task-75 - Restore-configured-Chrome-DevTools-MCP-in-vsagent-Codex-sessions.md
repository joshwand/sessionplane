---
id: TASK-75
title: Restore configured Chrome DevTools MCP in vsagent Codex sessions
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-16 16:08'
updated_date: '2026-09-16 16:10'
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
- [ ] #1 Configured Chrome DevTools tools load for vsagent Codex sessions
- [ ] #2 Any code fix has focused regression coverage and passes build and tests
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
<!-- SECTION:NOTES:END -->
