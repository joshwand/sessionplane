---
id: TASK-149.8
title: Verification evidence as markdown in the Backlog task
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-27 05:34'
updated_date: '2026-11-27 05:47'
labels: []
dependencies:
  - TASK-149.7
references:
  - _memory/knowledgeBase/designs/cloud-verification.md
parent_task_id: TASK-149
ordinal: 283152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Every verify-cloud run produces readable evidence in the Backlog task it verifies: a checklist table (status, note, inline image of the cited screenshot) plus links to the MP4 and report.json. Decisions: cited PNGs are committed to a tracked folder (docs/verify-evidence/<TASK>/<run-id>/); the MP4 is not committed: local runs link to it in the untracked .verify-runs/ directory, CI runs link to the workflow artifact (expires, needs GitHub login); the run script appends the evidence to the task notes itself; --task TASK-ID is required unless --no-task is passed; CI evidence reaches the task through a local attach command that downloads the workflow artifact. Design: _memory/knowledgeBase/designs/cloud-verification.md
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 run.mjs requires --task TASK-ID and exits with a usage error when neither --task nor --no-task is given
- [ ] #2 Each run writes evidence.md in the run dir with a per-item table (status, note, inline cited screenshot) and links to the MP4 and report.json
- [ ] #3 Cited PNGs are copied to docs/verify-evidence/<TASK>/<run-id>/ and the evidence is appended to the task notes via the backlog CLI with image paths that render from the task file
- [ ] #4 pnpm verify-cloud:attach <gh-run-id> --task TASK-ID downloads a CI run artifact and attaches it the same way
- [ ] #5 One local run and one CI run are attached to a real task and the rendered task shows the images
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-27 05:47
---
executor: claude
session: a2e64c46-81e2-4890-a394-c67bac0714a8
starting: part (a) evidence writer, --task/--no-task, local attach to a real task; part (b) CI attach command afterwards. PR-triggered flow split to TASK-149.9.
---
<!-- COMMENTS:END -->
