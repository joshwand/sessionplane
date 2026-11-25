---
id: TASK-78.3
title: Rewrite the root README for public users
status: To Do
assignee:
  - '@claude'
created_date: '2026-11-11 18:20'
updated_date: '2026-11-25 02:20'
labels: []
dependencies:
  - TASK-78.5
  - TASK-78.8
parent_task_id: TASK-78
ordinal: 255152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The root README is written for the author: dev commands, provider-profile reference and a private gh-authenticated install. Public readers need to learn what vsagent is, whether it fits them, and how to install and start using it.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 README opens with what vsagent is and a feature list that matches shipped behavior (no planned features presented as shipped)
- [ ] #2 Requirements state the minimum VS Code version and that Claude Code and/or Codex CLI must be installed and authenticated
- [ ] #3 Install instructions use the public GitHub Releases page and need no gh authentication
- [ ] #4 A quick start walks from install to resuming or starting a session
- [ ] #5 A privacy and data-handling section explains read-only ~/.claude access, the loopback daemon with bearer token, state in ~/.vsagent, and sessions outliving the editor
- [ ] #6 Provider-profile reference moves to docs/providers.md with its content preserved and linked from the README
- [ ] #7 Development and release instructions are linked from CONTRIBUTING.md rather than duplicated
- [ ] #8 packages/extension/README.md no longer describes private distribution
- [ ] #9 All relative links resolve
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
