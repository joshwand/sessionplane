---
id: TASK-151
title: Linkify directory paths in agent chat Markdown and open them as a quick-pick
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-26 08:04'
updated_date: '2026-11-26 08:15'
labels: []
dependencies:
  - TASK-137
ordinal: 280152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Agent prose often names directories (for example ~/.cache/verify-studio/evidence/20261125-233618/). TASK-137 deliberately left directories plain text (its AC #3). The user has decided directories should become links too, with or without a trailing slash, under the same rules as files: they must exist and their real path must be inside the session root or the home directory. Clicking a directory link shows a VS Code quick-pick of the directory's contents. Choosing a file opens it the way file links already open; choosing a subdirectory opens a quick-pick of that subdirectory. Supersedes the directory exclusion in TASK-137 AC #3.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A path to an existing directory inside the session root or home becomes a link, written with or without a trailing slash (for example ~/.cache/foo/ and ~/.cache/foo)
- [ ] #2 Directory paths outside the session root and home, and non-existent directory paths, stay plain text
- [ ] #3 Clicking a directory link shows a quick-pick of the directory's entries, with directories listed separately from files
- [ ] #4 Picking a file opens it in an editor; picking a subdirectory shows a quick-pick of that subdirectory, still subject to the root/home containment check
- [ ] #5 File linkification behavior from TASK-137 is unchanged (existing tests pass)
- [ ] #6 Unit tests cover the tokenizer accepting trailing slashes and the resolver accepting directories; the chat-markdown-media design reflects directory links
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[72b8af2b-3c64-48d8-b1c9-8d7c1a64d950] Implemented by a Sonnet subagent (branch worktree-agent-a00c2161667ceb4b2, commit e872a7d), merged to main as db28bfc. The tokenizer accepts one trailing slash and strips it from the host candidate. The resolver accepts directories under the same root/home containment. New directory-pick.ts shows a quick-pick that lists subdirectories first and descends into them, and it rechecks containment for each directory and each picked file. Bare single-word names without a slash (e.g. "packages") are still not candidates. resolve-paths test "~ resolves to {}" now expects the home dir. Docs: chat-markdown-media.md path-link section and the systemArchitecture.md path-links sentence are updated. Verified on main: typecheck is clean and pnpm -r test is all green (webview 1191, extension 748, daemon 1319+5 skipped, transcript 257, session-view 75, protocol 85). Left: a live click check in a VS Code chat panel.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-26 08:04
---
executor: claude
session: 72b8af2b-3c64-48d8-b1c9-8d7c1a64d950
starting: delegating implementation to a Sonnet agent in a worktree
---
<!-- COMMENTS:END -->
