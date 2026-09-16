# Transcript search

Claude transcript search uses a stat-validated in-memory extract cache and bounded
reads. Sidebar search covers stored history; native in-session Find covers only
rendered virtualized content. Codex search uses the app-server and opens threads
without inventing item targets.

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
only in SQLite, and the measured copy is stale. `usage.db` contains no searchable text.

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
- `packages/daemon/src/search.ts` (`SearchService`): enumerates via `SessionService.listSessionsForSearch()`, keeps per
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

## Matching invariants

Case folding must preserve offsets into the original text. Unicode lowercasing can
expand a character into multiple code units; match-range tests must slice the
original text to detect drift. Snippets expose truncation flags rather than inserting
ellipsis characters that shift offsets.

Terms AND across the whole record; the reported field covers the most terms, with
field weight breaking ties. A missing timestamp does not imply age. System records
and discriminator values are not searchable text. Command arguments remain user
intent; compaction summaries are searchable as assistant text.

The raw-byte pre-filter is conservative: escaped query bytes, Unicode/slash escapes,
Kelvin-sign case folding and numeric stringification must not cause real matches to
be rejected before parsing. Wrapper-splice queries remain a known exception because
extraction can join text that never occurs contiguously in the raw transcript.

## Enumeration and freshness

`SessionService.listSessionsForSearch()` combines its TTL-cached session listing with
project enumeration and per-transcript stat checks. Unseen files are loaded, removed
files disappear, and known files carry current mtimes. Cached titles or models may
lag; searchable record text is separately stat-validated. Scan order and `since`
filtering use current mtimes.

Workspace filtering uses `sessionIds` to include worktree sessions rather than
relying on an exact `projectPath`. Search is superseded per connection; cancellation
is per session rather than mid-file. Sidecar search remains outside the supported
scope. Excessive hit limits are rejected rather than silently clamped.

## Remaining decisions

TASK-20 tracks workspace scope, distant-hit paging within the byte budget, the
ready-before-subscribe race, unused client fields, and cap wording when truncation
has not been established. These are separate from native in-session Find. Search
measurements support the no-index decision; changes to that decision need new
measurements rather than assumptions about current corpus size.
