---
id: TASK-88
title: Gate releases on verification and repair stale settings assertion
status: Done
assignee:
  - '@codex'
created_date: '2026-09-21 18:02'
updated_date: '2026-09-21 18:10'
labels: []
dependencies: []
type: bug
ordinal: 184152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The v0.3.0 workflow failed on an outdated settings message assertion. Local release commands must reject failing checks before changing versions or pushing tags.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Settings inapplicability test matches the current component contract and passes.
- [x] #2 Release commands run typecheck, build, and tests before version commits or tags; failures prevent release side effects.
- [x] #3 Regression coverage proves release checks stop failed releases and preserve successful ordering.
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Correct settings assertion in isolated worktree. 2. Add release verification and regression coverage in separate worktree. 3. Review, run build and full tests, merge, reconcile documentation.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[delegated settings-test; parent session 01a0c51e-f881-7cb2-9f0a-23b1268e8931; child session unavailable] Fixing stale SettingsPanel expectation in isolated branch /private/tmp/vsagent-settings-test.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931] Integrated de154b5 and f217352 preserving worktree ancestry. Parent verification: typecheck and build passed; webview 887, protocol 49, session-view 73, transcript 213, extension 408 tests passed. Initial full run had 11 daemon failures under parallel load; single-worker daemon rerun passed 983 with 5 skipped and one timeout; remaining job-output-budget file passed all 9 tests in isolation at unchanged timeout. No daemon code changed. Four release regression cases execute the actual script in isolated repositories and local remotes. Updated README and _memory/basicTruths/theTechContext.md; reviewed systemArchitecture.md and designs, no component contracts or architecture changed.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-21 18:02
---
executor: codex
session: 01a0c51e-f881-7cb2-9f0a-23b1268e8931
starting: delegated stale assertion and release verification gate in isolated worktrees.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0c51e-f881-7cb2-9f0a-23b1268e8931] Fixed stale settings assertion and gated all release bump commands on typecheck, build, and test before release mutations. Regression tests cover each failed check and successful release ordering. All package tests covered successfully across full and focused reruns; original full run encountered unrelated daemon timing failures. No release published.
<!-- SECTION:FINAL_SUMMARY:END -->
