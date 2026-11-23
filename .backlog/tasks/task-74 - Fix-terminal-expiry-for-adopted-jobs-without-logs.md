---
id: TASK-74
title: Fix terminal expiry for adopted jobs without logs
status: To Do
assignee: []
created_date: '2026-09-14 20:26'
labels:
  - m3
  - detached
dependencies: []
references:
  - packages/daemon/src/adopted-jobs.ts
  - packages/daemon/src/job-resource-runtime.ts
documentation:
  - _memory/currentState/detached-job-simplification-review.md
type: bug
ordinal: 173152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Adopted jobs without logPath can remain retained indefinitely after process exit, consuming retained-job slots. Reproduced against e7378a1 with a temporary home and fake identity: adopt without logs, report absence, advance eight days, begin retirement, invoke the real resource retirement path. The job is lost; terminalDrainState returns drained:true without terminalAt; retireOwner throws "observed owner is not drained". adopted-jobs.ts sets terminal output state only when hasLog, but job-resource-runtime.ts requires terminalAt. Existing server expiry fixtures seed output.setTerminal directly and miss this transition. Already-terminal no-log records also need recovery because polling skips terminal jobs. Scope is this correctness fix; no cleanup refactor or panel work. Filed by Codex, session 01a0a18f-a32a-78f2-8bcc-91bbf9fd1699, cwd /Users/dev/work/vsagent. Reproduction completed; implementation not started.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 No-log adopted jobs expire seven days after verified disappearance, releasing retained slots and resource reservations.
- [ ] #2 Already-terminal no-log records recover and expire correctly after daemon restart without requiring a new process observation.
- [ ] #3 Regression coverage exercises adoption, disappearance, expiry, restart and fresh admission without manually seeding terminal output state.
- [ ] #4 Cleanup preserves observe-only behavior, never signals adopted processes, and leaves active or unverified owners intact.
<!-- AC:END -->
