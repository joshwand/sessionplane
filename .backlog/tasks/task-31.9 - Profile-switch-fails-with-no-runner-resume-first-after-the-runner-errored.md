---
id: TASK-31.9
title: Profile switch fails with 'no runner; resume first' after the runner errored
status: Done
assignee:
  - '@claude'
created_date: '2026-09-29 05:34'
updated_date: '2026-11-21 02:11'
labels: []
dependencies: []
references:
  - packages/extension/src/chat-panel.ts
parent_task_id: TASK-31
type: bug
ordinal: 214152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
After a Claude runner fails (for example a CLI 'Not logged in' error), the daemon removes the runner (packages/daemon/src/server.ts ~4389) but the extension's ChatPanel.resumed set in packages/extension/src/chat-panel.ts still lists the session. Selecting a provider profile in the composer calls ensureResumed, which is a no-op, and profiles.set then fails NotAttached: 'Could not switch provider profile: session X has no runner; resume first'. The send and setModel paths already recover from NotAttached; the setProfile path does not. Reported on v0.4.0 in a WSL remote window.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Switching profile on a session whose runner exited or errored after it was resumed resumes the session and completes the switch without a NotAttached error
- [x] #2 setProfile retries once after clearing the resumed entry when profiles.set returns NotAttached, matching the send path
- [x] #3 The resumed entry is cleared when a session update reports error, exited or done status
- [x] #4 Tests cover the errored-runner switch and fail against the pre-fix code
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. setProfile case: on NotAttached from profiles.set, delete resumed entry, ensureResumed, retry profiles.set once, matching send-path pattern at line ~1284; other failures keep existing error+revert handling.
2. routeSessionUpdate: when session.status is 'error' or 'done' (covers daemon 'exited', which maps to 'done' before reaching the extension per mapRunnerStatus in server.ts), delete session.sessionId from resumed. Verify this does not interfere with pendingModel handling (pendingModels keyed separately, read before resumed is touched).
3. Add tests to chat-panel-profile-switch.test.ts: (a) setProfile retries once and succeeds after resumed runner went away, (b) status error/done clears resumed so next action resumes. Prove new tests fail on pre-fix code by temporarily reverting the fix, running tests, capturing failure output, then restoring.
4. Run narrow vitest for the changed test file, then full extension test + build once.
5. Update _memory design/architecture only if needed (expect: no changes, since ensureResumed retry pattern already documented); record finding in task notes.
6. Commit at each checkpoint; append task notes with session id and progress.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[9653068d-f725-4252-83b7-33e3d740ccb8/subagent-31.9] Implemented in packages/extension/src/chat-panel.ts: (1) setProfile case now catches NotAttached from profiles.set, deletes the resumed entry, calls ensureResumed, and retries profiles.set once before falling through to the existing error/revert handling; (2) routeSessionUpdate now deletes the resumed entry when session.status is 'error' or 'done' (the daemon's 'exited' runner status maps to 'done' before reaching the extension, per mapRunnerStatus in server.ts, so this covers all three terms in AC3). pendingModels is untouched by this change and is still read/cleared only by ensureResumed. Added two tests to packages/extension/test/chat-panel-profile-switch.test.ts: one proving the NotAttached retry succeeds and calls sessions.resume, one proving routeSessionUpdate with status error/done clears resumed while leaving a pending model pick intact. Verified both new tests fail against pre-fix code by stashing the chat-panel.ts fix only, rerunning (2 failures, exact assertions: profileSetCalls 1 vs 2, resumed.has('s1') true vs false), then restoring the fix and confirming green (7/7). Full pnpm --filter vsagent test: 443 passed, 0 failed (workspace deps @vsagent/protocol, @vsagent/session-view, @vsagent/webview needed a one-time local build in this fresh worktree; unrelated pre-existing gap, not a regression). pnpm --filter vsagent run build: clean. Scope respected: only chat-panel.ts and its test file touched; no daemon/protocol/webview/settings-service/composer-profiles.ts/profile-preferences.ts changes. _memory not edited per brief; recommend one addition to _memory/knowledgeBase/designs/session-profile-selection.md under the TASK-31.7 live-switch bullets: note that ChatPanel.resumed can go stale after a runner errors/exits, that routeSessionUpdate now clears it on status error/done, and that setProfile now retries once on NotAttached like send and setModel (TASK-31.9). systemArchitecture.md needs no change (chat-panel's resumed-set bookkeeping is below its level of detail). Committed as a297d8b on branch worktree-agent-a115b7100f3ba27ed. Not merged to main. ACs not checked and status not changed per instructions; leaving for finalization review.

[9653068d-f725-4252-83b7-33e3d740ccb8] Orchestrator: merged branch worktree-agent-a115b7100f3ba27ed into main after a read-only Sonnet adversarial review (no findings). On main, chat-panel-profile-switch.test.ts passes 7/7. Updated _memory/knowledgeBase/designs/session-profile-selection.md (live switch section); systemArchitecture.md needs no change. Still open: manual check in the real WSL remote window, and the workspace build and test run after TASK-31.10 merges.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-20: confirmed a297d8b on main; docs were reconciled at merge (session-profile-selection.md). Owner chose to close without the manual WSL remote check.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-29 05:36
---
executor: claude
session: 9653068d-f725-4252-83b7-33e3d740ccb8/subagent-31.9
starting: implementing setProfile NotAttached retry and resumed-clear on error/exited/done status; scope limited to packages/extension/src/chat-panel.ts and its tests
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
setProfile retries once after NotAttached by clearing the resumed entry and resuming; routeSessionUpdate clears resumed on error/done. Merged as a297d8b; chat-panel-profile-switch tests 7/7, adversarial review clean. Manual WSL remote check not performed; closed on the owner's decision.
<!-- SECTION:FINAL_SUMMARY:END -->
