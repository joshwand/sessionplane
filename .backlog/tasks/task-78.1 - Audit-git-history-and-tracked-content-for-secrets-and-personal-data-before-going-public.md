---
id: TASK-78.1
title: >-
  Audit git history and tracked content for secrets and personal data before
  going public
status: Done
assignee:
  - '@claude'
created_date: '2026-11-11 18:20'
updated_date: '2026-11-23 04:54'
labels: []
dependencies: []
parent_task_id: TASK-78
ordinal: 253152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The repo is going public with full history kept. Before visibility changes, every commit and every tracked file must be checked for credentials, tokens, emails, personal names, machine-specific home paths and private session content (transcript fixtures are scrubbed real transcripts). Current-tree issues are fixed here; anything that exists only in history is reported for a user decision (rewrite or accept).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A secret scanner (e.g. gitleaks) has been run over all commits on all branches and its findings triaged as real or false positive
- [x] #2 Transcript fixtures, _memory/, .backlog/, spikes/, docs/ and scripts/ have been reviewed for personal data and machine-specific paths
- [x] #3 Every real finding in the current tree is fixed, with fixture regeneration through scripts/scrub-fixture.mjs where fixtures are affected, and the test suite still passes
- [x] #4 History-only findings are listed with commit IDs and file paths in the task notes for a user decision
- [x] #5 A findings report (without reproducing any secret value) is recorded in the task notes
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[6e78991e-8150-4a9b-bd30-6be16b7fc01a] Audit by delegated agent, branch worktree-agent-a58c4884cc9763b88 commit 178022e (not merged). gitleaks with default rules and --redact over all refs (1240 commits scanned): 0 findings. A manual sweep found private content in the transcript fixtures (real sessions from two private projects: personal email, a third party's name and email, calendar data, a cloud account ID, home paths). The branch sanitizes the fixtures, 9 test/spike files and two comments. Orchestrator verified the branch on 2026-11-11: build ok, pnpm -r test all green (protocol 66, session-view 75, transcript 213, webview 1022, daemon 1260 + 5 skipped, extension 502). Blocking merge: the new sanitize-identity.mjs hard-codes the private identifiers it removes, so merging it would publish them; the rules must move to an untracked local file and the branch must be squashed so the identifiers never reach main. Still open in the current tree: home paths in 13 .backlog task files, and a private project name in _memory/knowledgeBase/reference/Agent Hub.dc.html (the agent missed this one). History-only exposure: the fixture commits before the scrub, older test/spike/_memory/.backlog home paths, and the private project name in .backlog history. Rewrite or accept is a user decision. All commits carry the owner's author email.

[6e78991e-8150-4a9b-bd30-6be16b7fc01a] User decision: rewrite history (tracked as a separate subtask) and keep the author email. Remaining here: move sanitizer rules out of the tracked script into an untracked rules file, then merge.

[6e78991e-8150-4a9b-bd30-6be16b7fc01a] Sanitizer rules moved to an untracked rules file (default ~/.config/vsagent/identity-rules.txt, or VSAGENT_IDENTITY_RULES; filter-repo --replace-text format, 31 rules); scrub-fixture.mjs fails if the file is missing; example rules file tracked. Branch squashed to 16c1110; orchestrator applied every rule to the commit's added lines and message: zero hits except placeholder addresses. Merged to main as cf07e73. Orchestrator verification on merged main: build ok; pnpm -r test green (protocol 66, session-view 75, transcript 241, webview 1086, daemon 1293 + 5 skipped, extension 680). gitleaks re-run over --all: 1257 commits scanned, no leaks; git rev-list --all --no-merges gives 1259 (merge commits are not scanned by gitleaks). AC3 is still open: the private project name remains in packages/transcript/src/store.ts, two transcript/session-view tests and Agent Hub.dc.html, and home paths remain in 13 .backlog files. All are rule matches that the TASK-78.6 rewrite cleans at the tip, so this task stays open until it does.

[6e78991e-8150-4a9b-bd30-6be16b7fc01a] AC3 is met by the TASK-78.6 rewrite, which cleaned the remaining current-tree identifiers (store.ts, two tests, Agent Hub.dc.html, 13 .backlog files). On rewritten main, check:fixtures reports 0 findings, and the rule scan finds no matches outside LICENSE.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[6e78991e-8150-4a9b-bd30-6be16b7fc01a] Audited history and the tracked tree for secrets and personal data. gitleaks found nothing. Private fixture content and identifiers were removed: current-tree fixes merged under this task, the rest by the TASK-78.6 rewrite, with private fixtures replaced under TASK-78.7. Sanitizer rules live in an untracked rules file, and check:fixtures guards new fixtures.
<!-- SECTION:FINAL_SUMMARY:END -->
