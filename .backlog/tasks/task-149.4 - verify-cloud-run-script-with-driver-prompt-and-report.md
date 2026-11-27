---
id: TASK-149.4
title: verify-cloud run script with driver prompt and report
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-26 07:28'
updated_date: '2026-11-27 04:34'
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
- [ ] #1 One command produces MP4, screenshots, daemon.log and report.json in an untracked run directory
- [ ] #2 report.json marks any checklist item without a cited screenshot as failed
- [ ] #3 A demo run against main verifies a three-item sidebar checklist with fixtures
- [ ] #4 No credential (E2B or Claude) is uploaded to the sandbox; all credentials come from host environment variables or the host's Claude login
- [ ] #5 Host-side MCP entry reuses core.ts with E2B-backed exec and file access, with unit tests for the adapter; per-action latency is measured and recorded
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-27 04:34
---
executor: claude
session: a2e64c46-81e2-4890-a394-c67bac0714a8
starting: delegated in two sequential briefs, (a) host-side E2B MCP adapter with latency measurement, (b) run script, driver prompt and report with demo run
---
<!-- COMMENTS:END -->
