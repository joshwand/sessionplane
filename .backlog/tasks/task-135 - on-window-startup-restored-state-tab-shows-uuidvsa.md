---
id: TASK-135
title: >-
  on window startup, restored-state tab shows uuid.vsagent-session instead of
  title
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-11T20:56:00Z'
updated_date: '2026-11-29T07:27:17Z'
labels: []
dependencies: []
type: bug
---

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A restored background chat tab is labelled with the session title (no uuid, no .vsagent-session suffix) before it is shown
- [ ] #2 Opening a session whose tab already exists, including after a rename, reveals that tab instead of opening a duplicate
- [ ] #3 Tabs restored with the legacy <uuid>.vsagent-session URI still open as chat panels
- [ ] #4 The custom editor selector does not claim files on other schemes
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Approach B (user-approved): title in the chat document URI, no .vsagent-session suffix.
1. Verify against VS Code source that a customEditors filenamePattern containing "/" matches `${scheme}:${path}` (editor resolver globMatchesResource), so a pattern like `vsagent-session:/**` matches only our scheme.
2. New URI: vsagent-session:/<encoded uuid>/<sanitized title>. Title via panelTitle() truncation, path separators and control chars replaced, empty -> "Agent Chat". Central helpers chatDocumentUri(sessionId, title) and sessionIdFromChatUri(uri), which also parse the legacy /<uuid>.vsagent-session form.
3. package.json: add the scheme selector, keep *.vsagent-session so legacy restored tabs still open.
4. openPanel reuses an existing tab for the session (resolved panel or unresolved restored tab found via tabGroups) instead of opening a second editor when the title in the URI is stale.
5. Tests: URI helpers (round-trip, sanitization, legacy), open reuse after rename, close-log parsing; update existing fixtures.
6. Reconcile systemArchitecture.md / designs.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[54eb4b7a-02dc-4e7c-b8d0-dca445ac848c] Diagnosis (unverified in a live window): chat tabs are custom editors on vsagent-session:/<encoded uuid>.vsagent-session (chat-panel.ts openPanel). panel.title is only set inside resolveCustomEditor (DEFAULT_PANEL_TITLE, then session title after sessions.subscribe). On window restore VS Code does not resolve custom editors in background tabs until they are shown, so their label falls back to the URI basename, which is <uuid>.vsagent-session. Fix requires the URI itself to carry a readable name, or another label source; awaiting user choice of approach.

[54eb4b7a-02dc-4e7c-b8d0-dca445ac848c] Branch worktree-agent-a3b7f8a9548b7d312 (eeeade3): extension build clean, extension tests 757/757 pass (rerun by orchestrator). E2B verify-cloud run .verify-runs/2026-11-29T07-01-25-357Z-23611 (sonnet driver, 20 turns, $0.18): 4/4 PASS. After Developer: Reload Window the unresolved background tab read "worktree-session-refactor" (003-after-reload.png); clicking it loaded the transcript with the title kept; reopening an open session revealed the existing tab with no duplicate. No baseline run on main.

## Verification evidence: PASS

- Run: `2026-11-29T07-01-25-357Z-23611`
- Date: 2026-11-29
- Git: `worktree-agent-a3b7f8a9548b7d312` @ `eeeade3d9a87`
- Model: sonnet
- Driver: 20 turns, cost $0.1826
- Result: PASS (4/4 items passed)
- Video: [session.mp4](../../.verify-runs/2026-11-29T07-01-25-357Z-23611/session.mp4) (local only, not committed)
- Report: [report.json](../../.verify-runs/2026-11-29T07-01-25-357Z-23611/report.json) (local only, not committed)

