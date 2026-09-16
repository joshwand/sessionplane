# Transcript search (B43)

Status review 2026-09-16: all five B43 increments shipped. The in-memory cache,
RPC, sidebar results, jump-to-hit and field toggles exist. Workspace filtering uses
`sessionIds` to include worktree sessions, rather than only exact `projectPath`.
Codex results come from its app-server and open the thread without an invented
item jump target. TASK-20 retains the scope, distant-hit paging budget, readiness
race, write-only fields and cap-note follow-ups. TASK-58 replaced only the custom
in-session find bar with VS Code's native webview Find, which searches rendered
virtualized content; it did not replace sidebar/full-transcript search.
The measurements and increment-1/2 records below are historical evidence.

Design pass 2026-08-19. The measurements below were taken on Alex's machine that day and are
expensive to re-gather; treat them as the reason for the no-index decision, and re-measure
before overturning it.

## Measured facts (2026-08-19)

- `~/.claude/projects`: 201 project dirs, 1,420 `.jsonl` files, 1.0 GB. Of those, 793 are
  top-level session transcripts (779 MB); the remaining ~630 files (~250 MB) are subagent
  sidecars under `<sessionId>/subagents/`.
- Naive `rg -i` over everything: 0.21-0.59 s warm, 0.25 s for a no-match scan. But
  `rg --json` for a common term emitted 24 MB of JSON, because a "line" in JSONL is a whole
  record and is sometimes megabytes. Raw rg line output is unusable as a result payload.
- Pure-Node scan (read every top-level transcript, `Buffer.indexOf`): 793 files / 779 MB in
  0.9 s warm, single-threaded. Cold cache on this NVMe should be ~1-3 s.
- `~/.claude/.search-index/usage.db` (3.5 MB) holds no text at all - API usage/cost
  snapshots and leaderboard sync state. `search.db` (92 MB) does have a
  `messages(uuid, session_id, content, ...)` table, but it is plain SQLite with no FTS
  index, written by an unknown third-party tool, and stale: last write 2026-07-05, 541
  sessions indexed against 793 on disk.

## Decision: no persistent index

A sub-second warm scan does not justify building, versioning, and keeping fresh an index
over a store another program owns. The two real costs are re-reading 1 GB per keystroke and
paying `JSON.parse` on 1 GB, and both are handled by a per-file in-memory extract cache in
the daemon. That is a cache, not an index: a cold start is just a first slow search, and
staleness cannot happen because every search stat-validates every file.

Rejected: reusing `search.db`. No FTS index means querying it is still a full text scan,
only in SQLite, and it is six weeks stale. `usage.db` holds no text, so the standing open
question about needing Alex's sign-off to use it does not arise for search.

## What gets searched

Search runs on parsed records, not raw bytes - `attachment` records echo the tool roster and
would false-positive heavily (see `../reference/claude-store-facts.md`). A file is parsed
only when a cheap raw `Buffer.indexOf` pre-filter finds the needle bytes in it; then only
matching lines are parsed, and the match is confirmed to land inside a searchable field.

| Field | Default | Weight |
|---|---|---|
| Session title (custom/ai/summary markers) | on | 5 |
| User prompt text | on | 3 |
| Assistant text blocks | on | 2 |
| Thinking blocks | on | 1 |
| Tool inputs (commands, paths, Edit `new_string`) | on | 1 |
| Tool outputs / `toolUseResult` | off | 0.5 |
| `progress` / `attachment` records, base64 image and document blocks, `file-history-*` | never | - |
| Subagent sidecars | off (v2) | - |

User text rejects injected wrappers (system-reminder, command-name, local-command-*,
task-notification, hook output) and `isMeta` records. Slash-command text inside
`<command-message>` is user intent and stays in. Tool inputs stringify values only, never
JSON keys - this is what makes "which session touched foo.ts" work.

A hit is one matched record: `{sessionId, uuid, field, snippet, ranges, timestamp, cursor}`.
The snippet is roughly 200 characters of verbatim transcript text around the match, never
synthesized. The cursor is the byte offset past the matched line, which feeds the existing
`sessions.loadEarlier` paging for navigation.

