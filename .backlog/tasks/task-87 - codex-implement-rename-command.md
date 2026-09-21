---
id: TASK-87
title: 'codex: implement /rename command'
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-21 05:10'
updated_date: '2026-09-21 21:13'
labels: []
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Codex autocomplete offers /rename and /rename <name> renames the current thread without sending a prompt.
- [ ] #2 Renamed titles propagate to session projections and persist through provider history.
- [ ] #3 Invalid commands and provider failures preserve the draft and attachments; compact and Claude behavior remain compatible.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Extend the native command contract and Codex runner with thread/name/set and authoritative title updates.
2. Add composer parsing, host routing, and focused regression coverage.
3. Review, run build and workspace tests, merge, and reconcile canonical documentation.
<!-- SECTION:PLAN:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-21 21:13
---
executor: codex
session: 01a0c5d0-5b67-7470-b982-ac673223bfb6
starting: Implement native Codex /rename through the existing command path.
---
<!-- COMMENTS:END -->
