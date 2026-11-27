---
id: TASK-149.4
title: verify-cloud run script with driver prompt and report
status: Done
assignee:
  - '@claude'
created_date: '2026-11-26 07:28'
updated_date: '2026-11-27 04:58'
labels: []
dependencies:
  - TASK-149.2
  - TASK-149.3
references:
  - _memory/knowledgeBase/designs/cloud-verification.md
parent_task_id: TASK-149
ordinal: 277152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Host-side scripts/verify-cloud run script: take a branch or VSIX plus a checklist, start the vsagent-verify sandbox with VS Code and the extension, run headless claude -p on the launching host (Mac or GitHub Actions runner) with a host-side entry of the computer-use MCP server that acts in the sandbox through the E2B SDK, and download MP4, screenshots, daemon.log and report.json. No credential is uploaded to the sandbox. Design: _memory/knowledgeBase/designs/cloud-verification.md
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 One command produces MP4, screenshots, daemon.log and report.json in an untracked run directory
- [x] #2 report.json marks any checklist item without a cited screenshot as failed
- [x] #3 A demo run against main verifies a three-item sidebar checklist with fixtures
- [x] #4 No credential (E2B or Claude) is uploaded to the sandbox; all credentials come from host environment variables or the host's Claude login
- [x] #5 Host-side MCP entry reuses core.ts with E2B-backed exec and file access, with unit tests for the adapter; per-action latency is measured and recorded
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[a2e64c46-81e2-4890-a394-c67bac0714a8] Part (a) done by Sonnet worktree subagent: host-side MCP entry (host.ts, host-adapter.ts, optional Deps.capture in core.ts), branch worktree-agent-a4aac6f333a1d39b8 (3367b29, d5a7f8d) merged as be14b20. 26 MCP tests pass; pnpm -r test passes on main. Live check .verify-runs/host-live-2026-11-27T04-36-34-387Z: orchestrator inspected 002-after-typing.png (typed command and output in the clicked terminal). Latency medians: screenshot 1042 ms, click 385 ms, type 156 ms, key 153 ms (latency.json). AC #5 met. Remaining: part (b) run script, driver prompt, report, demo run (AC #1-#4). Design updated: cloud-verification.md Remote execution section.

[a2e64c46-81e2-4890-a394-c67bac0714a8] Part (b) done by Sonnet worktree subagent (58 tool calls, over the 40 budget): sandbox.mjs, run.mjs, run-lib.mjs (10 tests), driver-prompt.md, checklists/sidebar-smoke.txt; branch worktree-agent-a4a9b1ae0d2194688 (edba9c8, 735027f) merged as 43906fb. Demo .verify-runs/2026-11-27T04-51-06-439Z-12867: 3/3 pass; orchestrator inspected 002-filter-active.png (Active filter hides all 3 sessions) and 004-session-opened.png (session editor with transcript) and agrees. MP4 44.2 s. Driver 10 turns, $0.093. Gotchas: MCP name computer-use is reserved by Claude Code (config key verify-display); extension daemon client ignores VSAGENT_HOME (filed separately). After merge: test:verify-run 10, test:verify-mcp 26, pnpm -r test passes. Docs: cloud-verification.md Run script and driver section; systemArchitecture.md and repoStructure.md unchanged (developer tooling, root scripts not enumerated).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-27 04:34
---
executor: claude
session: a2e64c46-81e2-4890-a394-c67bac0714a8
starting: delegated in two sequential briefs, (a) host-side E2B MCP adapter with latency measurement, (b) run script, driver prompt and report with demo run
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added the host-side verify-cloud run script: builds or takes a VSIX, starts a vsagent-verify sandbox with fixture sessions, drives VS Code with headless claude -p through the host MCP entry, enforces screenshot evidence per checklist item, and downloads MP4, screenshots, logs and report.json with no credential uploaded. Verified by unit tests, a live three-item demo whose screenshots were independently reviewed, and the full test suite.
<!-- SECTION:FINAL_SUMMARY:END -->
