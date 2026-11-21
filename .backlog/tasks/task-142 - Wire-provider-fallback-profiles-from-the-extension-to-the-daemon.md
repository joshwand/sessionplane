---
id: TASK-142
title: Wire provider fallback profiles from the extension to the daemon
status: To Do
assignee: []
created_date: '2026-11-21 09:45'
labels:
  - feature
dependencies: []
priority: medium
type: feature
ordinal: 263152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up to TASK-31.4 (daemon-side quota fallback, merged) and the missing half of TASK-31 AC4. The daemon accepts an ordered profileFallbacks list on sessions.create, sessions.resume and profiles.set and retries a quota-classified failure on the next entry, but the extension never populates it: extension.ts (~line 741) says fallback resolution is not wired, and chat-panel.ts only passes profileFallbacks on profiles.set when resolved. Needed: resolve each fallback profile's credential (SecretStorage first, then the named env var) and send the ordered list on create, resume and manual switch, with no secret echoed or logged. Related: TASK-32 owns timeout/backoff policy and classifying HTTP 403 'Key limit exceeded' (seen from an exhausted OpenRouter key) as quota; TASK-31.7 AC6 (chain after a manual switch) waits on this task.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 sessions.create and sessions.resume carry the ordered fallback list for the session's primary profile, each entry with its own resolved credential
- [ ] #2 A manual profile switch installs the chosen profile plus its fallback chain
- [ ] #3 No fallback credential appears in settings.json, logs, or RPC responses
- [ ] #4 Tests cover chain resolution with a stored secret, with an environment fallback, and with a missing credential skipped deliberately
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
