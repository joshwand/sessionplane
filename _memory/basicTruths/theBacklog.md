# The Backlog

Ordered; from the plan's milestone breakdown. M1 is complete.

When Alex says to record something for later, record it and stop — the point of "for later" is that he does not want tokens or context focus spent on it now, so investigating before writing the entry defeats the request. Write what does not regenerate: his observation and its date, decisions taken, things tried and why they failed, and measurements that were expensive to gather. Leave out what a grep reproduces in a minute; line numbers and constants rot, and a stale specific reads as more authoritative than an honest vague, which makes it worse than omitting it. Add these items to "triage" and then before starting new tasks, offer to explore/schedule items in triage section.

## Triage (inbox)

New raw items land here per the recording rule above; sequencing them moves them into Next up.

- feat: SEARCH! WE NEED TO BE ABLE TO SEARCH ALL SESSION TRANSCRIPTS. 
- enh: start new session in existing worktree
- bug: history before a /compact is missing from the session viewer (Alex observed 2026-08-18). Diagnosed same day: Claude Code writes the compaction as a `system` record with `subtype: "compact_boundary"`, `parentUuid: null`, and the pre-compaction leaf carried in `logicalParentUuid`; the summary user record then chains from the boundary. `raw.ts` already parses `logicalParentUuid`, but `tree.ts`'s `chainToRoot`/`activeLeaf` walk `parentUuid` only, so the active chain starts at the boundary and every earlier record becomes an unreachable root. Fix direction: follow `logicalParentUuid` when `parentUuid` is null (at minimum for compact_boundary records) so the chain continues through the boundary. Verified against real transcript 8700cc1b (boundary at line 456 of 488; ~455 records dropped).
- :bug: we should not remove the prompt from the composer until the message has been successfully sent to the agent. when sending a message to a session fails, the composer needs to retain the state.
- :ux: in subagent rows in session view, need to see token usage prominently
- :bug: running subagents not shown in sidebar--only ended subagents visible


## Next up (sequenced with Alex 2026-08-17)

At a glance — four independent lanes plus two design passes, each lane internally ordered. Cross-lane order is not decided; B18 and B13 depend on no design pass and can start anytime. Nothing below has been started.

| Lane | Order |
|---|---|
| Design passes | DP1 state-refresh DONE 2026-08-17 (design + decisions in `../knowledgeBase/designs/state-refresh.md`; briefs DP1-a/b/c ready to build) · DP2 editor lifetime (delivers B26 force-background) |
| Subagent visibility (ungated: DP1 done) | DP1-a DONE → DP1-b DONE 2026-08-18 (closes B11 + B23, pending live check) → B17 → B16; B24 rides along; B22 = acceptance test; DP1-c DONE 2026-08-18 (closes B4; B6 pending live check) |
| Daemon | B13 → B12 → B25 |
| Sidebar polish | Brief A (B19 B20 B21 B28 B29) → Brief B (B30 B31 B14) → Brief C (B32 B33 B34 B35) |
| Quick wins | B18 → B15 |

Full entries below, in queue order.

### Design passes to schedule

- DP1. State-refresh family — DONE 2026-08-17. Design and Alex's decisions recorded in `../knowledgeBase/designs/state-refresh.md`: B10 (stale last-prompt marker) gets the activeLeaf rule fix; B11/B23 (invisible subagents) get a sidecar watcher in SessionFeed plus in-place tool-to-lane upgrade; B4/B6 (task state live-only) get disk-derived cold task rows (full read-only rows per Alex, `TaskState 'closed'` + `TaskSummary.origin` additive protocol changes approved). Three build briefs: DP1-a (transcript pkg: activeLeaf + attachSubagent) — BUILT, reviewed, and on main (449353d + baa021d, 2026-08-17; closes B10's mechanism, gives DP1-b its reducer method); DP1-b (daemon feed watcher) — BUILT, reviewed, and merged to main 2026-08-18 (0d738b1 implementation, ca65dd1 review fixes, merge 9aa03ac): SessionFeed watches `subagents/`, fingerprint-diffs sidecars (size+mtime of jsonl AND meta), reloads only changed refs, routes through `attachSubagent`, emits `onReplace`; 1s debounce with a 3s max-wait cap plus a 5s per-feed poll interval so growth is caught even when fs.watch never attached. B11's diagnosis was validated headlessly first (real compiled SessionFeed over a copy of a real 19-sidecar session: snapshot stitches 11 lanes; post-start sidecar+tool_use append reproduced the bare-fold symptom exactly). Closes B11's mechanism and expectedly B23 — both pending Alex's live checks. DP1-c (protocol + daemon + tree wiring for cold tasks) — BUILT, reviewed, and merged to main 2026-08-18 (262c2e2 daemon/protocol, db75c12 clients, 87ef9a7 review fixes): `TaskState 'closed'` + `TaskSummary.origin`/`.model` additive, `ColdTaskCache` in `packages/daemon/src/cold-tasks.ts` (stat-gated per-session derivation from listSidecars), cold rows route to a new read-only `SubagentReader` in the chat panel over `sessions.subagentTranscript`. Closes B4's mechanism; B6's routing is built but the observed-live-subagent acceptance check needs Alex in a live window. Known documented limitations from review, deliberately kept: an in-place meta.json rewrite is invisible to the dir-mtime cache key, and `sameTasks` compares taskIds only (cosmetic broadcast latency). The B10/B4/B6 entries live in the "Open bugs, not yet sequenced" section below.
- DP2. Editor lifetime vs agent lifetime — full statement in Open questions. First concrete deliverable is B26:
- B26. enh: critical: need a way to force-background an agent session so edh can detach. First concrete deliverable of DP2, not a standalone build (decided 2026-08-17).

