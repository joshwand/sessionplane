---
id: TASK-143.4
title: Add a starred and recent model shortlist stored by the daemon
status: Pending Review
assignee:
  - '@claude'
created_date: '2026-11-21 20:09'
updated_date: '2026-11-22 02:57'
labels: []
dependencies:
  - TASK-143.3
documentation:
  - _memory/knowledgeBase/designs/model-picker.md
parent_task_id: TASK-143
ordinal: 268152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The composer picker should open to a short list for large catalogs: the current model, starred models and recently used models, with the full catalog reachable by typing. Stars and recents are usage state stored by the daemon, keyed by profile ID (by provider for unprofiled sessions), so the VS Code and web clients share them.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The daemon persists starred and recent model IDs per profile and delivers them with the model list, re-sending on change
- [x] #2 Setting a model on a session records it as a recent for that profile, capped at a named limit
- [x] #3 Stars can be toggled from the composer and settings pickers and survive a daemon restart
- [x] #4 For catalogs above a named threshold, the composer empty-query view shows current, starred, then recent models; any query searches the full catalog
- [x] #5 The settings picker lists the full catalog with starred models first
- [x] #6 A starred or recent ID no longer in the catalog stays selectable and is marked as a saved ID
- [x] #7 Daemon and webview tests cover persistence, ordering and the threshold boundary
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Contract: shortlist key is {profileId} for profiled sessions, {provider} otherwise. Protocol constants MODEL_PICKER_SHORTLIST_THRESHOLD = 25 and MODEL_PICKER_RECENTS_LIMIT = 5. RPCs models.shortlist.get {key} -> {starred, recents} and models.shortlist.star {key, modelId, starred}; notification models.shortlistChanged {key, starred, recents} to all connections; capability modelShortlist {rpcVersion: 1}. Delivery deviates from the design's 'with the model list' at the RPC level: profiled catalogs come from the extension, so the extension fetches the shortlist and attaches it to the composer models message and the settingsModels message.
1. Slice A (protocol, daemon, session-view message types): persisted model-shortlist.json store (atomic writes like model-list-store), record a recent in setRunnerModel (covers setModel and resume with model) and on create with an explicit model, star RPC, change notification, capability; daemon tests for persistence across restart, recents order and cap, star toggle, notification.
2. Slice B (extension, after A): fetch shortlist alongside models for composer and settings, forward star toggles, re-post on models.shortlistChanged, degrade without the capability; extension tests.
3. Slice C (webview incl. bridge.ts, parallel with B): star toggle in ModelCombobox rows, composer shortlist view above the threshold, settings starred-first, saved-ID marking for starred/recent IDs not in the catalog; webview tests at the threshold boundary.
4. After each: adversarial Sonnet review, full build and suite, --no-ff merge, reconcile model-picker.md and systemArchitecture.md, log here.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[a93f2ca5-ecfb-4e92-af21-258279a7445f] Slice A merged as e133bca (5debcf9 types, 0f416d9 store/RPCs/notification/capability, 1d78627 capability test updates, 73cd6ca trim/blank handling and extension type fix). Recents recorded in setRunnerModel (setModel, resume onto attached runner), after resume attach (key from params.profile), and after sessions.create with explicit model. capabilities is now always present. Review: no significant defects; left as-is: no pruning of entries for deleted profiles; resume without a profile records under provider (runner is unprofiled then). Full build and suite: protocol 85, session-view 75, transcript 247, webview 1155, daemon 1319 (+5 skipped) on rerun, extension 719. First full run had runner-rpc.test.ts fail to load once; it passed alone and in the daemon rerun. Slices B (extension) then C (webview) run sequentially: both need a new session-view settings message, and disk is low.

[a93f2ca5-ecfb-4e92-af21-258279a7445f] Slice B merged (edb8149 relay, 9913ee2 webview narrowing for the new settingsModelShortlist message, 2699365 review fixes). Composer: modelShortlist message after each models post and on models.shortlistChanged for the panel key; toggleModelStar -> models.shortlist.star. Key is {profileId} when resolved, else the session's recorded activeProfileId, else {provider}. Capability cached per connection in the chat panels, cleared on resubscribeAll; settings-service still calls daemon.status per loadModels/toggle (no reconnect hook). Review found a stale unprofiled models.list overwriting the key after a profile switch and a leaked key on close; fixed with tests. Full build and suite: protocol 85, session-view 75, transcript 247, webview 1155, daemon 1319 (+5 skipped), extension 738.

[a93f2ca5-ecfb-4e92-af21-258279a7445f] Slice C1 merged (1d5f376, 2520e91, 9641d96, d439600, 8366cbc, 3dd0cab): ModelCombobox starred/onToggleStar (star at row edge, Alt+S by code without ctrl/meta/shift), shortlistIds view with a non-selectable "Type to search all N models" footer, saved-ID rows, unstarred rows kept until close; composer passes shortlistIds above MODEL_PICKER_SHORTLIST_THRESHOLD; App applies modelShortlist only when its key matches the current profile (key added to the composer message so profiles/shortlist order does not matter). Review fixes: footer active when only row, AltGr+S, stale shortlist after a profile switch, row jump on unstar, setsize counting the footer. Visual fixture case ?open=shortlist checked in Chromium. Full build and suite: protocol 85, session-view 75, transcript 250, webview 1179, daemon 1319 (+5 skipped), extension 738.

[a93f2ca5-ecfb-4e92-af21-258279a7445f] Slice C2 merged as feb841a (3a2b625 settings stars and starred-first, bb6e0e8 saved flag for starred-but-missing IDs, Settings-level profile test, stale-refresh protection, failed-toggle revert via the current shortlist, shortlist keyed by scope and target only). Docs: designs/model-picker.md (status implemented, Shortlist section as implemented, delivery deviation recorded, remaining follow-ups) and basicTruths/systemArchitecture.md (Model lists) in 5a1ebac. Final full build and suite on main 5a1ebac: protocol 85, session-view 75, transcript 250, webview 1189, daemon 1319 (+5 skipped), extension 739, all passed. AC evidence: 1 daemon model-shortlist.test.ts (persistence, notification) and extension chat-panel-shortlist/settings tests (delivery, re-send on change); 2 daemon recents order/cap/record-path tests; 3 daemon restart test, composer and settings toggle tests; 4 model-combobox and composer-toolbar shortlist tests incl. 25 vs 26 boundary; 5 settings-shortlist starred-first test; 6 saved-ID tests in combobox, composer and settings; 7 the above. Unverified: behaviour in a real VS Code window.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-22 01:55
---
executor: claude
session: a93f2ca5-ecfb-4e92-af21-258279a7445f
starting: orchestrating three Sonnet briefs (daemon+protocol, extension, webview)
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Starred and recent model shortlist: the daemon stores starred and recent model IDs per profile (per provider when unprofiled) in model-shortlist.json, records a recent whenever a model is set on a session, and serves models.shortlist.get/.star with a models.shortlistChanged broadcast. The extension relays it to the composer and settings. The combobox gains star toggles (click or Alt+S); the composer opens to current, starred and recent models above 25 entries; settings lists starred first; starred or recent IDs missing from the catalog stay selectable and are marked saved ID. Merges e133bca, fff7b0d, 3b25490, feb841a; docs 5a1ebac. Verified by daemon, extension and webview tests and the full workspace suite on main. A live check in VS Code remains. Session a93f2ca5-ecfb-4e92-af21-258279a7445f.
<!-- SECTION:FINAL_SUMMARY:END -->