| # | Item | Status | Note | Screenshot |
| --- | --- | --- | --- | --- |
| 1 | Open two different fixture sessions from the Agent Sessions sidebar so that each opens as its own editor tab in the same editor group (keep the first open, for example by double-clicking or pinning it, so the second does not replace it). Both tabs show a session title, not an id, and neither label ends in ".vsagent-session". | pass | Two session tabs sit side by side in one editor group, labeled 'worktree-session-refactor' and 'Build VS Code extension for coding agen…', with no '.vsagent-session' suffix or id. | ![002-two-tabs.png](../../docs/verify-evidence/TASK-135/2026-11-29T07-01-25-357Z-23611/002-two-tabs.png) |
| 2 | Run "Developer: Reload Window" from the command palette and wait for the window to finish reloading. Without clicking the background (non-active) chat tab, take a screenshot of the tab strip: the background tab's label is a readable session title, not a UUID and not a name ending in ".vsagent-session". | pass | After the reload (the codex toast and refreshed sidebar show it happened), the background tab reads 'worktree-session-refactor', not a UUID or a '.vsagent-session' name. | ![003-after-reload.png](../../docs/verify-evidence/TASK-135/2026-11-29T07-01-25-357Z-23611/003-after-reload.png) |
| 3 | Click the background chat tab. It shows that session's transcript, and its label is still the session title. | pass | Clicking the background tab shows the worktree-session-refactor transcript, and its tab label and header still show that title. | ![004-background-tab-clicked.png](../../docs/verify-evidence/TASK-135/2026-11-29T07-01-25-357Z-23611/004-background-tab-clicked.png) |
| 4 | Click a session in the sidebar whose tab is already open. VS Code reveals the existing tab and no duplicate tab for that session appears. | pass | Clicking the already-open 'Build VS Code extension' session in the sidebar switched to its existing tab, and the strip still has only two tabs. | ![005-reveal-existing.png](../../docs/verify-evidence/TASK-135/2026-11-29T07-01-25-357Z-23611/005-reveal-existing.png) |

## Verification evidence: multi-word title (manual review)

- Run: `2026-11-29T07-09-40-734Z-85232` on `worktree-agent-a3b7f8a9548b7d312` @ `eeeade3`
- Harness result: FAIL, because the driver's final message held two JSON objects (a malformed one, then a correction) and did not parse. Its corrected verdicts were pass on all 3 items, but the driver noted it did not observe the reload.
- Manual review of session.mp4 by the orchestrator (54eb4b7a-02dc-4e7c-b8d0-dca445ac848c): the reload happened at about 38.5s (blank workbench, then sidebar "Loading..."). In every tab-strip frame from the first one after the reload, the background tab reads "Build VS Code extension for coding agen..." with spaces, before it was clicked.
- Tab strip across the reload, 4 fps: ![tab-strip-across-reload.png](../../docs/verify-evidence/TASK-135/2026-11-29T07-09-40-734Z-85232/tab-strip-across-reload.png)
- Frames around the reload, 2 fps: ![reload-frames.png](../../docs/verify-evidence/TASK-135/2026-11-29T07-09-40-734Z-85232/reload-frames.png)
- After reload, background tab unclicked: ![004-after-reload-2.png](../../docs/verify-evidence/TASK-135/2026-11-29T07-09-40-734Z-85232/004-after-reload-2.png)
- Background tab clicked: ![005-background-tab-clicked.png](../../docs/verify-evidence/TASK-135/2026-11-29T07-09-40-734Z-85232/005-background-tab-clicked.png)
- Video: [session.mp4](../../.verify-runs/2026-11-29T07-09-40-734Z-85232/session.mp4) (local only, not committed)