Query semantics v1: case-insensitive literal, whitespace splits into terms AND-ed within a
record. No regex or fuzzy matching.

## Engine

No ripgrep dependency - the daemon runs detached from VS Code and the web client is a stated
goal, so `@vscode/ripgrep`'s binary is not ambient, and the pure-Node number makes shelling
out unnecessary.

- `packages/transcript/src/search.ts`: pure functions - `extractSearchableText(ParsedLine)`,
  `matchRecord`, `buildSnippet`, scoring. Testable without I/O, same shape as `paging.ts`.
- `packages/daemon/src/search.ts` (`SearchService`): enumerates via `ClaudeStore`, keeps per
  file `{size, mtimeMs, docs}` where a doc is the extracted text per record. Each search
  stats every file (~800 stats, milliseconds), reuses cached docs on a size+mtime match and
  re-extracts otherwise. Extracted text excludes tool outputs, base64, and progress records,
  so resident size is a fraction of 779 MB; cap it (LRU by session mtime, 256 MB budget) and
  fall back to an uncached streaming scan past the cap. No watcher integration - stat at
  search time is the freshness guarantee.
- Newest-session-first scan order with early termination at the hit cap, so common searches
  finish before touching old files. An `AbortController` per connection supersedes an
  in-flight search.

## RPC (additive)

    'sessions.search': {
      params: {
        query: string;
        scope?: { projectPath?: string; sessionIds?: string[]; since?: string };
        fields?: { toolOutputs?: boolean; thinking?: boolean; toolInputs?: boolean; subagents?: boolean };
        maxHits?: number;              // default 200 total
        maxHitsPerSession?: number;    // default 5
      };
      result: {
        hits: SearchHit[];             // sorted by score desc
        stats: { filesScanned: number; filesTotal: number; elapsedMs: number; truncated: boolean };
      };
    }

    interface SearchHit {
      sessionId: string; projectPath: string; sessionTitle: string;
      uuid: string; timestamp?: string;
      field: 'title' | 'user' | 'assistant' | 'thinking' | 'tool_input' | 'tool_output';
      snippet: string; ranges: [start: number, length: number][];
      cursor: string;
      score: number;
    }

Batch, not streaming: the measured worst case is a few seconds cold and sub-second after,
so request/response with caps and a ~5 s internal budget beats a notification protocol.
`stats` keeps the no-fake-data rule honest - the UI can truthfully say "247 hits in 61
sessions (first 200 shown, 793/793 files scanned)". Revisit streaming if the corpus grows
tenfold.

Ranking: fieldWeight x recencyDecay(session mtime, ~14 day half-life) x termProximityBonus,
with sessions ordered by their best hit. Deterministic and explainable.

## UI

Search lives in the sidebar, where the field already exists (title-bar search button,
`searchOnHandshake` in `sidebar-view.ts`, `query` state in `Sidebar.tsx`).

- Typing keeps today's instant local title filter, unchanged and free.
- Enter, or a "Search transcripts" row under the filtered list, fires `sessions.search` and
  switches the list into results mode: session groups ordered by score, each with its title
  row plus up to `maxHitsPerSession` snippet rows with match ranges highlighted, a "+N more"
  row, and a footer stating the stats. Escape returns to the normal list. Row building goes
  in `model.ts` as pure functions, matching the existing pattern.
- Scope chips stay live in results mode and mean "where to search": Active and Today and
  This workspace map to `params.scope` (sessionIds, `since` midnight, `projectPath`); All
  sends no scope. Changing a chip re-runs the search. The chips then do the same narrowing
  job in both modes rather than introducing a second scoping vocabulary.
- Hit navigation: clicking a snippet posts `openSession` with an optional jump target
  `{uuid, cursor}`. The panel opens as today; if the uuid is not in the tail snapshot it
  pages backward with the existing `sessions.loadEarlier` until the uuid loads, then
  `virtualizer.scrollToIndex` plus a transient highlight - the "Changes N" jump in `App.tsx`
  is the precedent. Budget the paging around 16 MB; p50/p90 transcripts (226 KB / 1.2 MB)
  land in one or two pages, and on the 251 MB pathological tail the panel stops at the budget
  and says so. A precise window-at-offset subscribe variant is a v2 upgrade if that case ever
  matters.

