---
id: TASK-149.7
title: GitHub Actions workflow for cloud verification runs
status: Done
assignee:
  - '@claude'
created_date: '2026-11-27 04:33'
updated_date: '2026-11-27 05:43'
labels: []
dependencies:
  - TASK-149.4
references:
  - _memory/knowledgeBase/designs/cloud-verification.md
parent_task_id: TASK-149
ordinal: 281152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
workflow_dispatch workflow that runs the verify-cloud script on a GitHub runner against a chosen branch and checklist, with credentials from repository secrets, and uploads the run artifacts. Design: _memory/knowledgeBase/designs/cloud-verification.md
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 workflow_dispatch inputs: branch (or ref) and checklist text; no other triggers
- [x] #2 Builds the VSIX from the ref, runs the verify-cloud script, and uploads MP4, screenshots, logs and report.json as workflow artifacts
- [x] #3 E2B_API_KEY and the Claude credential come from repository secrets and never appear in logs
- [x] #4 One dispatched run against main completes and its artifacts are inspected
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[a2e64c46-81e2-4890-a394-c67bac0714a8] Workflow and buildDriverEnv by Sonnet worktree subagent; branch worktree-agent-a0f30def74ada3058 (ac6fd67) merged as b901de5 and pushed. actionlint v1.7.12 clean (checksum verified); test:verify-run 11 pass; pnpm -r test passed in the worktree. Dispatched run https://github.com/joshwand/vsagent/actions/runs/45947178724 succeeded (2m35s): 3/3 pass, driver 10 turns $0.074, MP4 44.5 s. Orchestrator downloaded the artifact, inspected 004-session-opened.png, and grepped JSON/logs for token strings (none). Follow-up: actions pinned at v4 trigger the Node 20 deprecation warning. Docs: cloud-verification.md GitHub Actions workflow section; systemArchitecture.md unchanged (developer tooling).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-27 05:20
---
executor: claude
session: a2e64c46-81e2-4890-a394-c67bac0714a8
starting: credential chosen = Pro token from claude setup-token as CLAUDE_CODE_OAUTH_TOKEN secret; delegating workflow authoring to a Sonnet worktree agent. Dispatch test needs the workflow pushed to main and secrets set by the user.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added the dispatch-only verify-cloud GitHub Actions workflow (inputs via env, secrets scoped to the run step, pinned Claude CLI, placeholder check, always-uploaded artifact) and passed the subscription OAuth token through to the driver. Verified by actionlint, unit tests and a successful dispatched run whose artifact was downloaded and reviewed.
<!-- SECTION:FINAL_SUMMARY:END -->
