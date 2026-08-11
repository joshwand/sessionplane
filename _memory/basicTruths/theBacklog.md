# The Backlog

Ordered; from the plan's milestone breakdown. M1 is complete.

## M2 (current)

1. ~~File-history diff viewer~~ — done (fe3de41), human-verified 2026-08-10.
2. ~~New-session creation UI~~ — done (61f6800), simplified per Alex (3f30cce): recent-projects pick then checkout-or-worktree; no model/mode prompts.
3. ~~Permission mode switching~~ — done (61f6800): composer dropdown, `sessions.setPermissionMode` RPC. Follow-up open: the dropdown always starts at "default"; it does not yet read the session's actual mode from `permission-mode` transcript markers.
4. Worktree support: create is done (3f30cce, part of the new-session flow; branches from current HEAD, `worktree.baseRef` handling pending). Remaining: list/prune/merge, tree badges, grouping worktree sessions under the parent repo project, per-project always/never/ask worktree preference for new sessions.
5. Fork from message (fork-point aware; CLI `--fork-session`, SDK `forkSession`).
6. Mid-session `setModel`; context meter (`getContextUsage()` / last-usage sum).
7. Per-session config panel (read CC settings chain; our overrides go in start options — never write `~/.claude.json`).
8. Pagination ("load earlier" in chat); recent-activity quick-pick from `history.jsonl`.

## M3 (not scoped with Alex yet — do not start)

`claude-cli` stream-json runner parity check; codex runner spike; remote daemon over ssh then wss; launchd install; live terminal-session adoption via `/tmp/cc-socks` doorbell; auto-respawn/backoff (agent-dispatch lifecycle doc); usage aggregation ("tokens used today", not fake quota); web client package.

## Open questions

- Quota display: no official API. Plan says show real token totals instead. `~/.claude/.search-index/usage.db` has numbers but is third-party and stale — using it needs Alex's sign-off.
- Daemon version skew: a running daemon serves old code until killed; the version handshake / `shutdownWhenIdle` migration from the plan is not built yet and keeps biting during development.

## Recent changes

- 2026-08-10: F5 launch fixed (env scrub + `--disable-extensions`, b1a212a); diff viewer + live permission round-trip test (fe3de41); new-session creation + permission mode switching (61f6800). Human-verified: F5, sessions tree, chat panel, diff viewer, permission approve/deny.
