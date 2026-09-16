# DP1: state refresh (B10, B11/B23, B4/B6)

Status review 2026-09-16: DP1-a/b/c are implemented (original merges `449353d`,
`9aa03ac`, `87ef9a7`). Current source owners are transcript `tree.ts`/`reduce.ts`,
daemon `feed.ts`/`cold-tasks.ts`, and the shared session/sidebar presentation path.
The mechanisms below record their design, not an unstarted plan. TASK-1/TASK-8
still track observed live-subagent acceptance; implementing refresh does not close
those checks. Recursive canonical task identity is now additionally provided by
the opt-in [M3 task service](m3-detached-work.md).

Design pass chosen by Alex 2026-08-17 over local fixes: treat B10 (stale last-prompt marker), B11 (subagent map built once, with B23 as its re-observation), and B4/B6 (task state live-only) as one problem and settle a shared mechanism before fixing any of them. Written 2026-08-17 from the diagnoses in theBacklog.md plus direct reading of feed.ts, tree.ts, reduce.ts, session.ts, server.ts, watch.ts, and the webview's replace handling.

## The shared defect

Each bug is a piece of view-backing state that gets computed once when a view opens and is never recomputed while the view stays open, even though its source keeps changing:

| Bug | State | Built where | Refreshed by | Actual gap |
|---|---|---|---|---|
| B10 stale marker | active-chain leaf selection | `activeLeaf` (`packages/transcript/src/tree.ts:85`) via `SessionFeed.start` snapshot | transcript watcher (appends only) | marker written mid-turn is trusted over newer records; skipped bytes end up behind the tail cursor permanently |
| B11/B23 invisible subagents | sidecar map keyed by toolUseId | `loadSubagents` in `SessionFeed.start` (`packages/daemon/src/feed.ts:105`) | nothing | `subagents/` dir is never watched; agents spawned after open never enter the map, agents present at open freeze at snapshot content |
| B4/B6 task rows | `Session.tasks` | runner `onTasksChanged` only; `overlay()` strips tasks when no runner (`packages/daemon/src/server.ts:541`) | live runner events only | sidecars on disk are never consulted, so detaching withdraws the rows and observed sessions never get them |

The rule the fixes all serve: every input to an open view is either watched for change or provably immutable once read, and no affordance (chevron, lane, task row) may depend on live runner state alone when a durable equivalent exists on disk. Live runner data decorates the disk-derived picture; it must never be the only carrier of it.

Applying the rule gives three mechanisms. They share the principle and one new watcher, but deliberately little code: B10's fix is a selection-rule change, B11's is feed machinery, B4/B6's is a daemon derivation plus tree wiring. Forcing them through one framework would be architecture for its own sake.

## Mechanism 1: leaf selection stops trusting a stale marker (fixes B10)

Exactly the recommendation already recorded in theBacklog.md's B10 entry, adopted unchanged: in `activeLeaf`, walk parents from `tree.lastRecordUuid`; if `markedLeaf` lies on that path the marker is merely stale (the turn continued past it), so return `lastRecordUuid`. Fall back to `markedLeaf` only when the walk does not reach it, which is the rewind/fork case the marker exists for.

No new machinery follows. Once the snapshot's chain includes the newest records, `SessionFeed.start` setting the tail cursor to `fileSize` is correct again — the bytes behind the cursor were all reduced. The walk is bounded by chain length and `chainToRoot` already guards cycles; reuse its shape. Tests come from the proven repro (truncated real transcript; snapshot false / live-append false / fresh-reload true) recorded in the B10 entry.

## Mechanism 2: the feed watches sidecars and upgrades items in place (fixes B11 and B23)

`SessionFeed` grows a second watcher, on the session's `subagents/` directory, alive exactly as long as the feed:

- `watchPath` already tolerates a path that does not exist yet (the poll fallback catches its appearance), so a session that has never delegated costs one cheap failing stat per poll tick and starts working the moment the CLI creates the directory.
- The feed keeps a per-sidecar fingerprint (agentId, jsonl size + mtime, meta presence). On a watcher event it re-runs `listSidecars`, diffs against the fingerprints, and reloads only changed refs through the existing `loadSidecarItems` (already bounded by `DEFAULT_SIDECAR_MAX_BYTES`). Unchanged sidecars are untouched.
- Debounce coarser than the transcript watcher's default. Lane summaries do not need 40ms latency, and a hot subagent appends constantly; something around a second keeps a busy sidecar from being re-reduced per tool call. Constant, not magic literal.
- Watcher budget: this adds one watch plus poll per subscribed feed, never per session on disk. That respects the trap recorded on B5 (composer lag) about the poll fallback being paid per watched path.

Reloaded content has to reach items the reducer already emitted. `ChainReducer` gains one method, `attachSubagent(toolUseId, source)`:

- toolUseId already in `subagentItems`: update `items`/`summary` (and model/agentId if the meta finally arrived) on the existing item, return it as updated → feed emits `onReplace`.
- toolUseId in `toolItems` (the Agent call folded to an ordinary tool item because the map was empty at fold time — exactly what Alex saw): convert that item in place to `kind: 'subagent'`, keeping its id, position, timestamp, and status; move it between the maps; return as updated → `onReplace`. Verified feasible: the webview's replace handler (`packages/webview/src/App.tsx:319`) swaps by id with no assumption about kind, and renderers switch on kind per item.
- toolUseId in neither map: the sidecar beat the tool_use record to disk. Just update `options.subagents` so the ordinary fold path picks it up when the record arrives; no item to touch yet.

The map given to the reducer becomes the feed's live cache rather than a one-shot snapshot (they are already the same object; the change is that the feed now mutates it).