### Lane: subagent visibility (after DP1; fix order B11 → B17 → B16)

- B22. need to be able to live-tail/view subagents (both fg/bg). analog to claudecode navigating agent tree. from within session, and from treeview. Acceptance test for cluster 1 as a whole, not a separate build; the treeview entry point overlaps B4/B6 and stays with them.

- B11. The mechanism under the live-tail item above, traced 2026-08-15 when Alex asked why background agents were nowhere in the dogfood build. Recorded for sequencing, deliberately NOT fixed — Alex wants to find the right order first. The subagent lane is built and works; it just cannot see an agent that starts after the panel opens. `ChainReducer` emits a `kind: 'subagent'` item only when `options.subagents` holds an entry keyed by the spawning tool_use id (`packages/transcript/src/reduce.ts`, in the assistant tool_use branch); with no entry the Agent call degrades to an ordinary tool fold, which is exactly what Alex saw. That map comes from `loadSubagents` inside `SessionFeed.start` (`packages/daemon/src/feed.ts`) and is built exactly once — `drainOnce` reuses the reducer created at that moment, and `watchPath` watches only the session transcript, never the sibling `subagents/` directory. Consequences: an agent spawned after the panel opened is never in the map and nothing goes back for it, and one present at open has its conversation frozen at snapshot time while its sidecar keeps growing on disk.

  The reading side is already fine and does not need building: `listSidecars` (`packages/transcript/src/session.ts`) correctly enumerates `<project>/<sessionId>/subagents/agent-<agentId>.jsonl` plus the `.meta.json` beside it, and the `sessions.subagentTranscript` RPC serves one on demand. The gap is refresh and watching, not discovery. Verified by inspection: this session's own transcript holds zero `isSidechain` records and six Agent tool_use calls, because this CLI version writes subagent conversations to sidecar files rather than inlining sidechain records — so any design that expects sidechain records in the parent transcript is working from the older shape.

  Untested prediction worth checking first, since it is one action and would confirm the whole diagnosis: reopening the chat panel re-runs `start()`, so finished agents should become expandable lanes with their conversations. If they stay bare folds the diagnosis is wrong.

  Sequencing notes: related to but distinct from B4 (task rows vanish on detach) and B6 (task row dead-ends) — those are about live runner state the daemon owns, this is about sidecars on disk for a session vsagent merely observes. Also the same shape as B10 (content correct on disk, invisible until the panel is reopened): the live path builds state once and never revisits it. Worth deciding whether that habit gets one general fix or three local ones.

- B23. bug: subagent blue lane doesn't appear when subagent is launched; i have to close and reopen transcript. Almost certainly B11's mechanism observed again; expected to close with B11's fix.

