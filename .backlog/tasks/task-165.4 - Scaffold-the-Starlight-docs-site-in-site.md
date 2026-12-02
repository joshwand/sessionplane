---
id: TASK-165.4
title: Scaffold the Starlight docs site in site/
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-02T04:19:28Z'
updated_date: '2026-12-02T04:33:53Z'
labels: []
dependencies: []
references:
  - _memory/knowledgeBase/designs/user-documentation.md
  - _memory/knowledgeBase/designs/user-documentation-tooling.md
parent_task_id: TASK-165
ordinal: 331152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Tooling decision: Astro Starlight in a top-level site/ outside the default build (tooling design decisions 1, 2, 5).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 site/ is a pnpm workspace package excluded from pnpm -r build, with a local build command
- [ ] #2 Navigation follows the design's site map and the page/data/image layout under site/ is fixed in the design
- [ ] #3 docs/providers.md content is moved into the authentication section
- [ ] #4 Contributor material such as docs/codex-acceptance.md moves to a directory the doc build excludes
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths and designs against the delivered work; update them or record why no update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-02T04:33:53Z

---

executor: claude
session: cc184a4e-2c74-44f6-9a4f-741219b0e37c
starting: delegating the Starlight scaffold in site/ to a Sonnet worktree agent

---
<!-- COMMENTS:END -->
