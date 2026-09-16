# Sidebar (webview) — visual spec from mock 4a

Implementation review 2026-09-16: the sidebar is a shipped React webview using
centralized theme tokens. Later amendments supersede mock-literal status marks:
TASK-59.4 uses a filled idle mark and hollow done mark (unknown stays distinct),
and TASK-59.2 adds runner/model/auth/context/permission information to row tooltips.
The mock extraction below is design lineage, not a claim that every original
colour or mark remains current. Source: `webview/src/sidebar/` and `tokens.css`.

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

(Amendment 2026-08-19 below supersedes two of these: B32 replaces the running-state
dot with a spinner glyph in the same column, and B34 replaces the literal `worktree`
trailing label with a glyph on the branch chip.)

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

(Amendment 2026-08-19 below supersedes the running dot + pulse entry (B32) and the
`done` status-word and dot colours (B35); the table above stays as the record of what
mock 4a said.)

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

## Amendment 2026-08-19 — legibility pass (B32-B35)

Four decisions from the legibility pass. Context for B35: the underlying complaint was
that a finished session looks "new"; the real fix is B36 (vsagent-owned read/unread
state), which remains unbuilt. Nothing in this pass claims to model read/unread — B35
only stops the done colour from suggesting it.

### B32 — running indicator is a spinner, not a pulsing dot

For the `running` state only, the 8px pulsing dot (`--va-dot-running` + the `va-pulse`
opacity animation) is replaced by a rotating circular-arrows glyph — the shape the old
native TreeView used, a codicon-sync-like inline SVG. It is drawn in the running blue
`--va-running`, sized by a new token `--va-status-glyph-size: 11px`, and animated by a
new keyframe `va-spin 1.4s linear infinite`. It occupies the same column as the dot,
so titles stay aligned. The other four states keep their dot exactly as specced above:
done filled circle, failed filled circle, needs-you rounded square, idle hollow ring.
The nested task row's running mark (`.sidebar-task-pulse`, a 6px pulsing dot) becomes
the same spinner at the same size.

Reduced motion: the stylesheet's existing universal guard (the last block in the file,
`@media (prefers-reduced-motion: reduce)` with `animation: none !important`) stops the
rotation; the glyph stays drawn and reads as a static circular-arrows mark. That is why
a shape was chosen over a motion-only cue. Rule: the running indicator must never rely
on motion alone to be identifiable.

### B33 — row tooltips carry the full session status

Before this pass only a failed row had a tooltip, carrying `statusDetail` alone. It was
hung on `.sidebar-session-body`, not the row, so it does not become the accessible
description of a row that already has an `aria-label`; it stays hung there. It now
carries the full status of the session, composed by a new `sessionRowTooltip()` in the
sidebar model. Content is one fact per line, omitting any line with nothing behind it:
the session title; the status word with the relative time ("running · 2m"); the
branch, plus the worktree name when there is one; the diff stat; the activity phrase;
the runner's failure text prefixed "error: "; the project path last.

The accessible name (`sessionRowAccessibleName`) is unchanged by this. The tooltip is
for the pointer, the aria-label for the reader, and the two are deliberately not the
same string. Task rows get the same treatment: title, state, detail line.

### B34 — worktree becomes an icon on the branch chip

Mock 4a put the literal word "worktree" in the meta line's trailing segments. It
becomes an icon instead: the branch chip's glyph is the existing branch glyph for a
session in the repo's main checkout, and a distinct worktree glyph (a branch mark with
a small box on it) for a session in a managed worktree. The word "worktree" leaves the
visible row.

The duplication question from B34 is answered: the worktree directory basename and the
git branch name are usually the same string (vsagent's own worktrees are created
branch-named), so the row shows one name — the branch — and only appends the worktree
basename as a trailing segment when it actually differs from the branch. Trailing
segments are therefore the diff stat plus that rare differing worktree name. The icon
is `aria-hidden`, so the accessible name keeps the word "worktree" (and the worktree
basename when it differs) in text; the chip also carries a `title` naming which glyph
it is.

