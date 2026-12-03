# Component designs

This directory is the canonical home for all SessionPlane component designs and
specifications. Backlog tracks execution and links here. Historical Backlog
document IDs may redirect here, but must not hold a second design copy.

When implementation lands, reconcile the affected design's status, decisions,
deviations, remaining work, and approval gates with the verified implementation.
Label proposed and shipped behavior clearly. Update the concise
[system architecture](../../basicTruths/systemArchitecture.md) when responsibilities,
ownership, lifecycle, data flow, persistence, or interfaces change. Follow the
Memory section of [AGENTS.md](../../../AGENTS.md), including the explicit
documentation check before task completion.

## Design index

- [Overall plan](sessionplane-plan.md)
- [Codex parity](codex-parity.md)
- [Copilot provider](copilot-provider.md)
- [Copilot inference for Claude sessions](copilot-claude-transport.md) (approved)
- [Codex `/compact` command](codex-compact-command.md)
- [Images and diagrams in chat Markdown](chat-markdown-media.md)
- [Detached work and recursive tasks](m3-detached-work.md) (formerly Backlog `doc-1`)
- [Custom settings window](custom-settings-window.md)
- [Session profile selection](session-profile-selection.md)
- [Model catalog discovery](model-catalog-discovery.md)
- [Model picker for large catalogs](model-picker.md)
- [State refresh](state-refresh.md)
- [Transcript search](transcript-search.md)
- [Web and remote MVP](web-remote-mvp.md)
- [Cloud verification runs](cloud-verification.md)
- [Sidebar implementation plan](sidebar-webview-plan.md)
- [Sidebar visual specification](sidebar-visual-spec.md)
- [Session view visual specification](session-view-visual-spec.md)