- B17. CHARACTERIZED 2026-08-18 (headless, by execution against real code — do not re-derive). The eyebrow chip is the collapsed subagent lane header (`SubagentView` in `packages/webview/src/blocks.tsx`); expanding it IS D9's panel, so reachability was never the gap. DP1-b's watcher already fixed lane materialization and refreshes both chip metrics and the collapsed body's `item.items` every ≤5s. Four remaining gaps: (1) Open transcript permanently freezes the lane — `SubagentView` prefers `fetchedReady?.items` over live `item.items`, and the `transcripts` cache in `App.tsx` is never invalidated (not by `replace`, and `showSubagent` reuses ready entries); fix: invalidate on subagent `replace` or prefer `item.items` for in-feed items. (2) Follow output / Cancel are gated on `task?.state === 'running'`; observed sessions have no runner and DP1-c cold rows are `'closed'`, so the panel never auto-follows — this is "still can't watch it run", and Alex's 2026-08-18 triage note (running subagents missing from sidebar) is the same liveness hole; fix: promote recently-growing sidecars to `'running'` in `ColdTaskCache` (the mtime-window refinement the design doc parks next to B30); Cancel stays absent for observed sessions (read-only boundary). (3) DP1-c regression: a metric-less cold task matches `findTask`, so `delegationStats` takes the live branch, erasing the chain summary's steps/elapsed from the expanded StatStrip and mislabeling with LIVE_STATS_TITLE (proven by probe: no task → cold stats; cold task → `{source:'live'}` empty). (4) Sidecars with no meta.json (~30%) are skipped by `reloadChangedSidecars` (no toolUseId), so those Agent calls never get a chip — reachable only via the cold task row. Also: `SubagentReader` live-follow = re-issue `loadSubagentTranscript` on an interval while running (the RPC already reads fresh per call; staleness is purely the webview cache). Original observation: no way to watch a running subagent's progress from the eyebrow chip (Alex, dogfooding 2026-08-16, same session as B16: after the subagent appeared, "still can't watch it run"). D9 already built exactly this affordance — the subagent expanded view with Follow output, Open transcript, Cancel — so the gap is that view being unreachable or non-functional from the eyebrow chip in this situation, not a missing feature. Two known facts bound the shape of the problem: per D9, a sidecar cannot be opened as a session because its records carry the parent's sessionId, so any drill-in is necessarily read-only, through the `sessions.subagentTranscript` RPC; and per B11, the subagent lane cannot see an agent that starts after the panel opens, which is consistent with the chip only appearing once Alex sent a new message. Not yet characterized beyond that — no root cause, no repro. Interim workaround that works today, used in the same session: tailing the sidecar JSONL directly with `watch-subagent.sh` (root of the `sidebar-webview` worktree), which follows the newest sidecar under `~/.claude/projects/<encoded-project>/<sessionId>/subagents/agent-<agentId>.jsonl` and prints one line per tool call and assistant message. Seen against the current dogfood build; not reproduced deliberately.

