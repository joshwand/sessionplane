---
id: TASK-134
title: >-
  Cache per-transcript session metadata so session listing stops rescanning
  every transcript
status: Done
assignee:
  - '@claude'
created_date: '2026-11-05 19:52'
updated_date: '2026-11-05 20:04'
labels:
  - daemon
  - performance
dependencies: []
type: bug
ordinal: 252152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The vsagent daemon holds 10-30% CPU continuously (observed 2026-11-05 on daemon build 638768e, 8-day uptime, about 2 GB footprint). ClaudeStore.scanAllSessions (packages/transcript/src/store.ts) calls scanSessionMeta for every transcript under ~/.claude/projects, reading up to 256 KB head plus 256 KB tail of each file with no per-file cache. SessionCatalog.allSessions (packages/daemon/src/sessions.ts) caches the whole list for only LIST_CACHE_TTL_MS = 5s, so each caller after expiry triggers a full rescan. With 1,136 transcripts that is about 324 MB read and decoded per scan. lsof showed 20-284 transcript fds open at any moment, 178 distinct files (mostly unchanged for days) within ~3s, and one file open many times concurrently, suggesting overlapping scans (invalidate() lets a new scan start while an older one is in flight).

Outcome: a scan re-reads only transcripts whose size or mtime changed; unchanged files cost one stat.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 scanSessionMeta results are cached per transcript path keyed by size and mtimeMs; an unchanged file is not opened on rescan
- [ ] #2 A changed, new, or deleted transcript is reflected on the next scan exactly as before (titles, counts, cwd, lastToolUse, completeness/observed semantics preserved)
- [ ] #3 Cache entries for transcripts that no longer exist are evicted
- [ ] #4 Unit tests cover cache hit (no read), invalidation on size change, invalidation on mtime change, and eviction
- [ ] #5 Measured: a warm rescan of the real ~/.claude/projects store reads no transcript bytes when nothing changed; before/after scan time reported
- [ ] #6 pnpm -r test passes; transcript-search / state-refresh designs and systemArchitecture reviewed and updated if affected
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Cache scanSessionMeta results per path in ClaudeStore keyed by stat size+mtimeMs; evict on successful listings that no longer show the file; never cache failures.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Implemented ClaudeStore.metaCache in packages/transcript/src/store.ts: per-path cache of successful scanSessionMeta results keyed by stat size and mtimeMs; a hit costs one stat and no open. Failed reads are never cached. Cached meta is returned as a shallow copy. scanAllSessions evicts entries missing from a successfully listed project dir, or under a project dir missing from a successful projects listing; failed listings keep entries. Tests: packages/transcript/test/store-meta-cache.test.ts, 6 tests (hit proven by swapping same-length content with restored mtime, size change, mtime change, deleted file, removed project dir, copy isolation). Transcript package 219 tests pass. pnpm -r: protocol 66, session-view 75, transcript 219, webview 1022 pass. Daemon (27) and extension (6) failures on first run were unbuilt artifacts; after building daemon the 5 failing daemon files pass 42/42; extension packaging and sidebar-view tests need an extension build and were not rerun. Bench on real ~/.claude/projects (1136 sessions): cold 1516ms, warm 91ms and 90ms. Docs reviewed: no statement is wrong; optional additions listed in the final report.

[9ddac880-2594-4139-8033-db8f313c01b4] Orchestrator review: diff reviewed (meta derives only from transcript bytes; no caller mutates nested meta). Merged as 54bf037 (branch 1fcba79, 459696f; task-file add/add conflict resolved to branch copy). On merged main after pnpm build: pnpm -r test all green: protocol 66, session-view 75, transcript 241, webview 1077, daemon 1263 (+5 skipped), extension 664. AC5 evidence is indirect: unit test proves an unchanged file is not re-read; real-store bench cold 1516 ms vs warm 90 ms; bytes read not instrumented. Docs: systemArchitecture.md gained a Session listing cost paragraph; transcript-search.md and state-refresh.md remain accurate. Running daemon (build 638768e) keeps old behavior until the extension is reinstalled and the daemon restarted.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-05 19:54
---
executor: claude (subagent). parent session: 9ddac880-2594-4139-8033-db8f313c01b4. starting: per-file metadata cache in ClaudeStore
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[9ddac880-2594-4139-8033-db8f313c01b4] ClaudeStore now caches per-transcript session metadata keyed by size and mtime, so the daemon's 5 s session-list refresh stats unchanged transcripts instead of re-reading ~324 MB across 1,136 files. Warm scan 1516 ms -> 90 ms on the real store. Verified with 6 new unit tests and a green pnpm -r test on merged main.
<!-- SECTION:FINAL_SUMMARY:END -->
