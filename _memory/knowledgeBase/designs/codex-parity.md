# Codex CLI: from MVP to core-loop parity

Status: implemented under TASK-18, with production live validation passed and
Alex's Extension Host acceptance still pending (rechecked 2026-09-16; TASK-18
remains Pending Review). The inventory below
records the pre-implementation gaps, not the current implementation state. Written
2026-08-22; the Codex MVP shipped without a design doc.

Implementation notes:
- Later merged follow-ups: approval replay/effective permission state on reopen
  (TASK-62), inline child conversations (TASK-65), shared file edit cards (TASK-57),
  and recovered launch PATH for configured MCP commands (TASK-75). These do not
  imply the open async-user-question defect TASK-66 is resolved.
- Bindings are generated from codex-cli 0.153.3 (19 current item variants and 11
  server request methods); regenerate with `node scripts/vendor-codex-bindings.mjs`.
- Shared connections are isolated by provider environment/configuration. Catalog,
  runner and feed leases reuse those children until daemon shutdown.
- Current protocol has no token-usage query. Resume/live notifications hydrate the
  full total/last breakdown; last-turn tokens represent context occupancy.
- Search provides thread snippets without item IDs. Codex results open the thread;
  the client does not invent a message jump target.
- Adopted implementation defaults: tokens instead of dollars, hidden fork, warn and
  continue on version mismatch, search grouped by provider, visible unavailability.
- Live checks and the human acceptance checklist are in `docs/codex-acceptance.md`.
  Human acceptance is not implied by automated test success.

## Provenance, and one correction to memory

The Codex MVP is three commits on main: `d020264` (2026-08-15), `8bceaec`, `5d09b49`
(2026-08-16). Roughly 1,600 lines, almost entirely daemon-side, with a 29-line
extension touch and 11 lines of protocol.

The conversation that designed it is not recoverable. It ran in a `worktree-codex-mvp`
worktree whose transcript directory no longer exists under `~/.claude/projects/`. All
three commit messages are bare one-liners and the source carries no rationale comments.
What survives of the original intent:

- `vsagent-plan.md` line 102 lists, under M3, a "codex runner spike behind the Runner
  interface". A spike. Parity was never promised.
- The founding session (2026-08-11, `3e3cda42-...`) names the `Runner` interface
  verbatim as "the codex/remote seam", with `kind: 'claude-sdk' | 'claude-cli' |
  'codex' | 'remote'`.
- A post-hoc gap audit exists in session `f18c183c-...` (2026-08-17), items A1-A6.

`projectScope.md` still lists "codex support" under "Out of scope until Alex scopes
them". That line predates the MVP and was never updated. Corrected as part of this
design.

## What parity means here

Decided with Alex, 2026-08-22: **core loop parity with graceful absence.**

The chat loop, streaming, approvals, interrupt, model selection, token accounting,
attachments, backward paging and search all work for a Codex session. Surfaces that are
genuinely specific to Claude Code get a Codex-native equivalent where one exists and are
cleanly disabled where one does not. The rule that makes this testable:

> The UI must never offer a control that will fail. A Codex session either supports an
> affordance or does not show it.

At the August 22 design baseline it failed that rule in at least three places: the composer offers attachments that
throw at send time, fork-from-message is offered and throws, and the settings panel
renders an empty entry list rather than saying it does not apply.

## Architecture decisions

Four decisions taken with Alex on 2026-08-22. Each closes a question the MVP left open.

**1. Read path: persistent app-server connection, incremental deltas.** One long-lived
shared `codex app-server` connection serves the catalog and every feed. Item history
comes from the protocol, consumed incrementally through `item/started`,
`item/completed`, and the `*Delta` notifications.

Rejected: a rollout-file reader mirroring `ClaudeStore` against
`~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`. It would have mirrored the Claude side's
dual-source design exactly, but the protocol turns out to cover the two things that
justified it (`thread/items/list` pages backwards, `thread/search` does full-text), and
it would couple us to an on-disk format we do not control.

Consequence: the Claude side's "dual rendering source, single reducer" invariant does
not hold for Codex. Codex has a single source, the protocol, for both cold and live
rendering. That is a deliberate divergence and `systemArchitecture.md` should say so.

Consequence: Codex history is unavailable when the CLI is missing or signed out, where
Claude history is readable from disk regardless. This is acceptable and must be visible
in the UI, not silent.

**2. Types: generate and vendor, with a version check.** `codex app-server generate-ts
--out DIR --experimental` emits 723 files of ts-rs bindings generated directly from the
Rust protocol types. Vendor the subset we consume into a package, regenerate on CLI
upgrade, and check the running CLI version at connect time, warning on skew. This
retires the hand-rolled types, which were written against a CLI older than the installed
`codex-cli 0.147.0`.

