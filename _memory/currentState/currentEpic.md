# Current Epic

Milestone 2: post-chat-loop features. Items 1–3 (diff viewer, new-session UI, permission mode switching) are done and human-verified as of 2026-08-10. Items 4–9 (worktree support, fork-from-message, setModel + context meter, per-session config panel, pagination + recent-activity quick-pick, daemon version skew) and bugs B1/B2 are all code-complete and merged to main as of 2026-08-12 (main is at d72c158). Items 7 and 9 were the most recent: item 7 merged as 16c3e67 via merge 9018cc3, item 9 merged as d72c158. **None of items 4-9 or B1/B2 have been human-verified in the Extension Development Host yet.** M2's numbered backlog has no unstarted implementation items left; do not start or plan M3. The only unscoped M2 work is the Agent Hub design items (D1-D17 in theBacklog.md), which have not been ordered into a build plan yet.

Working process now in effect: background sessions keep the worktree isolation guard ON; each backlog item is implemented in a short-lived worktree and fast-forward merged into main immediately after subagent review, fixes, and a green test sweep, rather than accumulating on one long-lived branch. Subagent model assignment per repo CLAUDE.md: Fable plans, Opus implements, Fable reviews adversarially, Sonnet applies the review fixes.

Active considerations:

- Anything that changes the daemon RPC surface incompatibly goes to Alex first; additive RPC methods are fine.
- Packaging/publishing the extension is a Alex decision, not started.
- During development the running daemon serves stale code until killed (`~/.vsagent/daemon.json` has the pid); remember to restart it when testing daemon changes from the extension. This is now doubly true for items 7 and 9: the daemon must be restarted once to pick up `sessions.settings`, `daemon.shutdown`, and the build-stamp fields before the new version-skew mechanism can even be exercised — after that restart it should self-manage future skew.
- Leftover worktree `kb-sdk-session-visibility` (the old items 4-6 branch) is fully merged but its directory is locked by another live claude session; remove once unlocked.
- Everything since item 4 is outstanding for Alex's human verification in the EDH; see currentTaskState.md's "Outstanding for Alex" section for the full accumulated list of design defaults awaiting sign-off.
