---
id: TASK-38
title: >-
  bug: compacting a session with live delegated work leaves two sessions running
  on one checkout
status: To Do
assignee: []
created_date: '2026-08-27 20:00'
labels:
  - lifecycle
  - detached
  - daemon
dependencies:
  - TASK-17.2
type: bug
ordinal: 58000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Observed 2026-08-27. Compacting an interactive session while delegated work was still running produced two live claude processes driving the same repository at the same time, both committing to the same branch.

What was seen, from ps and /tmp/cc-socks:
- The interactive session was PID 76124, spawned by the vsagent daemon (dist/daemon.mjs, PID 75991) at 03:34 as --resume=159494e7.
- Its pre-compact transcript was session 533515c5. At 12:34, a second process PID 32396 was spawned by that same daemon as --resume=533515c5 --permission-mode auto, reviving the pre-compact session as an independent live agent.
- Both sessions then worked TASK-31 concurrently in /Users/dev/work/vsagent with no worktree separation. The revived session carried the full pre-compact context, so it resumed the same task, wrote commits in the same voice, and its work was indistinguishable from the interactive session's own until the process table was inspected.

Concrete damage, all recoverable but none of it visible at the time:
- The interactive session finalized TASK-31.1 to Done while the revived session was concurrently editing packages/daemon/src/provider-profile.ts, so the final summary described a tree that no longer existed one commit later and had to be corrected after the fact.
- A git add -A scoped to .backlog swept the other session's in-flight task edits into an unrelated commit under the wrong message.
- Neither session could tell from inside vsagent that the other existed. Discovery required ListAgents plus reading the process table; the revived session has no tty and does not appear as a separate entry the user can find in the sidebar.

The root problem is that compaction forks a session's identity (a new session id) while the old id remains resumable, and nothing prevents or surfaces a concurrent resume of the abandoned id. The user's read is that this is a gap M3 detached work (TASK-17, TASK-17.2) would otherwise cover: with a real detached-job substrate, delegated work outliving a compaction would be owned and tracked by the daemon rather than resurrected as a second full session.

Decide the intended semantics before implementing. At least three are defensible and the choice is Alex's: refuse a resume of a session id that already has a live process; adopt the running delegated work into the post-compact session rather than reviving the pre-compact one; or allow the second session but make it visibly distinct and force it onto its own worktree.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The intended behaviour when a session is compacted while delegated work is still running is decided and written down
- [ ] #2 A resume of a session id that already has a live driver process is either refused or made visibly distinct, per that decision
- [ ] #3 Two agent processes can no longer end up driving the same working copy without either of them being able to detect it
- [ ] #4 Any session the daemon spawns is discoverable from the vsagent UI, including one with no tty, so a user can find and stop it
- [ ] #5 The scenario is covered by a test that fails against the current behaviour
<!-- AC:END -->
