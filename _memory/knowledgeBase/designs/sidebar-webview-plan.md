# vsagent sidebar Option B: webview sidebar to match mock 4a

Status review 2026-09-16: all four implementation stages landed in August 2026;
the sidebar is now a React webview (`extension/src/sidebar-view.ts`,
`webview/src/sidebar/`) using shared `session-view` grouping/presentation logic.
Alex's choices were theme-mapped tokens, project grouping with Pinned/Archived,
full scope chips, native VS Code context menus, and nested task rows derived from
mock 3a. Later changes added time buckets, manual archive and status refinements.
The scoping questions and source survey below describe the pre-build state, not
outstanding permission to start the sidebar. Live subagent acceptance remains
separately tracked under TASK-1/TASK-8.

Scoping plan, 2026-08-15. Revisits D-series decision 1 (2026-08-12), which kept the
sidebar a native TreeView ("Option A") and named the webview sidebar ("Option B") a
later candidate after dogfooding. This plan assumes Alex now wants Option B built.
Full D3 (search input + chip row) and D1's exact palette were explicitly deferred to
this option and come back into scope here.

Sources: mock 4a in `_memory/knowledgeBase/reference/Agent Hub.dc.html` (lines
229-317), sibling mocks 3a/4b/1a/1d/5a/5c, and a survey of the current code
(`tree.ts`, `tree-model.ts`, `extension.ts`, `chat-panel.ts`, webview build).
The extracted mock spec (anatomy, token table, state taxonomy) is the companion
document `sidebar-visual-spec.md`.

## What the mock asks for that a TreeView cannot do