**3. Codex-only capabilities: backlog, not now.** `thread/rollback`, `thread/fork`,
`thread/archive`/`delete`/`name/set`, realtime voice, guardian approvals, `codex cloud`,
`--output-schema`, OSS/local model routing. All filed, none built in this epic.

**4. Scope boundary on fork.** Fork-from-message works for Claude, so it is arguably
core loop, but `thread/fork` falls in the deferred bucket above. Resolution for now:
hide the fork affordance for Codex sessions rather than throwing, and file `thread/fork`
as a backlog item. Flagged for Alex in Open questions.

## Gap inventory

Grouped by the phase that closes it. Every row is a real defect or absence verified
against the code or the generated bindings, not a guess.

### Phase 1: foundations

| # | Gap | Evidence |
|---|---|---|
| 1.1 | Hand-rolled protocol types, drifted from CLI 0.147.0 | `runners/codex-app-server.ts`, `codex-items.ts` |
| 1.2 | Every catalog call spawns a fresh `codex app-server` child | `CodexCatalog.withTransport`, codex-catalog.ts:130-138 |
| 1.3 | Catalog failure collapses to an empty list, so "not installed" and "no sessions" are indistinguishable | sessions.ts:238-246 |
| 1.4 | No CLI version check; no signal on protocol skew | absent |

### Phase 2: the turn loop

| # | Gap | Evidence |
|---|---|---|
| 2.1 | Whole-thread refetch on every notification; no incremental application | `CodexFeed.publishDiff`, codex-feed.ts:122-144 |
| 2.2 | Unknown notifications dropped silently; 5 of ~80 handled | `default:` at codex.ts:261-262 |
| 2.3 | Unknown server requests answered `-32601`, which likely fails the turn instead of prompting | codex.ts:209-212 |
| 2.4 | Only 2 of 11 server-request kinds handled; `item/permissions/requestApproval`, `item/tool/requestUserInput`, `mcpServer/elicitation/request` unhandled | codex.ts:208-222 |
| 2.5 | 7 of 18 `ThreadItem` types mapped. Unmapped: `webSearch`, `subAgentActivity`, `contextCompaction`, `imageGeneration`, `imageView`, `dynamicToolCall`, `collabAgentToolCall`, `hookPrompt`, `sleep`, `enteredReviewMode`, `exitedReviewMode` | codex-items.ts:50-126 vs `v2/ThreadItem.ts` |
| 2.6 | `isUnpersistedThreadError` matches on error-message substring, not a code | codex-feed.ts:23-26 |

### Phase 3: feature parity

| # | Gap | Evidence |
|---|---|---|
| 3.1 | Attachments throw. Codex `UserInput` supports `image`, `localImage`, `mention`, `skill`; it has no PDF or text-file variant | codex.ts:116-118 vs `v2/UserInput.ts` |
| 3.2 | Six permission modes collapse to two; sandbox hard-coded `workspace-write` | `approvalPolicy()`, codex.ts:47-49 |
| 3.3 | `onCostUsd` never emitted, so `Session.costUsd` is always absent for Codex | grep: no `onCostUsd` call in codex.ts |
| 3.4 | Token usage cached from notifications only, never queried; `TokenUsageBreakdown` fields discarded | codex.ts:177-179 |
| 3.5 | `loadEarlier` returns `{items: []}` unconditionally | server.ts:1255-1257 |
| 3.6 | `sessions.search` never reaches Codex threads | `search.ts` reads Claude JSONL only |
| 3.7 | `onTasksChanged` never emitted; no subagent lane despite `subAgentActivity` items | grep: no `onTasksChanged` call in codex.ts |
| 3.8 | `sessions.settings` returns an empty entry list rather than declaring itself inapplicable | server.ts:1802 |
| 3.9 | `session.removed` never fires for Codex; a deleted thread lingers | currentTaskState.md, 2026-08-17 |

### Phase 4: the honesty pass

| # | Gap | Evidence |
|---|---|---|
| 4.1 | Extension has exactly one provider branch, the create-time picker; every other Claude-only affordance is offered unconditionally | `pickAgentProvider()`, extension.ts:600-617 |
| 4.2 | Fork offered, throws | server.ts:1891-1893 |
| 4.3 | No live test against a real `codex` binary; nothing equivalent to `daemon/test/live.test.ts` | test dir |

## Increments

Each increment reaches a compiling, tested state and merges before the next starts, per
the worktree cadence already in effect. One deliverable per brief.

