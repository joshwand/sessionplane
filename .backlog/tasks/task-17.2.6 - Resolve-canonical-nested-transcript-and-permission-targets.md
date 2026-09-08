---
id: TASK-17.2.6
title: Resolve canonical nested transcript and permission targets
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-08 03:18'
updated_date: '2026-09-08 04:33'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.4
  - TASK-17.2.5
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.2
type: feature
ordinal: 17110
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Complete the remaining recursive-task routing foundation from doc-1 sections 2.2 and 8. Resolve canonical TaskRef identities to bounded transcript targets and permission provenance. This deliverable owns daemon/protocol routing data, not visual breadcrumb rendering, process jobs, or messaging/resuming child agents.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A task at any known depth resolves to its provider-backed transcript target and root-to-task lineage without client-built filesystem paths or whole-transcript reads.
- [ ] #2 Permission provenance resolves to a canonical task only when evidence supports the mapping; unresolved provenance stays explicit and replies retain exact owning session/request identity.
- [ ] #3 Tests cover child-before-parent discovery, missing/retained ancestors, Claude sidecars versus Codex threads, and stale or cross-root references; no inferred child resume/control authority is introduced.
<!-- AC:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-08 03:18
---
executor: codex
session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root
created: approved remaining M3 scope decomposed at user request. To Do; implementation not started. One deliverable per isolated worktree/brief, sized for roughly 40 calls; split further if research shows more is required.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---

created: 2026-09-08 04:33
---
executor: codex
session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root
starting: canonical nested transcript and permission routing; isolated implementation, independent review and root verification. Stop controls and UI remain out of scope.
---
<!-- COMMENTS:END -->