## Build increments

Each reaches a compiling, tested state; one agent each.

1. `@vsagent/transcript` search primitives: `search.ts` extractor (field classification and
   wrapper rejection), matcher, snippet and ranges builder, scoring. Pure, unit tested.
2. Daemon `SearchService` plus the RPC: `sessions.search` in `protocol/src/rpc.ts`, dispatch
   in `server.ts`, `daemon/src/search.ts` with the raw pre-filter, extract cache, stat
   validation, caps, and abort-on-supersede. Tests against a temp `claudeDir` fixture.
3. Sidebar results mode: `model.ts` state and pure row builders for results, stats, and empty
   states; `Sidebar.tsx` rendering; bridge message; scope-chip to `params.scope` mapping.
4. Jump to hit: `openSession` jump target through `sidebar-view.ts` to the chat panel,
   page-until-found with budget, scroll and highlight in `App.tsx`.
5. Toggles and polish: tool-output and thinking toggles in the results header, "+N more per
   session" expansion, optionally the start of subagent sidecar inclusion.

## Decisions for Alex

1. Reuse `search.db`? Recommendation no, for the staleness and missing-FTS reasons above.
   `usage.db` is confirmed to hold no text, so it needs no sign-off for search.
2. Tool outputs searchable by default? They are most of the bytes and most of the noise, but
   occasionally the thing you remember is a stack trace. Recommendation: off by default, one
   toggle in the results header.
3. Subagent sidecars in scope? Plus 250 MB and 630 files, and hits there cannot open as
   sessions. Recommendation: defer to increment 5 as an opt-in toggle, opening the existing
   subagent drill-in.
4. Enter-to-search or debounced search-as-you-type against the daemon? Warm scans are
   0.3-1 s so live search is feasible. Recommendation: Enter for v1, revisit once the extract
   cache has proven itself.
5. Extract-cache memory budget. Recommendation: 256 MB LRU, overflow falls back to an
   uncached streaming scan, tune from real telemetry.

## Increment 1 built 2026-08-20 (ec5b1c0, merged)

`packages/transcript/src/search.ts` plus 37 tests. Exports `extractSearchableText`, `parseQuery`,
`matchRecord`, `buildSnippet`, `recencyDecay`, `termProximityBonus`, `scoreMatch`, with the
weights, half-life, snippet width, proximity window, and wrapper lists as named constants.

Bug found by adversarial review and fixed, worth remembering: `toLowerCase()` is not
length-preserving - Turkish capital I with dot becomes two code units - so match ranges drifted
off the verbatim text after such a character. Replaced with a length-preserving `foldCase`. The
regression test slices the ORIGINAL text at the reported range, which is the only assertion shape
that catches this.

Choices made where the design was silent. Items 1 and 2 widen or extend the design's rules and
want Alex's confirmation; the rest are recorded so nobody re-litigates them.

1. `<command-args>` is KEPT alongside `<command-message>`. The design named only the latter, but
   sampling the real store showed `command-args` holds text the person typed. `<command-name>`
   stays rejected. This widens the design's rule.
2. Compaction-summary user records (`isCompactSummary`) are classified as `assistant` text rather
   than dropped, so compacted sessions stay findable. Not in the design's table.
3. `system` records are rejected - they carry Claude Code's own local-command echoes.
4. A record with no usable timestamp gets a recency factor of 1; a missing field says nothing
   about age.
5. Terms AND across the whole record, but a hit reports one field, so the reported chunk is the
   one covering the most terms, ties broken on field weight. The design did not say what field a
   cross-field hit reports.
6. The value of any `type` key is dropped when stringifying tool inputs and outputs - it is a
   discriminator, so keeping it would make every tool result match "text".
7. `buildSnippet` inserts no ellipsis, since that would shift every offset. It returns
   `truncatedStart`/`truncatedEnd` for the UI to render one.

## Increment 2 built 2026-08-21 (2e70456, merged)

