---
id: TASK-31.4
title: Detect quota exhaustion and fall back to the next profile
status: In Progress
assignee:
  - '@claude'
created_date: '2026-08-26 18:51'
updated_date: '2026-08-27 23:40'
labels: []
dependencies:
  - TASK-31.2
  - TASK-31.3
parent_task_id: TASK-31
ordinal: 55000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Close the loop: when a run fails because the current profile is out of quota, retry it on the next profile in the fallback list instead of leaving a dead session.

Detection has to key off a real signal - an HTTP status or a structured error field from the runner - rather than matching on error message text, since message wording is not a contract. Both runners surface failures through onStatus(error, detail) (packages/daemon/src/runners/runner.ts:13,35) into Session.statusDetail (packages/protocol/src/types.ts:69-79), which is where the classification belongs.

The switch must be legible: the session records which profile it ran on and what triggered the change, so a user reading a transcript later can tell that a fallback happened. Coordinate the retry and backoff semantics with TASK-32, which owns the broader timeout behaviour; if that task lands first, reuse its classification rather than adding a second one. Spend and quota display wording belongs to TASK-23 and is out of scope.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Quota and usage-limit exhaustion is classified from a status code or structured error field, not by matching error message text
- [ ] #2 A run that exhausts its primary profile is retried on the next profile in the fallback list
- [ ] #3 The session records which profile it ran on and what caused each switch
- [ ] #4 Fallback terminates with a clear error once every profile in the list is exhausted, with no retry loop
- [ ] #5 A non-quota failure does not trigger fallback and still surfaces as an error
- [ ] #6 Tests cover exhaustion of the primary, exhaustion of every profile, and a non-quota error
- [ ] #7 Falling back translates both the primary and subagent model designations into the next profile catalog by canonical name, and skips a profile that cannot serve an equivalent for either
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Two implementation briefs then review, partitioned so packages/extension (claimed by @codex for 31.3) is untouched.

Brief 1, structured error plumbing and classification (AC 1, and the runner half of AC 5): RunnerEvents.onStatus gains an optional structured error payload {httpStatus?, errorCode?, errorType?}; both runners populate it from what the substrate actually hands them, established by live probe (a deliberately bad OpenRouter key produces an auth failure whose shape proves the plumbing; quota shapes are then unit-tested on the structure, never message text). A pure classifier in a new packages/daemon/src/provider-fallback.ts maps the payload to 'quota' | 'other' from status codes and structured fields only.

Brief 2, fallback chain and wiring (ACs 2, 3, 4, 6, 7): sessions.create and sessions.resume gain an ordered profileFallbacks list carrying each entry's own secret, held in daemon memory only. sessions.send buffers the live turn so an exhausted run can be replayed. On a quota-classified error the daemon re-attaches the same substrate session on the next entry, translating primary and subagent ids by canonical name via translateModelId, skipping any entry that cannot serve an equivalent for both; it records activeProfileId and a profile-history entry on the Session record plus a legible statusDetail sentence per switch. Chain exhausted ends with a clear error and no retry loop; a non-quota error leaves the existing path untouched.

Deliberate scope: one attempt per profile in order, no backoff (TASK-32 owns timeout/backoff policy and is an empty stub today, recorded as the coordination point); profile history lives on the session record, not written into substrate transcripts; a free-text model override with no canonical mapping causes skips per AC 7 rather than a guessed id.

Verification: pure-classifier and chain unit tests; RPC-level tests that the fallback secret is never echoed; a live bad-key run proving a structured status reaches the daemon and does not trigger fallback (the AC 5 live check); pnpm build and pnpm -r test at the end.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Coordination: TASK-32 (better quota timeout handling) is an empty stub with no ACs, so there is no classification to reuse; 31.4 implements its own minimal structured classification and flags backoff policy as TASK-32's to add. Claimed by @claude while @codex holds 31.3 in packages/extension; 31.4 stays in packages/daemon and packages/protocol.
<!-- SECTION:NOTES:END -->
