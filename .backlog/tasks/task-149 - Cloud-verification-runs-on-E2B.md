---
id: TASK-149
title: Cloud verification runs on E2B
status: To Do
assignee: []
created_date: '2026-11-26 07:28'
labels:
  - verification
  - infra
dependencies: []
references:
  - _memory/knowledgeBase/designs/cloud-verification.md
ordinal: 273152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Agents can verify a branch's UI in a real VS Code running in an E2B Desktop sandbox, driven by Claude Code through a computer-use MCP server, and get back an MP4, labelled screenshots and a pass/fail report. Design: _memory/knowledgeBase/designs/cloud-verification.md
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 An agent can run one command with a branch or VSIX and a checklist and receive MP4, screenshots and report.json
- [ ] #2 Fixture mode needs no provider credentials for the extension under test; --live mode runs real haiku sessions
- [ ] #3 AGENTS.md documents when and how agents use it
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
