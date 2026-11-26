---
id: TASK-149.4
title: verify-cloud run script with driver prompt and report
status: To Do
assignee: []
created_date: '2026-11-26 07:28'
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
Mac-side scripts/verify-cloud.mjs: take a branch or VSIX plus a checklist, run the sandbox, drive VS Code with headless claude -p and the MCP server, and download MP4, screenshots, daemon.log and report.json.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 One command produces MP4, screenshots, daemon.log and report.json in an untracked run directory
- [ ] #2 report.json marks any checklist item without a cited screenshot as failed
- [ ] #3 E2B_API_KEY never leaves the Mac; the Claude credential choice is documented
- [ ] #4 A demo run against main verifies a three-item sidebar checklist with fixtures
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
