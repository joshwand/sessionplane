---
id: TASK-45
title: >-
  sidebar/daemon/tab-title - session title needs to be updated without manual
  refresh
status: Done
assignee:
  - '@claude'
created_date: '2026-08-31 00:10'
updated_date: '2026-11-21 01:58'
labels: []
dependencies: []
ordinal: 1000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
when agent session gets a name, either by user doing /rename or if the agent does it automatically, it should reflect immediately in the tab title and the sidebar
<!-- SECTION:DESCRIPTION:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Root cause: tab title (chat-panel.ts setPanelTitle) and sidebar (sidebarView.upsert) already react to session.updated. Codex already publishes on thread/name/updated (server.ts codexPool.subscribe). Claude gap: SessionFeed.drainOnce drops custom-title/ai-title/summary lines, and nothing re-reads the title while a session runs; status broadcasts reuse lastPublished.
1. D1 feed.ts: onTitleMarker callback for live custom-title/ai-title/summary lines; test feed-title-marker.test.ts.
2. D2 server.ts: single SessionFeed construction helper wiring onTitleMarker -> debounced invalidate + pushSessionUpdate; republish on Claude runner idle; tests in session-publish.test.ts.
3. D3 server.ts onObserverChange: invalidate before re-push for external sessions.
4. Verify Claude /rename behaviour in SDK-hosted CLI; manual check tab+sidebar update.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[d0f06d1f-8659-410f-abe0-b105855e04ed] Investigation done (Opus plan agent). Open: whether headless Claude CLI writes custom-title on /rename; Codex path not reproduced live.

[d0f06d1f-8659-410f-abe0-b105855e04ed] User decisions: custom-title beats ai-title (keep store rule); verify headless Claude /rename writes custom-title after D2, follow-up task if not; only sessions with open tabs matter, so D3 (external-session refresh) is dropped.

[d0f06d1f-8659-410f-abe0-b105855e04ed] D1 merged to main (4e6309e; branch worktree-agent-a6a978980850591e4, commit b6f23d4): SessionFeed.onTitleMarker fires once per drain for live custom-title/ai-title/summary lines; feed-title-marker.test.ts 4/4 pass, daemon tsc clean. Agent full-suite run in its fresh worktree showed 30 failures in job/singleton tests; baseline check on main in progress. D2 (server.ts push) started in a new worktree.

[d0f06d1f-8659-410f-abe0-b105855e04ed] On main after D1 merge: feed-title-marker/feed-lifetime/feed-sidecars 16/16 pass; the six job/singleton files that failed in the fresh worktree pass 55/55 on main, so those failures came from missing build artifacts in the worktree, not D1.

[d0f06d1f-8659-410f-abe0-b105855e04ed] D2 committed on worktree-agent-a45e647da2f76d5c4 (149ac8e): createSessionFeed helper wires onTitleMarker -> 250ms debounced invalidate + pushSessionUpdate; Claude idle status broadcast re-reads disk when transcript mtime > lastActivityAt. claude-title-live.test.ts 4 tests; agent reports 29/29 across related files, tsc clean. /rename finding: Claude composer does not support /rename (commands.ts lists it only for Codex; sessions.command rejects non-Codex), so a typed /rename goes to the SDK as a plain prompt; unknown whether CLI writes custom-title headless. Adversarial review in progress.

[d0f06d1f-8659-410f-abe0-b105855e04ed] Adversarial review (Sonnet): goal holds (fresh rescan, live status preserved, feeds live while tab open, one publish per burst, Codex untouched). Moderate: idle refresh fired on nearly every turn end, forcing a full store scan before the idle status publish; being removed, since open tabs are covered by the feed. Known store limitation, out of scope: scanSessionMeta reads head+tail windows only, so on a large transcript an old custom-title in the unread middle can lose to a newer ai-title.

[d0f06d1f-8659-410f-abe0-b105855e04ed] D2 merged to main (branch worktree-agent-a45e647da2f76d5c4, commits 149ac8e + b730f17; idle refresh removed after review; added precedence and running-status tests). On main: daemon tsc clean; full workspace suite exit 0: protocol 66, session-view 75, transcript 213, webview 970, daemon 1171 (+5 skipped), extension 473. Docs: added "Live session titles" to _memory/basicTruths/systemArchitecture.md; no design file covers session titles, so none updated. Remaining: live check in the extension (open Claude tab, title line appended by CLI auto-title or terminal /rename -> tab + sidebar update). Claude /rename from our composer is unsupported (Codex only); follow-up only if requested.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-04 05:39
---
executor: claude
session: d0f06d1f-8659-410f-abe0-b105855e04ed
starting: investigate why session titles (Claude/Codex rename, auto-naming) do not propagate live to tab title and sidebar
---
<!-- COMMENTS:END -->
