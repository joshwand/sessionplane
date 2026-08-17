# Sidebar (webview) — visual spec from mock 4a

Extracted 2026-08-15 from `_memory/knowledgeBase/reference/Agent Hub.dc.html`, mock 4a
(lines 229-317, card width 376px), with the nested-task-row design taken from mock 3a
(lines 508-556) because 4a's own task region is empty (see caveat below). Companion to
`sidebar-webview-plan.md`, which holds the build plan and decision points. Colour
policy follows the session view's: values below are the mock's literal hex, to be
mapped through `--va-*` tokens unless Alex decides otherwise (plan decision 1).

Caveat established during extraction: despite 4a's label "tasks nested under their
session", its markup has no child task rows — the region between the expanded first
session and the next row is empty whitespace. The twisty column and indent gutter are
specified; the child-row visual design must come from 3a's "Running tasks" group and
4b's task strip. The file is untracked in git, so there is no prior revision to
recover deleted rows from.

## Anatomy (top to bottom)

Root container: `background:#181818; color:#cccccc; font-size:13px`.

1. Header bar — flex, `gap:8px; padding:8px 10px 8px 14px; border-bottom:1px solid
   #2b2b2b`. Title "Agent sessions" (`600 11px/1 system-ui`, letter-spacing .09em,
   uppercase, `#9d9d9d`, flex:1) plus three 22x22 icon buttons (border-radius 4px,
   font-size 13px, hover `#2a2a2a`): `＋` new session, `⌕` search, `⋯` overflow.
2. No search input and no chip row in 4a — search is collapsed into the `⌕` icon.
   The visible search field + chips (`Active 4` / `This workspace` / `All 61`)
   exist only in mock 1a (lines 1026-1035).
3. Expanded project group header ("vsagent") — flex, `gap:9px; padding:9px 12px;
   background:#1c1c1c; border-bottom:1px solid #2b2b2b`: twisty `⌄` (10px,
   `#8a8a8a`), 15x15 folder SVG (path `M1.5 3.6h4.2l1.3 1.6h7.5v7.2h-13z`), project
   name (`600 12.5px/1 system-ui`, `#e8e8e8`), monospace path (`11.5px/1
   ui-monospace`, `#7a7a7a`), right-aligned count pill.
4. Session list for the expanded project — wrapper `padding:8px 0 6px`. 4a groups by
   project only; no Pinned/Today/status sub-groups. (3a has a `Sessions` sub-group
   label: `600 10px/1 system-ui; letter-spacing:.1em; uppercase; #7a7a7a; padding:0
   12px 6px 14px`.)
5. Nested task rows under the expanded session (design from 3a — see below).
6. Collapsed project groups / archive footer — wrapper `border-top:1px solid
   #2b2b2b`. "project-b" row shows attention rollup subtext "1 needs you"
   (`11.5px/1 ui-monospace`, `#7a7a7a`) and count pill "10"; "Archived" row is
   desaturated (label `500 12.5px/1`, `#9d9d9d`; folder fill `#2e2e2e` stroke
   `#565656`) with count "54" and `border-top:1px solid #232323`. Group rows hover
   `#222`.
7. No dock, footer bar, or composer in 4a. The detached dock is mock 5c, adjacent
   to the sidebar, M3.

## Session row structure

Outer: flex, `gap:8px; padding:8px 12px 9px 10px`, hover `background:#232323`.

- Col 1: twisty (`font-size:10px; margin-top:3px`) — `⌄` expanded, `›` has
  children, `·` (`#4a4a4a`) leaf. The gutter is always reserved so titles align.
- Col 2: 8x8 status dot, `border-radius:50%; margin-top:5px`.
- Col 3: `flex:1; min-width:0; flex-direction:column; gap:4px`:
  - Line 1: title (flex:1, nowrap, ellipsis) + relative time (`11px/1
    ui-monospace`, `#7a7a7a`).
  - Line 2 (meta): flex `gap:7px`, `11px/1 ui-monospace`, `#8f8f8f` — colored
    status word · branch chip (10x10 git-branch SVG + name, `#9fb4c8`, gap 4px,
    stroke-width 1.5) · trailing worktree label (`#7a7a7a`) or diff stat.
  - Line 3 (activity, active sessions only): flex `gap:6px`, `11.5px/1.4
    ui-monospace`, `#6f6f6f` — pencil `✎` (`#5f7f9f`) + file path with
    `direction:rtl; text-align:left` so truncation eats the left side of the path.

Example rows in the mock:

| State | Row chrome | Dot | Meta | Third line | Time |
| --- | --- | --- | --- | --- | --- |
| selected + running, expanded | `border-left:2px solid #4f7ea8; background:#222c34` | `#6f9fd8`, pulse 1.6s | `running` `#8fb4d8` · branch `rpc-2` · `worktree` | `✎ packages/protocol/src/decode.ts` | 2m |
| done, has children | none | `#7fae7a` solid | `done` `#8fae8c` · branch `hist-map` · `+312 −44` | — | 1h |
| idle, leaf | none | hollow: `border:1.5px solid #5f5f5f` | `idle · no tasks` single line `#6f6f6f` | — | 3d |

Title tracks state: running `500 13px/1.35 system-ui` `#eaeaea`; done `400` `#c4c4c4`;
idle `400` `#b4b4b4`. From 3a, the needs-you state: dot is an 8x8 rounded square
(`border-radius:2px; background:#b8964e`), row accent `border-left:2px solid #9a7f43`,
third line `11.5px/1.4 system-ui` `#c9a95e`, e.g. "Waiting 4m · approve 3 file edits".

## Nested task rows (from 3a's "Running tasks" group)

Group chrome: `border-top:1px solid #2b2b2b; padding:8px 0 6px; background:#1b1b1b`,
header row with count pill. Task row: `padding:6px 12px 6px 14px; gap:8px`:

- Type badge chip: `10px/1 ui-monospace; border-radius:3px; padding:3px 5px` —
  SUB `#8fb4d8` on `#243039`, SH `#9d9d9d` on `#2c2c2c`, BG `#c9a95e` on `#2e2a1c`.
  (Current build has only SUB and RUN kinds; SH/BG arrive with M3.)
- Two-line body: `12.5px/1.3` title over `11px/1.3` mono detail, e.g.
  "41 steps · 38k tok · 1m 20s", "daemon ✓ 1.2s · webview building…",
  "2 failed · 46 passed".
- Right-hand affordance: 6x6 pulsing dot for subagents; `■` stop glyph `#8a8a8a`
  for shells/background jobs.

4b (lines 319-424) renders the same tasks as a horizontal chip strip under the
session header inside the session view: strip `background:#1b2127; border-bottom:1px
solid #2b333b`; chips `background:#232c34; border:1px solid #2f3a44; border-radius:
5px; padding:4px 8px`; right-aligned `Expand` link `#7f9ab5`.

## Token table (mock-literal values)

| Token | Value |
| --- | --- |
| Sidebar bg | `#181818` |
| Group-row bg | `#1c1c1c` |
| Base text | `#cccccc`, base font-size 13px |
| Divider major / minor | `1px solid #2b2b2b` / `1px solid #232323` |
| Row hover | `#232323` (group rows `#222`, header icons `#2a2a2a`) |
| Selected row bg / accent | `#222c34` / `2px solid #4f7ea8` left border |
| Count pill | `11px/1 ui-monospace`, `#8a8a8a` on `#2a2a2a`, radius 9px, padding 3px 7px |
| Status words | running `#8fb4d8` · done `#8fae8c` · needs you `#c9a95e` · failed `#f14c4c` |
| Status dots | running `#6f9fd8` + pulse · done `#7fae7a` · idle hollow `1.5px #5f5f5f` · needs-you square `#b8964e` |
| Needs-you accent | `2px solid #9a7f43` |
| Branch chip text | `#9fb4c8` |
| Activity line / pencil | `#6f6f6f` / `#5f7f9f` |
| Timestamp / project path | `#7a7a7a` |
| Twisty | 10px, `#8a8a8a`; leaf `·` `#4a4a4a` |
| Folder icons | vsagent fill `#3d556b` stroke `#6b87a3`; project-b `#4a4258`/`#7d739a`; archived `#2e2e2e`/`#565656` |
| Pulse keyframes | `@keyframes pulse{0%,100%{opacity:1}50%{opacity:.35}}` |

## State-text taxonomy across the sidebar mocks

`running`, `done`, `idle · no tasks`, `idle · no activity since last reply`,
`needs you` + "Waiting 4m · approve 3 file edits", `failed` + `exit 1` + `resume →`
(1a, `#f14c4c`/`#f4a0a0`), rollup "1 needs you" on collapsed groups, diff stat
`+312 −44` (`+142` rendered `#8fae8c` in 3a), context `133k`, cost `$0.61`,
`Archived · auto-collapsed`.

## Lane-model constraint (mock 5a)

5a's lane accents map onto the sidebar palette: Blocking `#b8964e`/bg `#221f18`;
Delegated `#4f7ea8`/bg `#1b2229`; Detached `#6f7d89`/bg `#1e2022`. 4a's selected-row
accent is the Delegated colour; the needs-you accent is the Blocking colour. 5a's
closing note says 4b's strip wrongly mixed delegated and detached work and that
detached jobs must not nest under sessions — they belong in the 5c dock (M3). So the
sidebar nests only turn-scoped tasks (SUB/RUN today); detached rows never appear
under a session.
