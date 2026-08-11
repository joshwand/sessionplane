# Task State

**INSTRUCTIONS:** This is the working document for the current task. Update it after EVERY turn with the user, with enough information for another agent to take over. Do not remove the instructions from each section.

## Current goal

Milestone 2 continues. Worktree support (backlog item 4) remaining scope, and dogfooding bugs B1/B2, are code-complete on branch `worktree-kb-sdk-session-visibility` (commits f27f42a, 2a0d122) but NOT yet human-verified in the Extension Development Host and NOT merged to main. Next: human verification of that branch, then start backlog item 5 (fork from message), which is being scoped now.

## Current mode:
INSTRUCTIONS: *(choose from: ANALYZE, PLAN, ACT, VERIFY, REFLECT, DOCUMENT)*

**VERIFY** — worktree support + B1/B2 built and adversarially reviewed; waiting on human verification in the EDH before merge.

## Current Status
INSTRUCTIONS: *(describe the current state of the task, including any recent changes or progress)

main is still at 61f6800. Branch `worktree-kb-sdk-session-visibility` carries two commits, f27f42a and 2a0d122, both subagent-built and adversarially reviewed by an opus reviewer. Build and tests green: transcript 25, webview 19, daemon 36 passed / 2 live-skipped. This branch has NOT been human-verified in the Extension Development Host and has NOT been merged to main — do not describe any of its features as verified until that happens.

What's on the branch:
- Worktree support remaining scope (backlog item 4, commit 2a0d122): daemon RPCs `worktrees.list`/`remove`/`merge` (protocol `rpc.ts`; error codes WorktreeDirty -32004, RepoDirty -32005, MergeConflict -32006, BranchNotMerged -32007); prunable (deleted-on-disk) worktrees survive list/remove and get `git worktree prune`; attached runners stopped before removal; branch deletion always `-d` (force only affects worktree removal); `Session.repoRootPath` (protocol `types.ts`) set for worktree creates, recovered string-wise for cold sessions (worktreePath truncated to worktree root for deep cwds); tree groups by `repoRootPath ?? project.rootPath` with a "worktree <branch>" badge and `worktreeSession` contextValue; commands `vsagent.worktrees` / `worktreeRemove` / `worktreeMerge` / `resetWorktreePreference`; per-project always/never preference in globalState key `vsagent.worktreePreferences`. Deliberately did NOT set `repoRootPath` for plain (non-worktree) creates — it split/merged tree groups (review finding).
- Bug B1 (commit f27f42a): webview `permissions.tsx` renders AskUserQuestion (header chips, radio/multiselect, Other free text) answered via allow + `updatedInput` carrying an `answers` map keyed by question text (multi-select joined ", "); contract verified against SDK 0.3.226 `sdk-tools.d.ts`. ExitPlanMode plan-approval card (markdown, Approve/Reject). `updatedInput` threaded webview bridge to chat-panel to existing PermissionResponse plumbing; daemon test asserts `updatedInput` reaches the runner. Not exercised against a live SDK session.
- Bug B2 (commit f27f42a): chat scroll container ends above an in-flow dock; ResizeObserver re-pins bottom; stick-to-bottom keyed on virtualizer `getTotalSize()`.

### Yak-Shaving Stack:
INSTRUCTIONS: *(from high-level to low-level; treat as an inverted stack. the bottom-most level is the current working level, and you can only add or remove the bottom-most level)*

- Level 1: Milestone 2 of vsagent
- Level 2: worktree support + B1/B2 (built, awaiting human verification)

## Scratchpad
INSTRUCTIONS: *(add notes here to record progress and reflections)*

- Mode dropdown starts at "default" rather than the session's real mode (`permission-mode` marker), and also goes stale after plan approval since there's no daemon-to-view mode push — small follow-up.
- Worktree preference is keyed by exact cwd rather than repo root, so subdirectory cwds of the same repo don't share a preference — follow-up.
- `worktree.baseRef` setting still unhandled; worktree creates always branch from current HEAD — follow-up.
- `worktrees.list` sessionIds stored-transcript branch is untested — follow-up.
- Restart the daemon (pid in `~/.vsagent/daemon.json`) after daemon-code changes; the extension happily reconnects to a stale one.

**Next Steps:**
1. Human verification in the Extension Development Host of branch `worktree-kb-sdk-session-visibility`: worktree list/remove/merge flows, AskUserQuestion/ExitPlanMode prompt cards against a live SDK session, and the chat-overflow fix. Merge to main once verified.
2. Backlog item 5, fork from message (fork-point aware; CLI `--fork-session`, SDK `forkSession`) — scoping in progress.

## Action Log
INSTRUCTIONS: *(add notes here to record major actions taken while working on the task and their results, newest actions at the top)*

2026-08-11: Branch `worktree-kb-sdk-session-visibility`, commit 2a0d122 — worktree support remaining scope (list/remove/merge RPCs, prune, tree grouping/badges, preference) done, subagent-built, adversarially reviewed by an opus reviewer. Build + tests green (transcript 25, webview 19, daemon 36 passed / 2 live-skipped). NOT human-verified, NOT merged.
2026-08-11: Same branch, commit f27f42a — B1 (AskUserQuestion/ExitPlanMode prompt UI) and B2 (chat overflow under composer) done, subagent-built, adversarially reviewed. NOT human-verified, NOT merged.
2026-08-10 f: Agent Hub design doc (Claude Design project c1ac4ceb-8b79-4df0-805f-dbad94ad6e48) decomposed into theBacklog.md — B1/B2 bugs from Alex's dogfooding, D1–D17 design items in M2, detached lane deferred to M3, 1d board and lane-model daemon question added to Open questions.
2026-08-10 e: Memory bank created from the plan file, handoff.md, and session findings.
2026-08-10 d: New-session creation + permission mode switching (61f6800); Alex verified approve/deny cards work.
2026-08-10 c: F5 fix confirmed by Alex (errors he saw were other extensions in the EDH); committed env scrub + --disable-extensions (b1a212a).
2026-08-10 b: File-history diff viewer + live permission round-trip test (fe3de41); sha256-prefix filename rule discovered and verified.
2026-08-10 a: Picked up from handoff at 3c27737; confirmed green build/tests.