- B16. CHARACTERIZED 2026-08-18 (headless, by execution — do not re-derive). The collapsed chip's duration is NOT `task_progress.duration_ms`, not a client ticker (none exists), not `startedAt` (never rendered): it is `ChainSummary.elapsedMs` from `summarizeChain` over the sidecar's loaded records — the timestamp span between first and last loaded record. Four ways that diverges from wall clock: frozen-at-snapshot pre-DP1-b (the build Alex was on 2026-08-16 — best-supported explanation of what he saw; DP1-b's ≤5s refresh expectedly fixes it); still not a clock even now (moves only when the sidecar grows — a long tool call lags minutes); truncation shrinks it (`DEFAULT_SIDECAR_MAX_BYTES` 4MB tail bound loses the true start; measured: 2h run renders 1h24m); absent under two timestamps. DP1-c cold `'closed'` tasks set no `elapsedMs` so they cannot feed the chip a bogus duration (their mischief is B17 gap 3). Live-path candidates (`duration_ms` wall-vs-active semantics, sparse progress events, monotonic-max freeze on id reuse) matter only if Alex recalls the wrong value on the EXPANDED strip or ticking — discriminating live check: collapsed chip vs expanded StatStrip vs wall clock; whichever disagrees with the wall clock names the culprit. Fix shape: for a live lane (running task or growing sidecar) render `now − firstRecordTimestamp` with a 1s ticker (StatusLine pattern), fall back to record span once settled; carry the true first timestamp through truncated reads (head line or stash in `SidecarRef`). Files: `packages/transcript/src/session.ts`, `summary.ts`, `packages/webview/src/blocks.tsx`. Original observation: chip shows the wrong elapsed time (Alex, dogfooding 2026-08-16, watching a background agent spawned by his own CLI session appear in the eyebrow "albeit with an incorrect elapsed time display"). The chip itself was correct — the task was known and rendered — only its duration was wrong. Not yet characterized: no root cause, no repro beyond the above, and it is unknown whether the bad value is the live `task_progress` `duration_ms`, a client-side ticker, or a start timestamp captured at the wrong moment. Scoped to the eyebrow chip specifically, not D6's task rows or D13's status line, which render durations from the same stream but were not observed to be wrong here. Seen against the current dogfood build; not reproduced deliberately.

- B24. bug: in subagent blue lane, can't scroll horizontally to read full line (screenshot on desktop 8/17 ~00:43). Bundles into whichever brief touches the lane UI.

### Lane: background agents / daemon (fix order B13 → B12 → B25)

- B13. Runner errors are swallowed end to end — the user gets a status color and nothing else (found while diagnosing B12, 2026-08-15). Two gaps compound: `setStatus('error', String(error))` in `packages/daemon/src/runners/claude-sdk.ts` passes the real error text as the detail argument, but the server's `onStatus` handler in `attach()` (`packages/daemon/src/server.ts`) is declared `(status) =>` and drops it — never logged, never broadcast, never shown; and the extension spawns the daemon with `stdio: 'ignore'` (`packages/extension/src/daemon-client.ts`), so even the runner's own `console.error` paths go nowhere. This is why B12 showed no error in the extension host or devtools despite the CLI printing a perfectly good one-line explanation. Candidate fixes, independent: plumb the detail through `onStatus` into the status broadcast (so the tooltip/panel can show it) and into a log; give the daemon a real log file instead of ignored stdio.

- B12. Resuming a session that is a live CLI background agent fails, and the failure is unreadable (Alex, dogfooding 2026-08-15: session 30038c22 gave "no running agent, send it again", then a silent retry with the tooltip stuck on status: error; root-caused and reproduced the same day, do not re-derive). The claude CLI refuses `--resume` for a session registered as a live background agent — reproduced by spawning the CLI the SDK's way: "Error: Session ... is currently running as a background agent (bg). Use `claude agents` to find and attach to it, or add --fork-session to branch off a copy." In this case the bg job was in state `blocked` in `~/.claude/jobs/30038c22/state.json`, waiting on Alex's answer; workaround is `claude agents` attach (or kill the job), after which resume works. The daemon's one-live-driver check in `resume` (`packages/daemon/src/server.ts`) only refuses when the observer reports a `process`-source entry with status `running`, so a live bg job sails past it and the daemon attaches a runner the CLI is guaranteed to reject. The confusing two-step UX is a race on top: `ClaudeSdkRunner.start()` resolves as soon as `query()` is constructed, the CLI's refusal arrives moments later in the consume loop, the errored runner is deleted, and the first `sessions.send` finds no runner (NotAttached → "try again"); on retry the send wins the race, is accepted into the doomed runner's input queue, and the RPC succeeds — so the panel shows nothing while the status broadcast flips to error. Candidate fix: `resume` treats a live bg job as busy-elsewhere with a message naming the job and offering fork; the start/consume race matters less once the refusal is surfaced properly (see B13). Related to B11's observation that background agents are invisible in the tree — this is the write-side counterpart (the daemon does not know bg jobs exist as drivers).

- B25. bug: turn status was slow to update to "running" w a claude session. Characterize once B13's daemon log exists rather than guessing now.

### Lane: sidebar polish (briefs A → B → C; the sidebar webview is merged, fc12c1a, and live-verified by Alex — no gate)

Brief A — mechanical review leftovers and small affordances:

- B19. Sidebar task-row accessible name is polluted by its buttons' labels (e.g. "pnpm -r test running Stop task"), the same defect session rows had before the 2026-08-17 review-fix round (`0c964bd`) fixed it for session rows via a new `aria-label`. Found by that same review but out of the fixing agent's brief, so it remains unfixed. Same shape as the session-row fix: give the task row an `aria-label` naming the task and its state, leaving the button labels to describe only the button.

- B20. Sidebar has no channel for a failed `sessions.stopTask` call to reach the view — `SidebarHostMessage` needs an addition like `{type:'taskStopFailed', sessionId, taskId, message}` in `packages/session-view`, plus the extension posting it when the RPC rejects. Found by the 2026-08-17 review; until built, a refusal reaches the view as silence, papered over only by the stop button's `STOP_SETTLE_TIMEOUT_MS` (15s) auto-recovery.

- B21. Sidebar Alt+P (pin) moves focus to the project group the session just LEFT rather than following it to its new row in the Pinned group. Found by the 2026-08-17 review: the fix in `0c964bd` added an `ancestorRowIds()` walk for focus recovery generally, which is the right mechanism for a row disappearing out from under focus, but for the pin case specifically the user acted on a row that still exists, just moved — the walk should instead find and land on that row.

- B28. :enh: sidebar context menu: reveal project/worktree in finder/explorer/newvscodewindow

- B29. :bug: sidebar: missing expand/collapse all

Brief B — status correctness:

- B30. :bug: sidebar: agent with running subagents incorrectly shown as idle. Characterize first — likely the daemon's status derivation, adjacent to DP1's B4/B6 family.

- B31. :bug:/:enh: detect when a session was launched in a worktree dir, even if enter-worktree command was not used; group with parent. B14 is bundled into this brief — same detection mechanism.

- B14. bug: need to be able to create new session in existing subtree. right now i have to manually specify the worktree dir, but vsagent doesn't recognize it as a subtree and it adds the subtree as a new project root. Per the 2026-08-17 sequencing, bundled with B31 (worktree-dir detection, same mechanism), not a standalone fix.

Brief C — visual legibility (amend `sidebar-visual-spec.md` first, then code):

- B32. :ux: sidebar: pulsing dot is too subtle to show running status. the rotating recycle icon in the old treeview was nice.

- B33. :bug: sidebar: i miss the tooltips with full status details

- B34. :ux: sidebar: worktree vs main should be icon, not text; also worktree name and branch name are duplicative?

- B35. :ux: sidebar: green "done" looks too much like "unread". I think we need to keep our own read/unread status of session. Sequenced as a color-only fix in Brief C; the read/unread feature itself is B36.

### Lane: standalone quick wins (order B18 → B15)

- B18. Meta records render as ordinary user messages in the session view (Alex, dogfooding 2026-08-16: saw `[Image: original 2704x1756, displayed at 2000x1299. Multiply coordinates by 1.35 to map to original image.]` appear as a user message in the transcript). Root cause confirmed by inspection of this session's own transcript, do not re-derive: Claude Code writes these as `type: "user"`, `message.role: "user"`, `isMeta: true`, with `message.content` a plain string rather than a block array. `packages/transcript/src/store.ts` already handles the family correctly — `isUserTurn` (around line 189) returns false for `isSidechain === true || isCompactSummary === true || isMeta === true`, and the comment above it enumerates the whole family: local command caveat, command stdout, hook feedback, interrupt markers. But `packages/transcript/src/reduce.ts`, which builds the ChatItems the panel actually renders, checks only `isCompactSummary` (around line 378) and never `isMeta` — so turn counting excludes meta records while turn rendering includes them. `isMeta` is declared on the raw line type at `packages/transcript/src/raw.ts:112`, so the field is known to the parser; only the reducer ignores it. Blast radius is the whole meta family, not just image dimension notes — the same shape carries `<local-command-caveat>` blocks, skill base-directory preambles, and hook feedback; this session's transcript held two image-metadata records and one local-command-caveat record, all `isMeta: true`. Candidate fix, one line: have `reduce.ts` honor `isMeta` the way `store.ts` does, with fixture coverage — existing fixtures already contain `isMeta: true` records (`packages/transcript/test/fixtures/forked.jsonl`, `subagents.jsonl`), so the corpus for a test exists. Fix was offered to Alex but not yet made. `packages/transcript` is untouched by the in-flight sidebar work, so this can be fixed on a separate branch.

- B15. bug: notification for AskUserQuestion comes up as accept/deny to run the tool--but click accept actually dismisses the tool without answering.

## Later (unscheduled, kept as separate items per Alex)

- B36. enh: per-session read/unread status owned by vsagent — the real fix behind B35's complaint. Kept separate from B37/B38 per Alex 2026-08-17 rather than scoped as one per-session-state feature.
- B37. :enh: archive sessions
- B38. :enh: :ux: hide older sessions ("today" pill; and/or a slider?)
- B39. :enh: :ux: up arrow to get to earlier prompts (need local state saved immediately, before dispatchiung to agent, in case of agent send failure - we lose the prompt when that happens). Composer item, not sidebar.
- B40. enh: edit queued message. Composer item.
- B41. need to be able to explicitly send messages to subagents to be inserted before next turn (this is an enhancement, not core)
- B42. enh: ability to edit plan in vscode

## Open bugs, not yet sequenced (found dogfooding 2026-08-14/15)

These predate the 2026-08-17 sequencing round and were left out of it, except that B4, B6, and B10 are subjects of design pass DP1 above.

- B4. Task rows vanish from the tree when a session detaches (Alex, dogfooding 2026-08-14: "i restarted the edh ... i can't expand this session anymore in the tree"). Diagnosed: a session row only gets a chevron when the daemon reports tasks, and the daemon populates those purely from live runner state, so detaching withdraws the affordance and every task with it. The runs are still on disk as subagent sidecars, which `sessions.subagentTranscript` already reads. D6 deliberately chose no-chevron over an empty expansion, which is right for a session with no tasks but conflates "unknown" with "none". Open decision: whether cold task rows become full openable rows or a lighter historical treatment, given a settled task has no live metrics.

- B5. Lag between pressing Enter in the composer and the message appearing in the transcript (Alex, dogfooding 2026-08-14, active session; "significant", not measured). There is no local echo: the message renders only after it round-trips through the transcript file and the watcher picks it up. Measure before fixing — the dominant term could be the watcher's poll fallback or the SDK deferring the write, and those have different fixes. Two traps: the poll fallback is a machine-wide default paid per watched transcript, so don't just lower it; and an optimistic echo has to coexist with D15's queue state machine (whose review already found three message-losing bugs) and with the virtualized list's height measurement.

- B6. A task row in the tree is visible but dead-ends (Alex, dogfooding 2026-08-14: "I do see it in the tree, but clicking it doesn't let me follow its progress"). Observed against a live subagent of a terminal Claude Code session, i.e. a session vsagent is observing rather than running. D9 specified Follow output / Open as session on the subagent detail view; whatever clicking a tree task row does today, it does not get the user to that. Worth checking whether the gap is the tree row having no command bound, the detail view not being reachable for an observed (non-daemon-owned) session, or both — the second would also explain B4.

- B7. The chat panel's VS Code tab title does not follow a session rename (Alex, dogfooding 2026-08-14). A new session's tab keeps reading "New session" after the session acquires its real title, so the tab and the tree disagree. Presumably the WebviewPanel's title is set once at creation and never updated when a later `session.updated` carries the new title.

- B8. A session started in a worktree keeps its generic worktree name after the session gets a proper name (Alex, dogfooding 2026-08-15). When the session acquires its real title, the worktree directory and its branch should be renamed to match. Needs a call on what happens when the rename would collide, when the branch is already pushed, and when an editor or terminal has the old path open.

- NN need to be able to initiate a session by rightclicking on project name in treeview.
- B9. The settings panel's source badges fail AA on light themes (found by the stage 2 adversarial review, 2026-08-15; Alex chose to record rather than fix, since it predates the design pass). Measured at 10px against Light Modern defaults: yellow 3.12:1, orange 2.94:1, blue 3.07:1; green passes at 4.33:1. The rules are `packages/webview/src/style.css` in the settings-source-badge block, which puts `--va-surface-base` text on a full-strength accent background. The delegated lane's `SUB` badge already shows the fix shape: accent text on a tinted background rather than surface text on a saturated one.
- B10. A stale `last-prompt` marker hides the newest records of an in-progress turn until the panel is reopened (Alex, dogfooding 2026-08-15; root-caused and reproduced the same day, so do not re-derive this). `activeLeaf` (`packages/transcript/src/tree.ts:85`) prefers `tree.markedLeaf` over `tree.lastRecordUuid` unconditionally. The CLI writes the `last-prompt` marker mid-turn, recording the leaf as of that moment, and never rewrites it as the turn continues — so records appended afterwards are off the path from the marked leaf to the root, `chainToRoot` drops them, and the reducer never sees them at all. Then `SessionFeed.start` (`packages/daemon/src/feed.ts:140,144`) sets the tail cursor to `fileSize`, putting the skipped bytes permanently behind the cursor, so no later append recovers them. Reopening the panel rebuilds the tree, by which point the next prompt has written a marker past the gap, and the content appears.

  Proven by execution against the real transcript, not read from the code: truncated to the file's length at the moment of the bug, the chain excluded exactly the two records of the newest response and the reduced output lacked the message; driving the daemon's real `SessionFeed` gave snapshot false, live-append false, fresh-reload true. Not a regression from the visual pass — `activeLeaf` has behaved this way since 746c64c. Ruled out with evidence: watcher lag, byte-window bounds, trailing non-message records, markdown or message length, and any rule about assistant text following tool activity.

  Recommended fix (not applied): in `activeLeaf`, walk parents from `lastRecordUuid`; if `markedLeaf` lies on that path the marker is merely stale, so return `lastRecordUuid`. Fall back to `markedLeaf` only when the walk does not reach it, which is the rewind/fork case the marker exists to disambiguate. A few lines, and it leaves branch selection intact.

  Not merged with B5 (composer send lag): composer appends bypass the tree entirely via `drainOnce`, so B5 has a different path and stays a separate item until someone tests the link.


## M2 — done and merged to main

Items 1-9 (file-history diff viewer, new-session UI, permission-mode switching, worktree support, fork-from-message, setModel + context meter, settings inspector, pagination, daemon version skew) and the full D-series (D1-D17 plus `Session.costUsd` and `dontAsk`/`auto` modes) are all built, adversarially reviewed, merged to main, and in the dogfood build Alex has been running since 2026-08-14. The per-item build detail that used to live here was pruned 2026-08-17; durable measurements moved to `../knowledgeBase/reference/claude-store-facts.md` ("Measured facts from the D-series builds"); implementation history is in git (`git log` on main, batches landed 2026-08-10 through 2026-08-13). Remaining defects found by dogfooding are tracked as B-numbered items in Triage and the section below.

Still-open follow-ups from that work, not yet scheduled:

- Worktree support: `worktree.baseRef` setting unhandled (creates always branch from current HEAD); the per-project worktree preference is keyed by exact cwd rather than repo root, so subdirectory cwds of one repo don't share it.
- Pagination (item 8), KNOWN BUG deferred per Alex 2026-08-12: EDH showed no pagination — entire transcripts load. Pagination only engages above `FULL_LOAD_LIMIT_BYTES` (8MB, feed.ts) and typical transcripts sit under it, so the gate — not the paging machinery — decides; the earlier-cursor path may have a defect masked by the gate. Performance acceptable for now. When picked up: reproduce with a >8MB transcript (or drop `VSAGENT_FULL_LOAD_LIMIT_BYTES`) to separate gate from machinery before changing anything.
- Message queue (D15) is not persisted — panel close, window reload, or extension-host restart loses queued text.
- Forked sessions start without file-history, so inherited diff buttons find no backups.
- Lesson kept from B3 (a "missing mode" report that was really a stale extension build): a stale build shows a mode list silently predating the protocol, with no version cue to the user.

### Agent Hub design series — done

Mockups: https://claude.ai/design/p/PROJECT_ID — surviving lineage was 4a (sidebar), 5b/5c (session view, three-lane model), 2c (composer), 3b (subagent detail); 1c dropped, 1d un-iterated (see Open questions). Plan document: `../vsagent-dseries-plan.md` (outside the repo, sibling of the checkout). All of D1-D17 built and merged; see the M2 summary above. Decisions Alex made 2026-08-12 that still matter:

1. Sidebar stayed a native TreeView ("Option A") for the D-series; the webview sidebar ("Option B") was named a later candidate — and as of 2026-08-16 Alex asked for it, so this is superseded by the `worktree-sidebar-webview` work (see currentEpic.md). D3's chip row and D1's exact hex palette were the cut-down parts, now in scope for Option B.
2. `Session.costUsd` approved and built (spend is daemon-observed only — a floor; see store-facts).
3. Widened `sessions.send` with content blocks approved and built (D16 attachments).
4. Batch order 1-5 all completed 2026-08-12/13.
5. `dontAsk`/`auto` as always-offered permission modes approved and built.

Deliberate scope cuts still standing (not bugs): D12's Keep button on diff cards not built (needs a revert counterpart — open question); D7's "blocks the reply" tag removed rather than fixed (needs a per-call `launch` field — open question); D11 plan cards deliberately not folded into tool chains; images inside tool_result blocks not rendered (open question).

## M3

### Web client + remote sessions (scoped with Alex 2026-08-17)

Design: `../knowledgeBase/designs/web-remote-mvp.md`. Sequencing decided there:

1. Remote tier 0 (ssh port-forward) is available today with zero daemon code; the only build item is a "connect to host:port + token" client entry point replacing single-file discovery in `daemon-client.ts`.
2. Web client MVP is the biggest chunk (~a focused week): browser WS transport in `bridge.ts`, browser-side pump replacing `chat-panel.ts`'s plumbing, new additive `files.read` RPC for in-page diffs, daemon static serving, responsive CSS. `captureSelection` dropped; `queryFiles` deferred or daemon-side.
3. Remote tier 1 trails in behind, each item small: configurable bind host/port, Tailscale for transport security (no daemon TLS in MVP), durable token, `~/.vsagent/daemons.json` roster, IdleGovernor/launchd fixes for headless boxes.

Dependency: landing `worktree-sidebar-webview` first gives the web client browse + chat instead of chat-only. Target combination motivating the whole lane: cloud box + phone browser.

### Rest of M3 (not scoped with Alex yet — do not start)

`claude-cli` stream-json runner parity check; codex runner spike; launchd install; live terminal-session adoption via `/tmp/cc-socks` doorbell; auto-respawn/backoff (agent-dispatch lifecycle doc); usage aggregation ("tokens used today", not fake quota).

Detached lane, deferred here per Alex (2026-08-10):

- B27. :bug: need to ensure we always have a composer live eyebrow view of running agents/shells/backgrounds/detached/etc that updates in realtime. Parked here 2026-08-17: overlaps the dock's live tail and chips; scope with the substrate.
- Detached-job substrate (daemon): background shells/watchers owned by the daemon, surviving turns — spawn, list, stop, output buffering with an unread-by-agent watermark, "agent last sampled" tracking, adoption of user-started processes. Changes the RPC surface; goes to Alex before build.
- Detached dock (UI, on the substrate; mock 5c): collapsed one-line dock with chips and unread badge; expanded — live tail, sampling state ("240 unread", "last sampled 3m ago · 2 runs behind"), Feed to agent, Stop / Stop all, Open terminal, provenance ("started by you · adopted by this session").

## Open questions

- Quota display: no official API. Plan says show real token totals instead. `~/.claude/.search-index/usage.db` has numbers but is third-party and stale — using it needs Alex's sign-off.
- 1d attention-ordered multi-agent board (needs-you first, inline Review/Allow/Reject): un-iterated design, needs another design pass before build. Related open threads from the doc's own next-steps: detached job finishing mid-turn, one-line dock collapse, applying the lane model to the sidebar tree.
- The lane model (mock 5a) implies the daemon distinguishes delegated (turn-scoped) from detached (persistent) work; the current daemon has no such notion. Sequencing against the rest of M3's runner/daemon work needs Alex's call.
- Still needing Alex's call, deferred from M2 items 5/6 (2026-08-11): inferring a permission-mode change from ExitPlanMode approval (no SDK push observed yet); `models.list` cross-session fallback and daemon-lifetime cache staleness; `setModel` not persisting across a daemon restart.
- Need Alex's call, from D-series batch 2 (2026-08-13): whether typing while a session is needs-input should queue (current behavior, chosen so a typed message can't race an open prompt) or send immediately; the spend readout's `$0.05+` "floor" wording; whether to add a daemon-side `permissionModeSource` field so the mode picker can show a "from transcript" provenance hint (currently one field mixes runner state and transcript markers so the webview can't tell them apart).
- Editor lifetime vs agent lifetime — needs a design decision, not just a fix (raised by Alex 2026-08-14 while dogfooding). Observed: Alex restarted the Extension Development Host and a Claude Code process died with it, taking a running background agent (its transcript survived on disk and was resumable, so no work was lost — but nothing told the user it had happened). Mechanism established later the same day (Alex: "this session is started from within the running EDH host"): the Claude Code process was running in an integrated terminal of the Extension Development Host window itself, so restarting that window killed its terminals and everything in them. Ordinary process containment, not a vsagent defect — no fix needed for the immediate symptom, and the workaround is to run the agent outside the window under test (external terminal, ideally tmux).

  Why this matters beyond the dev loop: vsagent's whole premise is that "sessions keep running when VS Code quits — the daemon owns the agent processes, not the editor" (productContext.md). The daemon achieves that for *runners it owns*. Nothing currently guarantees it for agent processes that are children of the editor, and the two lifetimes have never been reconciled explicitly. Item 9's IdleGovernor is the closest thing: it decides daemon exit from client count plus runner state, which is the same question asked at a different layer.

  The design question to settle: which processes are allowed to outlive the editor, and how does a user find out when one did not? Sub-questions — should an editor restart ever terminate agent work, or always detach and leave it to the daemon; should the daemon adopt an orphaned process rather than let it die; when a process does die mid-work, what surfaces that (the transcript is resumable, but only if someone knows to resume it); and does the answer differ for a vsagent-managed session versus a Claude Code session the user started themselves in a terminal. Related to the M3 detached-job substrate, which needs adoption of user-started processes for the same underlying reason.