A worktree session with no branch to name — a detached HEAD, or one the daemon has not
read a branch for yet — still gets a chip, carrying the worktree's own directory name
(or the bare word "worktree" when there is not even one of those). Without it the row
would say nothing at all about running outside the repo the group header names, which
is the fact the removed word used to carry. The meta line then drops the basename,
since the chip is already showing it.

### B35 — "done" recedes to neutral

Green read as "unread"/new rather than as finished, so done recedes to neutral:
`--va-status-done-text` and `--va-dot-done` both become `--va-text-muted` (VS Code
`descriptionForeground`). Green stays reserved for diff additions (`--va-add`), where
it means added lines and not session state. Done stays distinguishable from idle by
two things that are not hue: it sits one text tier above idle (`--va-text-muted` vs
`--va-text-faint`) and its dot is filled where idle's is a hollow ring.

Measured contrast against the VS Code default themes' sidebar background (Dark Modern
`sideBar.background` #181818, Light Modern #F8F8F8), WCAG 2.x relative-luminance
formula:

- New done text/dot, `--va-text-muted` = `descriptionForeground`: Dark Modern #9D9D9D
  on #181818 = 6.55:1; Light Modern #3B3B3B on #F8F8F8 = 10.55:1. Both clear AA for
  normal text (4.5:1) and the 3:1 non-text floor for the dot.
- The colour it replaces, `color-mix(in srgb, charts.green 55%, foreground)`: Dark
  Modern #A7CFA5 on #181818 = 10.24:1; Light Modern #396637 on #F8F8F8 = 6.32:1. It
  also passed AA. The defect was semantic (green reads as new), not a contrast
  failure — this was not a contrast fix.

Known issue found while measuring, not fixed in this pass: on dark themes
`--va-text-faint` resolves to `color-mix(in srgb, descriptionForeground 65%,
transparent)` = #6E6E6E over #181818 = 3.48:1, below the 4.5:1 AA floor for the small
text it carries (the idle status word, the running activity line). The comment in
`tokens.css` claiming that mix clears AA on dark is wrong. Open for Alex.

### Superseded tokens

| Token | Old value | New value |
| --- | --- | --- |
| running indicator | 8px dot `--va-dot-running` + `va-pulse` opacity animation | circular-arrows SVG in `--va-running`, `--va-status-glyph-size: 11px`, `va-spin 1.4s linear infinite` |
| task running mark | `.sidebar-task-pulse` 6px pulsing dot | same spinner at the same size |
| `--va-status-done-text` | green mix `color-mix(in srgb, charts.green 55%, foreground)` | `--va-text-muted` (`descriptionForeground`) |
| `--va-dot-done` | `var(--va-accent-green)` (`charts.green`, neat) | `--va-text-muted` |
| meta trailing `worktree` label | literal word in text | worktree glyph on the branch chip; basename shown in text only when it differs from the branch |

## Amendment: task-row token figure (B46 sidebar half, 2026-08-21)

The subagent/task row's token count sits in a fixed, right-aligned slot at the end of the
TITLE line, not on the monospace detail line. Rationale: the detail line
(`done - 41 steps - 38k tok - 1m 20s`) clips before its third segment at any sidebar width
narrow enough to ellipsize, so the one fact the row exists to report was the first thing lost.
The title takes the width hit and ellipsizes sooner, which is the correct trade - a subagent's
title is the prompt it was handed and survives truncation; a truncated number does not.

`.sidebar-task-title` is `flex: 1; min-width: 0`; the token slot is `flex: none`, so the number
never shrinks. The row stays two lines.

Colour tier is `--va-task-tokens: var(--va-text-muted)` (6.55:1 dark, 10.55:1 light). NOT
`--va-text-faint`, which the adjacent detail line uses and which B49 measures at 3.48:1 on dark,
below the AA floor. `packages/webview/test/token-contrast.test.ts` pins this mapping.

The unit is written beside the figure, so meaning never rides on colour or position alone. Per
B33 the tooltip and the aria-label are composed separately and each spell the count out in full
rather than abbreviating, since neither is width-constrained.
