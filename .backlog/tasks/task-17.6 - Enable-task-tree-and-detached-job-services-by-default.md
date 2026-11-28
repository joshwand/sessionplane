---
id: TASK-17.6
title: Enable task-tree and detached-job services by default
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-28T07:13:08Z'
updated_date: '2026-11-28T07:13:14Z'
labels:
  - m3
  - detached
dependencies: []
parent_task_id: TASK-17
type: feature
ordinal: 290152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The daemon enables recursive task-tree inspection and detached-job services only when VSAGENT_DETACHED_JOBS=1 (packages/daemon/src/server.ts constructor). Users therefore never see the background-work dock or background-agent inspection unless they launch VS Code with that variable. The user decided to remove the gate so both services are on by default. This overrides rollout gate 7 in _memory/knowledgeBase/designs/m3-detached-work.md section 16 (remove the flag after restart, PID identity, retention and version-skew soak tests pass); the user accepted that. Periodic sampling remains separately gated under TASK-17.4 and must stay off.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Task-tree and detached-job services are enabled by default with no environment variable set
- [ ] #2 VSAGENT_DETACHED_JOBS=0 disables both services as an emergency opt-out; any other value or absence leaves them enabled
- [ ] #3 Periodic sampling is still not advertised or offered
- [ ] #4 Daemon tests cover default-on, the opt-out, and the explicit server options; existing tests that set VSAGENT_DETACHED_JOBS=1 still pass
- [ ] #5 The workspace build and test suite pass
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #4 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-28T07:13:14Z

---

executor: claude
session: 080caeca-3d8b-4b55-a69e-637d9daf2cd9
starting: delegating default-on change to a worktree agent

---
<!-- COMMENTS:END -->
