---
id: TASK-137
title: Linkify project file paths in agent chat Markdown
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-20 05:17'
updated_date: '2026-11-20 05:18'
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
- [ ] #1 Absolute paths and paths relative to the session cwd that appear in assistant Markdown prose or inline code become clickable when they name an existing regular file inside the session's project directory
- [ ] #2 Optional :line (and :line:col) suffixes are preserved and open the file at that line via the existing openFile bridge
- [ ] #3 Paths outside the project directory, non-existent paths, directories, text inside existing links, and fenced code blocks are not linkified
- [ ] #4 Existence is verified by the extension host against the filesystem, not guessed in the webview; results are cached so re-renders do not re-query
- [ ] #5 Unit tests cover host-side verification and webview linkification; workspace build and test suite pass
- [ ] #6 chat-markdown-media design and systemArchitecture reconciled with what was built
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

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-20 05:18
---
executor: claude
session: ffc69768-46d5-4ddd-81d4-06f30652cf94
starting: split into host-side path verification and webview linkification; delegating both to Sonnet agents in worktrees
---
<!-- COMMENTS:END -->
