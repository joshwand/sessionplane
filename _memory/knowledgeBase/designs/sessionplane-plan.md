# SessionPlane product and architecture plan

SessionPlane provides a VS Code surface for local Claude Code and Codex sessions:
project-based browsing, rich streaming conversations, approvals, file navigation,
diffs, subagent views, worktrees and provider configuration. Sessions belong to a
standalone daemon so their lifetime is independent of an editor window.

[System architecture](../../basicTruths/systemArchitecture.md) describes current
component ownership. [Project scope](../../basicTruths/projectScope.md) and Backlog
identify delivered capabilities, remaining work and acceptance gates.

## Architectural decisions

- A thin VS Code host communicates with a local daemon over authenticated WebSocket
  JSON-RPC. Browser and remote clients must reuse that service boundary.
- Claude uses the Agent SDK for execution and bounded disk reads for persisted
  history. Codex uses its app-server protocol for execution, history and live items.
- Protocol and daemon code never import VS Code; webview code never imports Node.
  Shared session presentation belongs in the platform-neutral `session-view` package.
- Provider-owned history is read-only to the store. SessionPlane metadata belongs under
  `SESSIONPLANE_HOME`; profile/environment secrets are resolved for launch and excluded
  from persisted session-history metadata.
- Transcript reads are bounded and incremental. Real transcripts can exceed 250 MB;
  whole-file buffering is not an acceptable navigation or indexing strategy.
- Unknown provider records degrade visibly without crashing the parser or inventing
  supported controls. Process or transcript identity alone grants no control authority.

## Product surfaces

The React sidebar groups sessions by project, supports search and scopes, and exposes
source-backed status. Chat panels render virtualized provider-neutral items,
permission cards, file edits and subagent conversations. Provider differences belong
in adapters and capability data rather than duplicated presentation components.

Worktree and fork actions preserve provider semantics. Claude file-history backups
support native diffs; Codex-only or unsupported operations must not appear as working
controls. Context occupancy and token totals are distinct measurements; neither is
an invented quota-remaining value.

Provider selection is per session, with explicit endpoint/credential choices and
CLI authentication as the initial picker choice. Environment configuration is scoped
and secret-aware. [Profile selection](session-profile-selection.md) defines the
remaining fallback and live-switch work.

[Detached work](m3-detached-work.md) separates recursive provider tasks from
persistent process jobs. Managed jobs have independent supervisors; observed
processes remain outside signal authority. Manual output delivery requires visible
acceptance before reader acknowledgement. Periodic delivery and terminal log
handoff retain their own gates.

## Planned extensions

[Web and remote clients](web-remote-mvp.md) reuse the protocol and UI without assuming
local files or VS Code APIs. The [custom settings window](custom-settings-window.md)
is a proposed configuration UI, not the existing session settings inspector.
Further provider-native capabilities, lifecycle automation and usage views require
explicit scope and capability contracts.

## Verification

Pure parsers, reducers and presentation helpers use fixtures. Daemon integration
tests use temporary homes and explicit provider/process doubles. Provider behavior
that cannot be established by those doubles requires opt-in live characterization.
Packaged artifacts, host interactions and approval gates need evidence at their own
boundaries; unit-test success does not establish manual acceptance.
