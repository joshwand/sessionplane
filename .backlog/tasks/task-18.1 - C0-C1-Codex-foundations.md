---
id: TASK-18.1
title: C0-C1 Codex foundations
status: Pending Review
assignee:
  - '@codex'
created_date: '2026-08-24 06:07'
updated_date: '2026-09-05 01:06'
labels:
  - codex
  - parity
  - foundation
dependencies: []
parent_task_id: TASK-18
type: feature
ordinal: 31000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Vendor generate-ts bindings with a version guard; replace per-call child spawning with one shared long-lived app-server; and distinguish not-installed, signed-out, and empty catalog states.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Generated bindings are vendored and guarded against incompatible server versions
- [x] #2 One shared long-lived app-server serves Codex calls
- [x] #3 Catalog state distinguishes not-installed, signed-out, and empty
- [ ] #4 Not-installed presentation follows Alex's approved decision
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Generate bindings from installed CLI and vendor consumed dependency closure. 2. Add connection version diagnostics and shared transport leases with profile isolation. 3. Expose catalog availability distinctly from empty results. 4. Verify transport and catalog tests plus real CLI read-only smoke.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Foundations compiled; 19 transport/catalog/pool unit tests plus Codex RPC integration passed (20 total). Installed codex-cli 0.153.3 read-only live handshake/account/read/thread/list passed: signed in, no skew. Vendored 136 generated dependency types; shared leases isolate profiles and preserve concurrent session ownership. UI availability presentation awaits C12 integration. Default assumptions after asynchronous question: visible absence and warn/continue skew.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Foundation commit 442f6db integrated as 64cd398. Full monorepo production build and regression suite passed on integrated foundation (all six packages; opt-in live tests skipped). Actual CLI confirms thread/read nonexistent returns -32600 without structured data, so turn-loop implementation must not treat this as a precise not-found code.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Final production build and normal parallel pnpm test passed: 2014 tests (45 protocol,73 session-view,211 transcript,582 daemon,796 webview,307 extension;3 opt-in tests skipped in default suite). Pool reconnect preserves feed listeners and retires failed runners. Final verification uncovered and fixed ordered profile-history writes after close (5a2179f), with deterministic delayed-write regression. Implementation complete; awaiting Alex approval of visible unavailable/signed-out presentation per AC4.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-05 00:35
---
session: 01a06efc-c24a-7091-ad1f-6dbda33c35c0; starting: generate current bindings and audit shared transport and catalog state.
---

author: @codex
created: 2026-09-05 01:06
---
session: 01a06efc-c24a-7091-ad1f-6dbda33c35c0; awaiting human review only: approve implemented Codex availability presentation. No implementation work remains on foundations.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Vendored Codex0.153.3 bindings, version warnings, shared credential-isolated app-server leases, restart-safe feeds and explicit availability states. Production build, 2014 regressions, real signed-in CLI handshake/catalog and production live loop passed. AC4 remains open pending Alex presentation approval.
<!-- SECTION:FINAL_SUMMARY:END -->