Mock 4a is a 376px sidebar: uppercase "Agent sessions" header with three 22x22 icon
buttons (new / search / overflow); project-grouped list (no Pinned/Today/status
groups — 4a groups by project, with folder icon, monospace path, and a right-aligned
count pill per project); collapsed project rows carrying an attention rollup ("1
needs you"); an Archived bucket with count; and session rows with up to three lines:

- line 1: title (weight and color track state) + right-aligned relative time
- line 2: colored status word (`running` #8fb4d8, `done` #8fae8c, `needs you`
  #c9a95e, `failed` #f14c4c) · git-branch glyph + branch chip · trailing worktree
  label or `+312 −44` diff stat
- line 3 (active sessions only): pencil glyph + current file path, RTL-truncated so
  the tail of the path survives narrow widths

Plus: 8x8 status dots (pulsing blue for running, solid green for done, hollow for
idle; 3a adds a rounded amber square for needs-you), a 2px left accent bar and
tinted background on the selected row, a reserved twisty gutter with a `·`
placeholder on leaf rows, and count pills. None of this fits TreeItem's one label +
one description; the entire description-line priority budget in `tree-model.ts`
(~200 lines plus its tests) exists only to compress this into one line and is
deleted by this change.

Two findings from the mock worth pinning down before build:

1. 4a's "tasks nested under their session" region is literally empty in the file —
   the twisty affordance is specified but no child-row design exists in 4a. The
   task-row design to use is mock 3a's "Running tasks" group (badge chip + two-line
   body + right-hand stop/pulse affordance) rendered nested, and 4b's chip strip is
   its in-session companion.
2. Mock 5a's lane-model note explicitly says detached jobs must not nest under
   sessions in the sidebar — they belong in the 5c dock (M3). Current `TaskKind` is
   only `subagent | tool-run` (badges SUB/RUN; there is no SH/BG in this build), so
   nesting today's tasks under sessions is consistent with the lane model. No
   conflict until M3, at which point detached work gets the dock, not sidebar rows.

## What the survey established (the good news)

- `tree-model.ts` is already pure and vscode-free: grouping, auto-archive, scope
  matching, relative time, task rows all run anywhere. Its one portability blocker
  is `import { basename, sep } from 'node:path'` — two trivially reimplementable
  string helpers. Most of the shaping logic moves into the webview intact.
- `vsagent.openChat` already takes a plain sessionId string, so click-to-open needs
  no rewiring: view posts a message, host runs `executeCommand('vsagent.openChat',
  id)`.
- TreeView API coupling is exactly four points: `createTreeView`, `view.visible`,
  `view.onDidChangeVisibility`, `view.description`. No `reveal`, no badge, no
  drag-and-drop anywhere. `WebviewView` has all four equivalents, and
  `createVisibilityCatchUp` ports as-is.
- `view/title` toolbar menus (`new`, `filter`, `refresh`) keep working unchanged
  for webview views. The activity-bar container and icon carry over; the only
  manifest change for the view itself is `"type": "webview"` on
  `views.vsagent[0]`.
- No new daemon RPCs are required. `Session` already carries status, liveness,
  needs, activity {summary, kind}, diffStat, turnCount, costUsd, contextUsage,
  gitBranch, worktreePath, tasks — and `activity.kind`
  (`running | needs-input | result | idle`) is currently unused by the tree, so the
  mock's status taxonomy can be styled with zero daemon change.
- `WebviewView.badge` (ViewBadge, VS Code >= 1.72; engines is ^1.95) is a new
  affordance the TreeView never had: a needs-you count on the activity-bar icon.

## The real costs

1. Context menus. All seven `view/item/context` entries die with the TreeView
   (`viewItem` has no webview analogue). Replacement: `webview/context` menu
   contributions plus `data-vscode-context` attributes on rows — keeps native menu
   chrome and the existing commands, at the cost of re-plumbing `when` clauses.
   The node-shaped command handlers (`revealTranscript`, `copySessionId`,
   `worktrees`, `worktreeMerge`, `worktreeRemove`, `pinSession`, `unpinSession`)
   all destructure `node.session`/`node.project` and need to accept a sessionId or
   project path argument instead.
2. Keyboard navigation and accessibility. The native tree gave arrow-key nav,
   type-to-filter, and correct ARIA semantics for free. A webview sidebar must
   hand-build `role="tree"`/`treeitem"`, `aria-expanded`, and roving tabindex.
   This is the largest hidden cost and should be an explicit stage, not a
   follow-up.
3. Second webview bundle. The vite config is single-entry IIFE with hard-coded
   `main.js`/`main.css` names, and `chat-panel.ts` hard-codes those paths in its
   HTML. Options: (a) one bundle routed at runtime by a `data-view` attribute —
   zero build change but the sidebar loads the whole chat app; (b) multi-entry
   rollup input with `format: 'es'` and `<script type="module">` — clean, modest
   config work, needs the esbuild copy list extended; (c) a second vite config and
   watcher. Recommendation: (b).
4. Host/view state protocol. New bridge messages: host pushes sessions (full list
   + upserts), pin ids, scope, workspace roots (host-only fact; also start
   listening to `onDidChangeWorkspaceFolders`, which nothing does today), daemon
   connection state ("Connecting…"/"Reconnecting…"/bundle-missing must still
   render); view posts open/pin/unpin/scope-change/context-menu commands and the
   existing `ready` handshake (same pattern as the chat panel, needed because a
   WebviewView is disposed and re-resolved unless `retainContextWhenHidden` is
   set — which it should be, matching the chat panel's choice; note for views it
   goes in the registration options, not the webview options).
5. Test migration. `test/tree.test.ts` (862 lines) targets `tree-model.ts`
   directly. Grouping/pinning/scope/task-row tests move with the logic into the
   webview's vitest+jsdom setup; the description-budget tests (~200 lines) become
   obsolete. The VS Code smoke suite asserts four command ids exist — keep those
   ids alive.

## Decision points for Alex (numbered for reference)

1. Palette: literal mock hex, or the established `--va-*` token layer mapped to
   theme variables with mock hex recorded beside each token (the 2026-08-14 call
   for the session view)? Recommendation: extend the existing token layer — the
   visual spec already reserved the single-file swap to literal hex, and a sidebar
   that ignores the user's theme while the rest of VS Code follows it will look
   broken. This partially reverses "D1 exact palette returns with Option B": the
   structure returns; the hex stays behind tokens.
2. Grouping model: 4a groups purely by project with no Pinned/Today/status groups,
   while the shipped Option A tree has Pinned/Today/Auto-archive groups (D2). Keep
   the D2 groups inside the webview (mock-styled), or adopt 4a's flat
   project-grouping with attention rollups? Recommendation: adopt 4a's project
   grouping and keep Pinned; drop the Today duplicate group (its job — recency — is
   served by most-recent-first project ordering); keep Auto-archive as the
   Archived bucket. But this discards recently built D2 behavior, so it is Alex's
   call, and dogfooding evidence about which grouping he actually reaches for is
   exactly what the deferral was waiting on.
3. Search and chips (full D3): 4a hides search behind the header `⌕` icon; the
   visible search field + chip row exists only in mock 1a. Inline-expandable
   search field on `⌕` click, plus 1a's chips (`Active 4` / `This workspace` /
   `All 61`)? Or keep the scope cycle on the toolbar filter command? Recommendation:
   in-view chips replacing the `view.description` scope label, search expanding
   from the icon; persist scope in `workspaceState` (now cheap, currently
   in-memory only).
