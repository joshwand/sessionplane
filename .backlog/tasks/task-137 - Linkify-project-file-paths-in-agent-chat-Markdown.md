---
id: TASK-137
title: Linkify project file paths in agent chat Markdown
status: Pending Review
assignee:
  - '@claude'
created_date: '2026-11-20 05:17'
updated_date: '2026-11-20 07:22'
labels: []
dependencies: []
type: feature
ordinal: 260152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
When an agent mentions a file path in prose or inline code without making it a Markdown link, the chat should still let the user click it to open the file. Only paths that actually exist inside the session's project directory become links, so ordinary text and non-existent paths are left alone. Builds on the existing openFile link handling (TASK-54, TASK-85) and the host-side path resolution used for Markdown images (chat-markdown-media design).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Absolute paths and paths relative to the session cwd that appear in assistant Markdown prose or inline code become clickable when they name an existing regular file inside the session's project directory
- [x] #2 Optional :line (and :line:col) suffixes are preserved and open the file at that line via the existing openFile bridge
- [x] #3 Paths outside the project directory, non-existent paths, directories, text inside existing links, and fenced code blocks are not linkified
- [x] #4 Existence is verified by the extension host against the filesystem, not guessed in the webview; results are cached so re-renders do not re-query
- [x] #5 Unit tests cover host-side verification and webview linkification; workspace build and test suite pass
- [x] #6 chat-markdown-media design and systemArchitecture reconciled with what was built
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Protocol: webview posts {type:"resolvePaths", requestId, paths: string[]} (raw candidates, no line suffix); host replies {type:"pathsResolved", requestId, resolved: Record<candidate, absolutePath>} containing only regular files whose realpath lies inside the realpath of the session root.
1. Extension host (chat-panel.ts + new helper module): handle resolvePaths using sessionRoots, realpath containment, cap per request, tests.
2. Webview (bridge.ts types, markdown.tsx, new markdown-paths module): detect candidates in sanitized HTML text nodes and inline code (skip a, pre), request + cache per path, rewrite verified ones as <a href="/abs:line"> so the existing click handler opens them; tests.
3. Merge both, run workspace build/tests, reconcile chat-markdown-media.md and systemArchitecture.md.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[ffc69768-46d5-4ddd-81d4-06f30652cf94] Host half done on branch worktree-agent-a519dd14c8f25b5db: new packages/extension/src/resolve-paths.ts (realpath containment, regular files only, MAX_RESOLVE_PATHS=200, concurrency 16) and resolvePaths dispatch in chat-panel.ts. Agent worktrees were created from stale v0.4.5 (f8450ea); orchestrator rebased the host branch onto main, resolved chat-panel.ts conflicts with readImage/fetchImage, renamed its helper to isRemoteLocation to avoid clashing with image-reader isNetworkPath, and added a stillOpen guard on the reply. Verified: resolve-paths.test.ts 7/7, extension tsc clean. No chat-panel-level dispatch test yet. Webview half still running.

[ffc69768-46d5-4ddd-81d4-06f30652cf94 / webview-agent] Webview half done on branch worktree-agent-aacb3db521e541f75 (7ea2141): new markdown-paths.ts (DOM walk of sanitized HTML skipping a/pre/svg/image placeholders, per-candidate cache, batched resolvePaths of up to 100), Markdown wiring, bridge types, click handler accepts :line:col. markdown-paths.test.tsx 7/7; webview suite 1079 passed, summary-agreement.test.ts failed to import unbuilt @vsagent/transcript in the worktree. Orchestrator confirmed one session per chat panel (ChatPanel.panels keyed by sessionId), so a module-level cache is session-scoped.

[ffc69768-46d5-4ddd-81d4-06f30652cf94] Adversarial Sonnet review found no XSS or containment escape. It found two bugs: permanent caching of missing answers, and an empty reply indistinguishable from unavailable. Both were fixed in 7852961 (MISSING_RETRY_MS=10s re-query; pathsResolved {unavailable:true}). Not addressed: Windows drive paths, and each host reply re-parsing every mounted Markdown component (a performance cost, not a loop). Merged to main by fast-forward of task-137-integration (merge 7a78b54 of both agent branches, plus 7852961). Full workspace build passed and pnpm -r test passed: protocol 66, session-view 75, transcript 247, webview 1095, daemon 1293 (+5 skipped), extension 697. Updated chat-markdown-media.md (new file path links section) and systemArchitecture.md (Chat Markdown media paragraph).

[ffc69768-46d5-4ddd-81d4-06f30652cf94] The user reported that ~/ paths were not linkified, and chose to widen the scope to the project dir plus the home dir. Commit 7a7bba3 (fast-forwarded to main) makes resolve-paths.ts expand ~ and ~/; ~user is rejected. It also accepts realpaths inside the session root or the home realpath, and falls back to root-only when home is unreadable. resolve-paths.test.ts passes 13/13, and the extension build passes with 703/703 tests. Updated chat-markdown-media.md and systemArchitecture.md.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-20 05:18
---
executor: claude
session: ffc69768-46d5-4ddd-81d4-06f30652cf94
starting: split into host-side path verification and webview linkification; delegating both to Sonnet agents in worktrees
---

created: 2026-11-20 07:20
---
executor: claude
session: ffc69768-46d5-4ddd-81d4-06f30652cf94
starting: user reported ~/ paths not linkified; user chose to widen scope to project dir plus home dir. Adding ~ expansion and home-dir containment.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[ffc69768-46d5-4ddd-81d4-06f30652cf94] Agent prose and inline code now link file paths that the extension host confirms are regular files inside the session root or the home directory. ~/ paths, relative paths and :line[:col] suffixes are supported, and links open through the existing openFile bridge. Verified with unit tests (resolve-paths.test.ts, markdown-paths.test.tsx) and green workspace and extension test runs. A live check in a VS Code chat panel is still outstanding.
<!-- SECTION:FINAL_SUMMARY:END -->
