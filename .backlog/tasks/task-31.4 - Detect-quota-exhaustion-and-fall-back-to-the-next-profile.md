---
id: TASK-31.4
title: Detect quota exhaustion and fall back to the next profile
status: To Do
assignee: []
created_date: '2026-08-26 18:51'
updated_date: '2026-08-27 07:25'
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
