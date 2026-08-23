# Handoff: time-range subgroups in the All-scope sidebar

Written by the orchestrating session after the first implementation agent was stopped
mid-task. The agent never wrote its own handoff, so everything below is reconstructed
from the worktree state, not from its reasoning. Treat its uncommitted work as a draft
to be reviewed rather than as verified code.

## Where the work is

- Branch: `sidebar-time-subgroups`
- Worktree: `/Users/dev/work/vsagent/.claude/worktrees/agent-a272da349a9b0e741`
- Merge base with `main`: `7ceab56`. `main` has advanced past that point, so rebase onto
  `main` before doing anything else and re-run the checks after the rebase.

## The approved design

The sidebar session list groups by project today. When the scope chip is `All`, a
long-lived project's group holds every session it has ever had and fills the screen.
The fix is a time-range level between the project header and its sessions.

1. Hierarchy: project header > time bucket > session > task. Time buckets appear only
   inside `kind: 'project'` group bodies, and only when `scope === 'all'`. Under Active,
   Today and This workspace the tree is unchanged, with sessions directly under the
   project header. The standalone Pinned and Auto-archived groups are not bucketed, and
   the other-project footer rows are untouched. Project group counts and rollups keep
   describing the whole project, not a bucket.
2. Buckets, newest first, keyed off `session.lastActivityAt` against `now`, on local
   calendar boundaries consistent with the existing `isSameDay` / `isTodaySession`
   helpers: Today, Yesterday, This week (Monday-start), This month, Older. A bucket with
   no sessions emits no row at all.
3. Default expansion: Today open, every other bucket collapsed. This follows
   `defaultExpanded(groupId)` in `packages/webview/src/sidebar/model.ts`, which already
   special-cases the archived group. A user's own toggle wins over the default and
   persists the way group expansion does today.
4. Expand all / Collapse all, already in `Sidebar.tsx` and backed by `allExpanded()` in
   `model.ts`, must cover the new buckets, including buckets inside a project group that
   is currently collapsed. Read the existing doc comment on `allExpanded` first: it
   deliberately writes state for rows that are not on screen, and the same reasoning
   carries to buckets.
5. The bucket row is a collapsible group row with a label and a count pill, indented one
   level below the project header, sessions and tasks indented below it. `ROW_DEPTH`,
   `rowParentId`, `treeRowMeta`, `ancestorRowIds`, `rowExpanded` and its `aria-expanded`,
   `expansionKey` and `rowIdentity` all have to stay correct with the extra level.
   Session row ids must stay unique and stable now that a session's parent row id
   includes its bucket. Keyboard navigation and the virtualized list have to handle the
   added depth.

## What is committed

`6e55bb7 session-view: add sessionTimeBucket, the shared time-subgroup bucketing rule`

- `packages/session-view/src/session-view.ts`: adds `TIME_BUCKET_TODAY`,
  `TIME_BUCKET_YESTERDAY`, `TIME_BUCKET_WEEK`, `TIME_BUCKET_MONTH`, `TIME_BUCKET_OLDER`,
  the `TIME_BUCKET_IDS` tuple, the `TimeBucketId` type, the `TIME_BUCKET_LABELS` record,
  and `sessionTimeBucket(session, now)` which returns the bucket for a session.
- `packages/session-view/test/session-view-tree.test.ts`: tests for that rule.

Neither the rule nor its tests have been verified by a passing run in this session. See
Verification below.

## What is uncommitted

`packages/webview/src/sidebar/model.ts` carries an unreviewed work-in-progress diff of
roughly +144/-21 that starts on the row building. It appears to add:

- `PROJECT_GROUP_ID_PREFIX` and `TIME_GROUP_ID_INFIX` constants.
- `timeGroupRowId(projectRowId, bucket)` and `timeGroupBucket(rowId)` for building and
  parsing bucket row ids.
- `pushTimeGroups(projectRowId, sessions)` inside `sidebarRows`, which buckets a
  project's sessions and pushes a group row per non-empty bucket.
- A rework of the row-parent bookkeeping in `treeRowMeta` toward a `parentOf` map with a
  memoised `levelOf(rowId)`, replacing the fixed `ROW_DEPTH` lookup.

Read this diff critically before building on it. In particular the `parentOf` / `levelOf`
rework touches row metadata that search-results mode also depends on, and nothing
confirms it is right.

## What is not done

1. Rebase onto current `main`.
2. Review the uncommitted `model.ts` diff; keep, fix or discard it on the merits.
3. Gate bucketing on `scope === 'all'`. Confirm this is actually enforced; the WIP may
   bucket in every scope.
4. Confirm bucket rows only wrap `kind: 'project'` bodies, never Pinned, Auto-archived
   or the other-project footers.
5. `defaultExpanded`: Today open, other buckets collapsed.
6. `allExpanded` / `anyRowExpanded`: cover buckets, including those inside a collapsed
   project.
7. `rowParentId`, `treeRowMeta`, `ancestorRowIds`, `rowExpanded`, `expansionKey`,
   `rowIdentity` correct at the added depth, with unique session row ids.
8. `Sidebar.tsx` and `sidebar.css`: render and indent the bucket row, keyboard nav and
   virtualized list correct at the new depth.
9. Tests in `packages/webview/test/` (extend the existing sidebar test file or add a
   sibling): buckets only under scope `all`; Today open and the rest collapsed by
   default; empty buckets omitted; expand-all opens buckets inside a collapsed project;
   session row ids unique; a user toggle overrides the default.
10. Boundary tests for the rule: week edge, month edge, and a session exactly at
    midnight, with `now` pinned explicitly.

## House rules that apply

Prose doc comments explaining why, no emoji, no changelog-style comments, no magic
values inlined at call sites. Do not delete unrelated code or comments, and leave the
currently-unused `includeTodayGroup` option alone. Pure logic belongs in
`session-view.ts` and `model.ts`; `Sidebar.tsx` and `sidebar.css` are for rendering and
indent only.

## Verification

Commands: `pnpm -r build`, `pnpm typecheck`, `pnpm -r test`.

Status: not run in this session. The previous agent may have run some of them, but it
left no record, so treat all three as unverified and run them yourself before reporting
anything as working.