`packages/daemon/src/search.ts` (SearchService), the `sessions.search` dispatch in `server.ts`,
and the protocol types. 39 tests across `search.test.ts` and `search-rpc.test.ts`, both building
their `.claude` under `mkdtemp` roots so nothing reads the real store.

### The pre-filter can only ever produce false POSITIVES

This is the load-bearing property of the whole no-index design: a raw `Buffer.indexOf` pre-filter
that skips a file whose text genuinely matches silently loses real hits, and a search that
silently loses hits is worse than no search. Four distinct false-negative paths were found and
closed, three of them only after the first fix looked complete:

1. A term whose bytes JSON escapes - quote, backslash, control character, non-ASCII - is never
   filtered on at all.
2. A failed byte search is not believed in a file containing a `\u` escape or `\/`, because the
   stored form may have written the term out of the raw bytes.
3. U+212A KELVIN SIGN is the only non-ASCII code point whose length-preserving lowercase is
   ASCII, so its presence disables rejection for any term bearing a `k`.
4. A term that could be `String()`'s rendering of a number is never filtered on, because the
   extractor re-renders numbers (`1e3` becomes the text `1000`).

Measured on the real store, which is what made the conservative guard affordable: 794 files /
779 MB, of which 135 contain a `\u` escape, 27 contain `\/`, and none contain Kelvin or long s.
So 17% of files fall back to parsing rather than the pre-filter being weakened. Read plus four
byte-scan passes over the whole store: 738 ms warm.

Fixture measurement, 200 sessions / 108 MB: a rare term scans all 200 files in 0.52-0.89 s, of
which 0.14-0.35 s is `listAllSessions`. A common term hits the 200-hit cap after 40 files in
0.49-0.85 s with `truncated: true` and 42 MB resident extract.

### Known gaps, deliberately left

1. Enumeration cost per search. `SearchService` defaults to `store.listAllSessions()`, which
   re-reads up to 512 KB of head and tail per file every search. `SessionService` already holds a
   TTL-cached listing that fits the existing `listSessions` injection point, but `allSessions()`
   is private. A visibility change plus one line in `server.ts`. Worth doing BEFORE increment 3.
2. Wrapper-splice false negative. The extractor joins text across a stripped wrapper tag, so a
   term straddling that seam is filtered out. Measured rather than guessed: 428 of 795 real files
   hold a wrapper tag with a term character against it, so guarding on it sends the majority of
   the store to the parser. Kept as a measured exception - it needs a query for a string that
   appears verbatim in no transcript. Alex's call whether to close it anyway.
3. Abort granularity is per session, not mid-file, so a supersede during the pathological 251 MB
   transcript waits for that file.
4. `subagents: true` is refused loudly; sidecars are increment 5.

`maxHits`/`maxHitsPerSession` above `SEARCH_MAX_HITS_LIMIT` (2000) are REFUSED, not silently
clamped. A non-string query is `InvalidParams`, not an internal error.

## Gap 1 closed 2026-08-21 (93bf54f, merged): per-search enumeration

`SearchService` no longer calls `store.listAllSessions()` per search. New
`SessionService.listSessionsForSearch()` serves the TTL-cached listing, then closes the
freshness hole the cache would otherwise open with a readdir of the projects tree plus one
`stat` per transcript: an unseen transcript is read fresh, a known one carries the mtime the
stat just observed rather than the cached one, and one no longer on disk is dropped.

Measured on the real store (204 project dirs, 801 transcripts): the sweep costs 8-12 ms
against the ~130 ms rescan it replaces.

Why this does not weaken the no-stale-result guarantee: `title`, `model`, and the rest of a
known session's metadata can still be up to `LIST_CACHE_TTL_MS` stale, and none of it is
searched. Record text comes from the transcript, which `SearchService` stat-validates per file.
`mtimeMs` is the only cached field a search makes a decision on, and it is exactly the field the
per-transcript stat refreshes - it orders the scan and answers `scope.since`.

Gaps 2 (wrapper-splice false negative), 3 (per-session abort granularity), and 4 (sidecars) from
the increment-2 section remain open.
