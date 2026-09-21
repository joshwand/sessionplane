# Codex core-loop parity

Core-loop parity means chat, streaming, approvals, interruption, model selection,
token accounting, supported attachments, paging and search have usable Codex paths.
Claude-specific controls are hidden or explain their absence. TASK-18 retains
Extension Host acceptance; TASK-66 tracks the async-user-question defect.

## Connection and read ownership

A daemon-owned pool shares long-lived `codex app-server` children by environment and
configuration. Catalog, runner and feed leases use those connections; credential
overlays remain isolated. Session closure releases leases and daemon shutdown ends
the pool. GUI launches recover the shell PATH needed by configured provider and MCP
commands.

History and live items both come from the app-server protocol. `CodexFeed` applies
item notifications and deltas incrementally and pages older items through the
protocol. A separate rollout-file reader would couple the application to an
uncontrolled storage format and duplicate the protocol's read path.

Claude's disk-history/runner-overlay design therefore does not apply to Codex.
Unavailable or signed-out CLI states must be distinguished from an empty catalog;
missing provider access is not an empty conversation.

Resumed runners retain the authoritative thread's active or waiting status until
a terminal notification arrives. Notifications received during resume take
precedence over its snapshot. This prevents automatic job-completion messages
from treating a resumed active turn as idle; legacy responses without status
retain the idle fallback.

## Protocol and rendering

Vendored bindings are generated from CLI 0.153.3. Regenerate with
`node scripts/vendor-codex-bindings.mjs`; a runtime version mismatch warns and
continues rather than silently implying an exact match.

Typed item adapters preserve provider metadata and feed shared chat components.
Child conversations render inline. Compatible file edits use the shared per-file
edit cards. Permission replay retains effective session approval state and exact
request ownership across panel reopen.

Resume and live notifications provide total and last-turn token breakdowns.
Last-turn usage represents context occupancy; cumulative usage does not. There is
no token-usage query or cost-in-dollars field in the consumed protocol. Search
returns thread snippets without item IDs, so results open the thread rather than
inventing a message target.

## Capability boundaries

| Surface | Behavior |
| --- | --- |
| Claude file-history diff viewer | Not offered for Codex; native turn-diff work is separately scoped. |
| Settings-tier inspector | States that the inspector applies to Claude sessions. |
| Prompt history and slash commands | Native `/compact` and `/rename <name>` are available for attached idle sessions; see [compaction](codex-compact-command.md) and [renaming](codex-rename-command.md). Other commands and Codex-native history/skills remain separately scoped. |
| Fork-from-message | Hidden; native thread fork is separate work. |
| PDF and text-file attachments | Hidden where no equivalent input contract exists. |
| Cost readout | Token counts, not invented dollar values. |
| Search | Provider-grouped results; no fabricated item jump. |
| Missing CLI or authentication | Visible availability state, not an empty result. |

Native rollback, archive/delete, realtime, cloud tasks, structured output and
local-model routing are not implied by core-loop parity. Unsupported server requests
must receive explicit, truthful outcomes rather than fabricated approval.

## Acceptance

The [acceptance checklist](../../../docs/codex-acceptance.md) covers live provider and
Extension Host behavior. Protocol fixtures and daemon RPC tests cover paging,
approvals, attachment handling, feed routing and capability absence. Automated
coverage does not resolve unchecked manual acceptance or the async-question defect.
