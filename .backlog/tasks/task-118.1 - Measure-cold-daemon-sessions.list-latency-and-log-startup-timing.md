---
id: TASK-118.1
title: Measure cold-daemon sessions.list latency and log startup timing
status: To Do
assignee: []
created_date: '2026-10-04 06:10'
labels:
  - daemon
  - performance
dependencies: []
parent_task_id: TASK-118
type: bug
ordinal: 237152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
After a daemon respawn on 2026-10-03, the extension saw `rpc timeout: sessions.list` and `rpc timeout: sessions.subscribe` (30s RPC_TIMEOUT_MS in packages/extension/src/daemon-client.ts) for the first minute or two, with the daemon at about 34% CPU. Evidence: VS Code exthost output log 1-vsagent.log (window6, 2026-10-03 22:29 session) and ~/.vsagent/daemon.log, which records only "listening" and so cannot explain the delay. Suspected but unmeasured cause: first sessions.list scanning ~/.claude/projects (about 1.4 GB, ~2,000 transcripts) while Dropbox competes for CPU and disk. Goal: find out where cold-start time actually goes and make it visible in daemon.log so future reports can be diagnosed from the log alone.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Cold-start time for the first sessions.list against the real ~/.claude/projects and Codex stores is measured, broken down by phase (e.g. per provider discovery, transcript scan, catalog/model-list fetch), and recorded in task notes with the numbers
- [ ] #2 daemon.log records the duration of each startup phase and of slow RPC handlers (above a named threshold constant), so a repeat of this incident shows which phase was slow
- [ ] #3 Unit tests cover the new timing log output
- [ ] #4 Task notes name the dominant cost and propose follow-up fixes without implementing them
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
