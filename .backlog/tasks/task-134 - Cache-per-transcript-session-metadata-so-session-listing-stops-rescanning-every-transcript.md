---
id: TASK-134
title: >-
  Cache per-transcript session metadata so session listing stops rescanning
  every transcript
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-05 19:52'
updated_date: '2026-11-05 19:54'
labels:
  - daemon
  - performance
dependencies: []
type: bug
ordinal: 252152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The vsagent daemon holds 10-30% CPU continuously (observed 2026-11-05 on daemon build 484a4d2, 8-day uptime, about 2 GB footprint). ClaudeStore.scanAllSessions (packages/transcript/src/store.ts) calls scanSessionMeta for every transcript under ~/.claude/projects, reading up to 256 KB head plus 256 KB tail of each file with no per-file cache. SessionCatalog.allSessions (packages/daemon/src/sessions.ts) caches the whole list for only LIST_CACHE_TTL_MS = 5s, so each caller after expiry triggers a full rescan. With 1,136 transcripts that is about 324 MB read and decoded per scan. lsof showed 20-284 transcript fds open at any moment, 178 distinct files (mostly unchanged for days) within ~3s, and one file open many times concurrently, suggesting overlapping scans (invalidate() lets a new scan start while an older one is in flight).

Outcome: a scan re-reads only transcripts whose size or mtime changed; unchanged files cost one stat.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 scanSessionMeta results are cached per transcript path keyed by size and mtimeMs; an unchanged file is not opened on rescan
- [ ] #2 A changed, new, or deleted transcript is reflected on the next scan exactly as before (titles, counts, cwd, lastToolUse, completeness/observed semantics preserved)
- [ ] #3 Cache entries for transcripts that no longer exist are evicted
- [ ] #4 Unit tests cover cache hit (no read), invalidation on size change, invalidation on mtime change, and eviction
- [ ] #5 Measured: a warm rescan of the real ~/.claude/projects store reads no transcript bytes when nothing changed; before/after scan time reported
- [ ] #6 pnpm -r test passes; transcript-search / state-refresh designs and systemArchitecture reviewed and updated if affected
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-05 19:54
---
executor: claude (subagent). parent session: 9ddac880-2594-4139-8033-db8f313c01b4. starting: per-file metadata cache in ClaudeStore
---
<!-- COMMENTS:END -->
