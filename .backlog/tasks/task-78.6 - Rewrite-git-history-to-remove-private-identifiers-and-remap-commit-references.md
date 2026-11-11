---
id: TASK-78.6
title: Rewrite git history to remove private identifiers and remap commit references
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-11 20:52'
updated_date: '2026-11-11 21:16'
labels: []
dependencies:
  - TASK-78.1
  - TASK-78.7
parent_task_id: TASK-78
ordinal: 258152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Old commits contain real private sessions in transcript fixtures plus home paths and a private project name in tests, spikes, _memory and .backlog. The user chose to rewrite this repository (not a fresh repo) and keep the author email. Every commit ID after the first rewritten blob changes, so commit references in .backlog, _memory and docs must be remapped to the new IDs, and the old-to-new map kept for lookup.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 No blob or commit message reachable from any ref matches any rule in the private identity rules file
- [ ] #2 gitleaks over all refs reports no real findings and the scanned commit count matches git rev-list --all
- [ ] #3 The tip tree of main differs from the pre-rewrite tip only by the intended replacements
- [ ] #4 Build and the full test suite pass on the rewritten main
- [ ] #5 Commit IDs referenced in .backlog, _memory and docs resolve to the rewritten commits; unresolved or ambiguous references are listed
- [ ] #6 The full old-to-new commit map is preserved where the user chose
- [ ] #7 origin, tags, GitHub Releases, the main checkout and any kept branches/worktrees point at rewritten history, and old objects cannot be reached from the public repository
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[6e78991e-8150-4a9b-bd30-6be16b7fc01a] User decisions: (1) push rewritten history to a fresh GitHub repo and archive the current one privately; (2) clean up stale branches and worktrees before the rewrite, with the list approved by the user first; (3) no cutover until the user says all other sessions have stopped; (4) keep the old-to-new commit map untracked, under ~/.config/vsagent/history-rewrite/.

[6e78991e-8150-4a9b-bd30-6be16b7fc01a] Rehearsal on a throwaway mirror clone (report and maps under ~/.config/vsagent/history-rewrite/). All 31 rules compile in Python; filter-repo needed --force. Blobs and messages are clean except placeholder addresses. The owner email remains in author headers by user decision. Tip diff: 48 paths, as expected, plus two unintended changes: the copyright line in packages/extension/LICENSE (owner-name rules) and one pnpm-lock.yaml line (generic email rule). Rewritten clone: install, build and pnpm -r test all green (3441 passed, 5 skipped). gitleaks: 1259 commits, no leaks (the rest are merge commits). Remap tool: 598 tokens replaced in 124 files, 0 ambiguous, spot checks OK. Two hex tokens resolve to source commits missing from the map, to be checked at cutover. Cutover constraints: push explicit refspecs only; do not push refs/stash, refs/agents/*, refs/claude/checkpoint-* or the stray copilot branch; disable Actions on the new repo before pushing tags, because release.yml fires on v* tags; re-upload releases by hand. Open questions for the user: whether the owner-name rules should exclude LICENSE, and whether identifier-scrubbed private conversation text in the fixtures is acceptable in public history.

[6e78991e-8150-4a9b-bd30-6be16b7fc01a] Pre-rewrite cleanup, approved by the user. Deleted 34 local branches whose content is already on main: 10 Codex branches with no unique patches (git cherry), plus branches merged by ancestry. Their names and SHAs are listed in ~/.config/vsagent/history-rewrite/deleted-branches.txt. Removed 2 clean worktrees with nothing ahead of main and pruned the stale worktree records. Kept, by user decision: codex/job-capture-wiring, codex/parity-session-features, codex/parity-turn-loop, codex/parity-ui, task-49-41-37, task86-data, worktree-agent-a113b95dacd236a94, worktree-agent-a44a09f63519a67d1, worktree-agent-ace8ddaadd83e8de2, worktree-release-process. The user is handling the uncommitted backlog edits and the stashes. Cutover is on hold until the user gives the go.

[6e78991e-8150-4a9b-bd30-6be16b7fc01a] User decisions: (1) exclude packages/extension/LICENSE from the owner-name rules. Do this with a path-aware filter-repo callback rather than a regex lookbehind, then check that LICENSE history keeps the real copyright holder. (2) Replace the private fixtures (TASK-78.7) and substitute the new content for every historical version of those paths during the rewrite.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-11 20:59
---
executor: claude
session: 6e78991e-8150-4a9b-bd30-6be16b7fc01a
starting: rehearsal rewrite in a throwaway mirror clone
---
<!-- COMMENTS:END -->