- Need Alex's call, from D-series batches 3-5: (1) D12's Keep on diff cards — build a revert counterpart, or leave the card without Keep permanently; (2) D16's mention search does not honor .gitignore (blocked on vscode's proposed `findFiles2` API); (3) D16: images nested in tool-result blocks are not rendered — 446 image blocks live inside `tool_result.content` across 64 transcripts; `renderResultContent` keeps only `.text` parts, so a tool-returned screenshot renders as nothing where Claude Code shows an image; (4) D16: fetch-on-demand for elided images (over the 1MB/4MB bounds) would need a new daemon RPC, not built; (5) D7's "blocks the reply" tag was removed rather than fixed — restoring it honestly needs a `launch: 'async'|'sync'` classification field in reduce.ts plus a per-turn boundary; not scheduled.

## Recent changes

Older per-batch build narratives (2026-08-10 through 2026-08-13, the M2 items and D-series batches 1-5) were pruned 2026-08-17 — that work is merged to main and its history lives in git; durable measurements moved to `../knowledgeBase/reference/claude-store-facts.md`.

- 2026-08-14 onward: Alex dogfooding the merged build; findings recorded as B4-B21 (here and in Triage). The sidebar Option B (webview sidebar) epic is the active work — see currentEpic.md and currentTaskState.md, not this file, for its state.
- 2026-08-11 (branch `worktree-kb-sdk-session-visibility`, commit 2478822): observer bug fix — `collectJobs` keys on `resumeSessionId ?? sessionId` so resumed background jobs spin the live session; `pidMatches` runs `ps` with `TZ=UTC` because the CLI writes `procStart` as UTC `lstart` text (previously every live pid entry was rejected on non-UTC machines, disabling `collectLiveProcesses` entirely).
