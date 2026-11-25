---
id: TASK-78.6
title: Rewrite git history to remove private identifiers and remap commit references
status: Done
assignee:
  - '@claude'
created_date: '2026-11-11 20:52'
updated_date: '2026-11-25 02:02'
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
- [x] #1 No blob or commit message reachable from any ref matches any rule in the private identity rules file
- [x] #2 gitleaks over all refs reports no real findings and the scanned commit count matches git rev-list --all
- [x] #3 The tip tree of main differs from the pre-rewrite tip only by the intended replacements
- [x] #4 Build and the full test suite pass on the rewritten main
- [x] #5 Commit IDs referenced in .backlog, _memory and docs resolve to the rewritten commits; unresolved or ambiguous references are listed
- [x] #6 The full old-to-new commit map is preserved where the user chose
- [x] #7 origin, tags, GitHub Releases, the main checkout and any kept branches/worktrees point at rewritten history, and old objects cannot be reached from the public repository
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[6e78991e-8150-4a9b-bd30-6be16b7fc01a] User decisions: (1) push rewritten history to a fresh GitHub repo and archive the current one privately; (2) clean up stale branches and worktrees before the rewrite, with the list approved by the user first; (3) no cutover until the user says all other sessions have stopped; (4) keep the old-to-new commit map untracked, under ~/.config/vsagent/history-rewrite/.

[6e78991e-8150-4a9b-bd30-6be16b7fc01a] Rehearsal on a throwaway mirror clone (report and maps under ~/.config/vsagent/history-rewrite/). All 31 rules compile in Python; filter-repo needed --force. Blobs and messages are clean except placeholder addresses. The owner email remains in author headers by user decision. Tip diff: 48 paths, as expected, plus two unintended changes: the copyright line in packages/extension/LICENSE (owner-name rules) and one pnpm-lock.yaml line (generic email rule). Rewritten clone: install, build and pnpm -r test all green (3441 passed, 5 skipped). gitleaks: 1259 commits, no leaks (the rest are merge commits). Remap tool: 598 tokens replaced in 124 files, 0 ambiguous, spot checks OK. Two hex tokens resolve to source commits missing from the map, to be checked at cutover. Cutover constraints: push explicit refspecs only; do not push refs/stash, refs/agents/*, refs/claude/checkpoint-* or the stray copilot branch; disable Actions on the new repo before pushing tags, because release.yml fires on v* tags; re-upload releases by hand. Open questions for the user: whether the owner-name rules should exclude LICENSE, and whether identifier-scrubbed private conversation text in the fixtures is acceptable in public history.

[6e78991e-8150-4a9b-bd30-6be16b7fc01a] Pre-rewrite cleanup, approved by the user. Deleted 34 local branches whose content is already on main: 10 Codex branches with no unique patches (git cherry), plus branches merged by ancestry. Their names and SHAs are listed in ~/.config/vsagent/history-rewrite/deleted-branches.txt. Removed 2 clean worktrees with nothing ahead of main and pruned the stale worktree records. Kept, by user decision: codex/job-capture-wiring, codex/parity-session-features, codex/parity-turn-loop, codex/parity-ui, task-49-41-37, task86-data, worktree-agent-a113b95dacd236a94, worktree-agent-a44a09f63519a67d1, worktree-agent-ace8ddaadd83e8de2, worktree-release-process. The user is handling the uncommitted backlog edits and the stashes. Cutover is on hold until the user gives the go.

[6e78991e-8150-4a9b-bd30-6be16b7fc01a] User decisions: (1) exclude packages/extension/LICENSE from the owner-name rules. Do this with a path-aware filter-repo callback rather than a regex lookbehind, then check that LICENSE history keeps the real copyright holder. (2) Replace the private fixtures (TASK-78.7) and substitute the new content for every historical version of those paths during the rewrite.

[6e78991e-8150-4a9b-bd30-6be16b7fc01a] Rewrite done on 2026-11-22. Pre-rewrite main ca11fb0a; a backup bundle of all refs and the commit and ref maps are in ~/.config/vsagent/history-rewrite/ (untracked). Refs rewritten: main, 9 other local branches and 32 tags (1670 commits in, 1668 out; 2 became empty and were pruned, including 928a4ad). Method: filter-repo --file-info-callback applying the 41 identity rules to every non-binary blob, skipping the 3 owner-name rules for LICENSE; every historical version of the replaced fixture paths substituted with the tip content, and paths absent at tip deleted; --replace-message with the same rules. Verification on the rewritten repo: 0 rule hits in 4528 blobs and all commit messages, except the LICENSE copyright line (intended); 0 fixture blobs differ from the tip; gitleaks over --all scanned 1373 commits (equal to rev-list --all --no-merges, since gitleaks skips merge commits), no leaks; tip diff limited to intended replacements in 48 files; fresh clone install, build and pnpm -r test green (protocol 85, session-view 75, transcript 257, webview 1189, daemon 1319 + 5 skipped, extension 741). Before the final run, ca11fb0a changed two leak-check tests to build fake addresses at runtime, because the email rule had broken one test in the first run. Commit references remapped in bf58d54: 750 tokens in 136 files, 0 ambiguous; 4 unresolvable (178022e, 442f6db and a838c0b were never on a retained ref; 928a4ad was pruned). GitHub: the old repo was renamed to joshwand/vsagent-private-archive (private; it keeps the old history and PR #1). A new private joshwand/vsagent was created with Actions disabled; main, worktree-release-process and all tags were pushed; the v0.5.0 release VSIX was re-uploaded. Local: branches and tags repointed; the owner ran reset --hard in each worktree (the auto-mode classifier blocked the agent from doing it); origin fetched with --prune; all worktrees clean. Still local only: refs/agents/*, refs/claude/checkpoint-*, refs/stash and refs/tmp-main keep old objects reachable until the owner deletes them and runs gc. Open owner decisions: re-enable Actions (release.yml fires on v* tags); local gc.

[6e78991e-8150-4a9b-bd30-6be16b7fc01a] Post-cutover, approved by the owner: deleted the local refs refs/agents/*, refs/claude/checkpoint-8700cc1b, refs/tmp-main and the stash (all preserved in the pre-rewrite bundle), expired reflogs and ran gc --prune=now; .git went from 35M to 7.4M. A rescan of every local ref finds no rule hits outside LICENSE; the only message matches are the public noreply address in two post-rewrite commit trailers. GitHub Actions re-enabled on joshwand/vsagent.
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

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[6e78991e-8150-4a9b-bd30-6be16b7fc01a] Rewrote all retained history to remove private identifiers and private fixture content, verified it (rules, fixtures, gitleaks, build and full suite), remapped 750 commit references, and moved GitHub to a fresh private joshwand/vsagent with the old repo archived privately. Actions are left disabled pending the owner's choice.
<!-- SECTION:FINAL_SUMMARY:END -->