Alternative considered and rejected: have the reducer emit `kind: 'subagent'` for every Agent/Task tool_use regardless of the map, then fill content later. It gives an instant blue lane at spawn, but old transcripts whose subagent conversations were inlined as sidechain records (the pre-sidecar shape B11's entry warns about) have Agent calls with no sidecar ever coming, and those would render as permanently empty lanes. The upgrade path costs one replace and needs no heuristic about which transcript era a file belongs to. The spawn-to-lane latency under the upgrade path is the sidecar file's appearance plus the debounce, small in practice.

Scope boundary: this refreshes the inline lane item (its items, summary, status). The expanded subagent view's separate `sessions.subagentTranscript` fetch-and-cache path in the webview stays as is; making that view live-follow is B17's build, which now has a fresh cache to serve from.

First action when building this, before any code: the untested prediction recorded on B11 — reopen the chat panel on a session with finished subagents and confirm they become expandable lanes. That validates the whole diagnosis for the price of one manual check; if they stay bare folds, stop and re-diagnose.

## Mechanism 3: task rows derive from disk when no runner reports (fixes B4, unblocks B6)

`overlay()` currently treats runner-reported tasks as the only source and strips the field otherwise. New rule: runner tasks win while a runner is attached; with no runner state, the daemon derives the list from `listSidecars` on the session's transcript path. A sidecar ref maps to a `TaskSummary` with `taskId` = agentId (the equivalence is already documented on the type), `toolUseId`, `kind: 'subagent'`, `label` from the meta description, `agentType`, `model` — and no live metrics, because none exist.

Two additive protocol changes, both compatible per the standing rule that additive RPC surface is fine (approved by Alex 2026-08-17, who chose the name `'closed'` over the drafted `'settled'`):

- A new `TaskState` value `'closed'`. A cold sidecar does not say whether the agent ended ok, errored, or was stopped, and inventing `'ok'` would state an outcome nobody checked. Reading sidecar tails to classify outcomes is possible later; the row should not lie meanwhile.
- `TaskSummary.origin?: 'runner' | 'transcript'` so clients can label historical rows and skip live-only affordances (Stop, tickers) without inferring from missing fields.

One accuracy caveat on `'closed'`: for a session vsagent merely observes (a live terminal CLI session), a sidecar can belong to a subagent that is still running, and the cold derivation would label it closed. A refinement can promote recently-growing sidecars (mtime within some window, for sessions whose derived status is running) to `'running'`; that overlaps B30's characterization (agent with running subagents shown idle) and belongs with it rather than in the first build.

Cost control, since tasks ride on every decorated `Session` record and `sessions.list` touches many sessions: the derivation is cached per session, keyed by a stat of the `subagents/` directory (mtime + existence). Per list pass that is one stat per session, and a readdir only when the stat changed. No new persistent watchers for unsubscribed sessions; the cache revalidates on the paths that already decorate sessions (list, the waiting tick, store change events). A session with a subscribed feed gets faster invalidation free of charge, because mechanism 2's watcher can nudge the server when the sidecar set changes.

B6 (task row dead-ends) then has a defined target: a task row whose task is `origin: 'transcript'`, or whose session vsagent merely observes, opens the read-only subagent view backed by the existing `sessions.subagentTranscript` RPC — D9 established that a sidecar cannot be opened as a session, so read-only drill-in is the only correct behavior there. Part of B6's build is checking what the tree row currently binds (the entry suspects no command at all) and wiring both the native tree and the webview sidebar rows to this.

This resolves D6's open decision (recorded on B4) in favor of full openable rows for cold tasks rather than a lighter historical treatment, with `'closed'` state and no metrics as the visual downgrade. Alex confirmed that choice (see Decisions below).

## Explicitly out of scope

- B30 (running subagents shown idle): status derivation, Brief B of the sidebar lane characterizes it first. Mechanism 3's stat-cache would give the observer a cheap "sidecars recently active" signal, noted as a lead there, nothing more.
- B16 (wrong elapsed time on the eyebrow chip): live-value bug, own characterization.
- B17 (watch a running subagent from the chip): builds on mechanism 2's cache, sequenced after B11 per the lane order.
- B5 (composer echo lag): different path (composer appends arrive via `drainOnce`), stays separate per its entry.
- Anything writing under `~/.claude`: everything here is read-only against the store, per the hard constraint.

## Build briefs (partitioned by package, per the delegation rules)

1. DP1-a, `packages/transcript` only: `activeLeaf` rule change (mechanism 1) plus `ChainReducer.attachSubagent` (reducer half of mechanism 2), each with fixture-driven tests — `forked.jsonl` and `subagents.jsonl` already carry relevant shapes, and B10's repro recipe is in its backlog entry.
2. DP1-b, `packages/daemon` (`feed.ts`, server tap): sidecar watcher, fingerprint diffing, reload, `onReplace` emission (feed half of mechanism 2). Starts with the manual reopen-the-panel check above. Closes B11 and, expectedly, B23.
3. DP1-c, `packages/protocol` + `packages/daemon` + tree wiring in `packages/extension`/`packages/session-view`: `'settled'`/`origin` additions, cold-task derivation with the stat cache, row command routing to the subagent view (mechanism 3). Closes B4; B6 closes here or exposes a second gap in the observed-session path, which its entry anticipates.

DP1-a precedes DP1-b (b consumes a's reducer method). DP1-c is independent of both and can run in parallel with either; it only shares the principle. The subagent lane's B11 → B17 → B16 order then proceeds on top of DP1-b.

## Decisions (made by Alex 2026-08-17, same day as the design)

1. Cold task rows are full openable read-only rows, resolving D6's open decision. The lighter non-openable treatment was declined.
2. Lanes materialize by upgrade-on-arrival: the Agent call folds to a tool item until its sidecar appears, then converts in place. Chosen after weighing the alternatives (always-emit with empty lanes on pre-sidecar transcripts; lane-if-subagents-dir-exists; always-emit plus sidechain stitching).
3. Both additive protocol changes approved, with the state value named `'closed'` rather than `'settled'`.