[54eb4b7a-02dc-4e7c-b8d0-dca445ac848c / worktree agent-a3b7f8a9548b7d312] Chat tab URI is now vsagent-session:/<id>/<title> (chatDocumentUri, sessionIdFromChatUri; legacy suffix parsed); selector gains vsagent-session:/**; openPanel reuses the resolved or restored tab URI. Extension tests 757 pass, build ok. Live window restore unverified.

## Verification evidence: FAIL

- Run: `2026-11-29T07-24-42-865Z-37776`
- Date: 2026-11-29
- Git: `main` @ `2e5460a05dca`
- Model: sonnet
- Driver: 23 turns, cost $0.1944
- Result: FAIL (2/4 items passed)
- Video: [session.mp4](../../.verify-runs/2026-11-29T07-24-42-865Z-37776/session.mp4) (local only, not committed)
- Report: [report.json](../../.verify-runs/2026-11-29T07-24-42-865Z-37776/report.json) (local only, not committed)

| # | Item | Status | Note | Screenshot |
| --- | --- | --- | --- | --- |
| 1 | Open the session "Build VS Code extension for coding agent session management" from the Agent Sessions sidebar and pin or double-click its tab so it stays open. The tab label starts with "Build VS Code extension". | pass | The tab 'Build VS Code extension for coding agen…' is open and pinned (non-italic after double-click). | ![003-pinned-terminal.png](../../docs/verify-evidence/TASK-135/2026-11-29T07-24-42-865Z-37776/003-pinned-terminal.png) |
| 2 | Rename that session: open a new integrated terminal (View > Terminal, or Ctrl+`), type exactly this single command and press Enter: echo '{"type":"custom-title","customTitle":"Renamed tab check","sessionId":"019c86c0-00af-4eb6-8a40-d15421d45872"}' >> /home/user/fixture-claude/projects/-Users-dev-work-vsagent/019c86c0-00af-4eb6-8a40-d15421d45872.jsonl  Then close or hide the terminal panel and wait about 3 seconds. The chat tab label and the sidebar row now read "Renamed tab check". | fail | The sidebar row and in-panel header read 'Renamed tab check', but the chat tab label still reads 'Build VS Code extension for coding agen…' about 9 seconds after the terminal was closed. | ![006-renamed-check-later.png](../../docs/verify-evidence/TASK-135/2026-11-29T07-24-42-865Z-37776/006-renamed-check-later.png) |
| 3 | Open the session "worktree-session-refactor" from the sidebar so it becomes the active tab, with the "Renamed tab check" tab still open beside it in the same editor group. Count the chat tabs in the tab strip: there are exactly two. | pass | With worktree-session-refactor active, the tab strip has exactly two chat tabs, but the first is still labelled 'Build VS Code extension…' rather than 'Renamed tab check'. | ![007-two-tabs.png](../../docs/verify-evidence/TASK-135/2026-11-29T07-24-42-865Z-37776/007-two-tabs.png) |
| 4 | Click the "Renamed tab check" row in the sidebar. VS Code switches to the existing "Renamed tab check" tab, and the tab strip still has exactly two chat tabs (no second tab for that session, and no tab labelled "Build VS Code extension..."). | fail | Clicking the sidebar row switched to the existing tab and the strip still has two tabs, but that tab is labelled 'Build VS Code extension for coding agen…', which this item says must not appear. | ![008-click-renamed-row.png](../../docs/verify-evidence/TASK-135/2026-11-29T07-24-42-865Z-37776/008-click-renamed-row.png) |

[54eb4b7a-02dc-4e7c-b8d0-dca445ac848c] Rename run 2026-11-29T07-24-42-865Z-37776 on merged main (7758033): reopening a renamed session reveals its existing tab with no duplicate (items 3 and 4 show two tabs). New finding: after the rename (custom-title appended to the transcript), the sidebar row and the chat header read "Renamed tab check" but the tab label stayed "Build VS Code extension for coding agen..." 9s later. routeSessionUpdate posts the session to the webview and then sets panel.title in the same call, so the header updating means panel.title was set and VS Code did not show it. Not yet known whether this predates TASK-135.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-29T06:45:07Z

---

executor: claude
session: 54eb4b7a-02dc-4e7c-b8d0-dca445ac848c
starting: diagnose why restored chat tabs show <uuid>.vsagent-session and choose a fix

---
<!-- COMMENTS:END -->