**C0. Vendored bindings and version guard.** Generate, vendor the consumed subset, add
the connect-time version check. No behavior change; existing tests must stay green. Closes
1.1, 1.4.

**C1. Connection pool and honest catalog.** One shared long-lived app-server; catalog
reads go through it; distinguish not-installed, signed-out and empty. Closes 1.2, 1.3.
Prerequisite for 3.9, which needs the `thread/deleted` and `thread/archived`
notifications a persistent subscription makes available.

**C2. Incremental feed.** Apply `item/started`, `item/completed` and the `*Delta`
notifications directly; retire the whole-thread refetch. Replace the substring error
match with a code check. Closes 2.1, 2.6.

**C3. Full item coverage.** Map the remaining 11 `ThreadItem` types onto existing
`ChatItem` kinds, keeping the JSON-dump fallback for genuinely unknown types. Closes 2.5.

**C4. Turn robustness.** Handle every server-request kind, route unknown ones to a
visible prompt or a safe deny rather than `-32601`, surface Codex errors and warnings.
Closes 2.3, 2.4, and the parts of 2.2 that matter.

**C5. Attachments.** Wire `image`/`localImage`/`mention`/`skill`; declare PDF and
text-file attachments unsupported at the protocol layer so the composer can hide them.
Closes 3.1.

**C6. Approval and sandbox mapping.** Map vsagent's six permission modes onto Codex's
approval-policy times sandbox-policy matrix; expose `permissionProfile/list`. Closes 3.2.

**C7. Token accounting.** Emit context usage and the full breakdown; decide the
cost-readout substitute. Closes 3.3, 3.4. See Open questions.

**C8. Backward paging.** `loadEarlier` over `thread/items/list` using `backwardsCursor`.
Closes 3.5.

**C9. Search.** Route `sessions.search` to `thread/search` for Codex and merge results
with the Claude-side scan. Closes 3.6.

**C10. Subagent lanes.** Derive `TaskSummary` rows from `subAgentActivity` items and
emit `onTasksChanged`. Closes 3.7.

**C11. Lifecycle correctness.** `session.removed` from `thread/deleted`/`thread/archived`;
`sessions.settings` declares inapplicability. Closes 3.8, 3.9.

**C12. The honesty pass.** Gate every Claude-only affordance by provider so nothing that
will fail is ever offered. Closes 4.1, 4.2.

**C13. Live acceptance.** An opt-in live test driving a real `codex` binary through the
production daemon bundle, modelled on `daemon/test/live.test.ts`, plus Alex's manual
acceptance in the Extension Development Host.

## Graceful-absence register

Deliberately not built, and how the UI must behave. This list is the acceptance
criterion for C12; anything on it that is still offered in the UI is a defect.

| Surface | Codex behavior |
|---|---|
| File-history diff viewer (`fileHistory.*`) | Not offered. Codex writes no `~/.claude/file-history` equivalent; `turn/diff/updated` is the future replacement, filed to backlog |
| Settings-tier inspector | Panel states that settings inspection applies to Claude sessions only |
| Prompt history (`history.list`) | Codex keeps `~/.codex/history.jsonl`; out of scope this epic, filed |
| Slash commands (`commands.list`) | Codex skills are the analogue; out of scope this epic, filed |
| Fork-from-message | Hidden, not thrown. `thread/fork` filed |
| PDF and text-file attachments | Hidden for Codex sessions; no protocol equivalent |
| Cost in dollars | Not shown. No cost field exists anywhere in the generated protocol; token counts substitute |

## Original open questions (implementation defaults recorded above)

1. **Cost readout.** Codex reports no dollars. Options: show tokens only for Codex and
   dollars for Claude; show tokens for both; or estimate dollars from a local price
   table. The third reintroduces a number we cannot verify.
2. **Fork.** Decision 4 hides it. Confirm, or promote `thread/fork` into this epic.
3. **Skew policy.** When the installed CLI is newer than the vendored bindings: warn and
   continue, or refuse to attach.
4. **Search merge.** Codex search is server-side and paginated; Claude search has a 5s
   budget and per-session caps. Whether the merged result set is ranked or segmented by
   provider is a UX call.
5. **Codex-not-installed presentation.** A first-class empty state, a one-time notice, or
   silence.

## Verification

- Unit coverage for each increment, matching the existing per-file test layout.
- `codex-rpc.test.ts` extended to cover the paths it currently misses: fork, loadEarlier,
  settings, permission round-trip, attachment rejection, feed wiring through `chat.append`.
- A fixture corpus of real rollout threads, scrubbed, so item mapping is tested against
  data rather than hand-written shapes.
- C13's live test plus Alex's EDH acceptance. No increment is done on unit tests alone.