4. Context menus: native chrome via `webview/context` + `data-vscode-context`
   (recommended), or fully in-view HTML menus (more styling control, more code,
   non-native feel)?
5. Task nesting: build the nested task rows now using 3a's task-row design (the 4a
   region is empty in the mock), or ship the session rows first and nest tasks in
   a follow-up stage? Recommendation: stage it last within this batch (stage 4
   below) — the D6 data plumbing already exists and is live-only, so it is
   view-work only.

## Build plan (four stages, each testable; NoGiantLeaps)

Stage 1 — plumbing, ugly but live. `"type": "webview"` on the view;
`SidebarViewProvider` registered in `activate()` with `retainContextWhenHidden`;
multi-entry ES build (`main` + `sidebar`) and the esbuild copy list; parameterized
HTML/CSP helper shared with `chat-panel.ts`; bridge messages and `ready` handshake;
`node:path` shims so `tree-model.ts`'s pure functions compile into the webview
bundle (move them to a shared module — candidate: a new `packages/webview/src
/sidebar/model.ts` or hoist into `@vsagent/protocol`-adjacent shared code); render
a flat unstyled session list; click opens chat; connection-state message rendering.
Exit test: EDH shows live sessions in the webview view, updates on
`session.updated`, opens chats.

Stage 2 — 4a visual fidelity. Token layer additions from the mock table (surfaces,
dividers, dots, pills, accents, folder icons, pulse keyframes); three-line rows
with the state-tracked typography; RTL path truncation; project group rows with
count pills and needs-you rollups; Archived bucket; selected-row accent; hover
states; relative-time ticking inside the view (drop the host 30s ticker). Consume
`activity.kind` for status styling. Exit test: side-by-side against the mock.

Stage 3 — interactions. Context menus (per decision 4); pin/unpin round-trip
through globalState; scope chips + search (per decision 3) with `workspaceState`
persistence; workspace-roots push + `onDidChangeWorkspaceFolders`; command handler
rewiring to sessionId/path arguments; `WebviewView.badge` needs-you count;
keyboard navigation and ARIA tree semantics (explicitly in scope here, not
deferred). Also pick up the two known event gaps while the wiring is open:
consume `session.removed` and the `daemon.status` event.

Stage 4 — nested tasks + test migration. Task rows per 3a's design nested under
sessions (SUB/RUN badges, live metrics, stop affordance calling the existing
`sessions.stopTask`); port `tree.test.ts` logic tests into the webview suite;
retire the description-budget machinery and its tests; delete `tree.ts` and the
TreeItem layer; update the smoke suite if any command ids changed.

Out of scope, unchanged from prior decisions: the 5c detached dock and any
detached-job rows (M3); the 1d attention-ordered board (un-iterated design);
right-click-to-new-session on project rows is cheap to include in stage 3 if
wanted (backlog item NN).

## Effort shape

Comparable to one D-series batch, as the original Option B estimate said, but the
survey removed the scarier unknowns: data plumbing is done (D1's daemon fields),
shaping logic is portable, and open-chat needs no rewiring. The genuinely new work
is stage 3 (menus + a11y), which is also the least parallelizable. Stages 1-2 and
stage 4's view work suit the usual pattern: Fable plans (this document), Opus
implements per stage in a short-lived worktree, Fable reviews adversarially,
Sonnet applies fixes, fast-forward merge per stage.
