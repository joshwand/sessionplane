---
id: TASK-78.5
title: 'Add contributor, security and issue-template docs'
status: To Do
assignee:
  - '@claude'
created_date: '2026-11-11 18:21'
labels: []
dependencies: []
parent_task_id: TASK-78
ordinal: 257152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A public repo needs a contributor entry point, a way to report vulnerabilities privately, and issue/PR templates. Development and release instructions currently live in the root README and move here.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 CONTRIBUTING.md covers setup, build, the narrow and full test commands, the release process, and points to AGENTS.md for agent workflows
- [ ] #2 SECURITY.md gives a private reporting channel and summarizes the local threat model (loopback daemon, bearer token, read-only ~/.claude, SecretStorage for keys)
- [ ] #3 .github contains bug report, feature request and pull request templates
- [ ] #4 .gitignore excludes *.vsix build outputs at any depth
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
