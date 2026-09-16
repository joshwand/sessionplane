# Session and subagent state refresh

Every mutable input to an open view must be watched or revalidated. Durable
transcript evidence supplies cold history; runner state supplies live status and
control authority. Neither substitutes for the other.

## Active transcript chain

`activeLeaf` walks parents from `tree.lastRecordUuid`. If the marked leaf lies on
that path, the chain extends through the newest record. Otherwise the marker
selects the rewind/fork branch. Parent traversal is bounded and guards cycles.
The feed advances its byte cursor only over records included in its snapshot.

## Sidecar refresh

`SessionFeed` watches the session transcript and subagent directory for the lifetime
of the subscription. Missing directories are covered by polling. Sidecar size,
mtime and metadata fingerprints identify changed inputs; reads use the shared
bounded sidecar window. Watchers belong to subscribed feeds, not every session on
disk, so polling cost follows open views.

`ChainReducer.attachSubagent(toolUseId, source)` handles three arrival orders:

- An existing subagent item receives updated content and summary through replacement.
- An ordinary Agent tool item becomes a subagent item at the same ID and position
  when its sidecar appears.
- A sidecar arriving before its tool-use record updates the reducer's input map;
  the normal fold consumes it when the record arrives.

Emitting an empty subagent lane for every Agent call is unsafe: older transcripts
can inline sidechain records without ever creating a sidecar. Upgrade-on-arrival
avoids permanently empty lanes. Expanded transcript following is a separate feed
path from replacement of the inline lane summary.

## Task summaries

Attached runner tasks carry live status and supported controls. `ColdTaskCache`
derives read-only task summaries from sidecar metadata when runner evidence is
absent. `TaskSummary.origin` distinguishes runner and transcript evidence. A cold
`closed` state does not assert successful completion; live promotion requires
additional evidence of activity. Disk identity alone grants no Stop authority.

The [recursive task service](m3-detached-work.md) provides a separate opt-in,
root-qualified identity and lineage projection. Legacy session task summaries are
not interchangeable with its canonical task references.

## Verification boundaries

TASK-1 (live sidebar subagents) and TASK-8 (subagent live-tail/view acceptance)
track remaining observed behavior. Refresh mechanisms alone do not establish
those live acceptance results.

Source owners: transcript `tree.ts`/`reduce.ts`, daemon `feed.ts`/`cold-tasks.ts`,
shared `session-view`, and webview transcript/subagent rendering.
