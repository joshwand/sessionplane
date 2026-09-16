---
id: TASK-82
title: Prevent concurrent daemon startups from splitting VS Code windows
status: Done
assignee:
  - '@codex'
created_date: '2026-09-16 17:44'
updated_date: '2026-09-16 17:58'
labels: []
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/daemon-lifecycle.md
type: bug
ordinal: 180152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
After repeated daemon restarts, four processes launched from the old extension bundle were observed. TASK-43 ownership cleanup and orphan watchdog exist, but main.ts checks registration then awaits server startup before publishing, allowing simultaneous spawns to race. Prevent concurrent daemon ownership and protect existing work and registration.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Simultaneous daemon launches for one VSAGENT_HOME yield a single discoverable serving owner before clients can split
- [x] #2 Startup failure or process crash allows safe recovery without overwriting or deleting a live owner registration
- [x] #3 Existing registration cleanup and orphan retirement remain safe, and concurrent built-process regression tests cover startup and recovery
- [x] #4 Architecture and canonical lifecycle design document the shipped ownership protocol and legacy-build limitations
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Add exclusive daemon ownership across registration check, startup and publication; preserve lifecycle cleanup and watchdog safety; reproduce concurrent launch in built-process tests, review adversarially, verify build/tests, reconcile documentation and install fix.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0ab34-b6c5-7b23-a8e0-37e43ba60d92] executor codex; found TASK-43 historical fix and surviving check-then-start race. Implementation delegated in /private/tmp/vsagent-daemon-singleton.

[01a0ab34-b6c5-7b23-a8e0-37e43ba60d92] Implementer /root/daemon_singleton (codex) checkpoint 43fd9d0: prepared-directory lifetime election, exact-owner stale recovery, atomic registration, watchdog drain, input-safe retirement and single-flight shutdown. Agent tsc and 15 registration tests passed; built concurrent-process regressions next. Adversarial review by /root/singleton_protocol_review identified and addressed stale-renaming and watchdog late-publication races. Root verified logs: four listeners at identical timestamp, followed by successful eventual orphan cleanup; TASK-43 remains functional but did not prevent initial split.

[01a0ab34-b6c5-7b23-a8e0-37e43ba60d92] Parent independently built workspace and ran full suite: new registration+real-process regressions 17/17, webview 861, extension 375, protocol 49, session-view 73, transcript 213 pass. Concurrent daemon suite: 932 passed, 12 failed, 4 skipped; all 10 failing files passed serial recheck (147 tests), including built restart lifecycle. Reviewed commits 43fd9d0, 44ff881, d17c669 merged with ancestry; clean worktree/branch removed. Reconciled systemArchitecture.md and added canonical designs/daemon-lifecycle.md, including lifetime ownership, crash recovery, watchdog draining and legacy window limitation. Packaged new bundle for installation; user must reload all old extension hosts before restarting daemon.

[01a0ab34-b6c5-7b23-a8e0-37e43ba60d92] Installed /private/tmp/vsagent-daemon-singleton.vsix successfully with code --install-extension --force. Running shared daemon was not forcibly stopped; all old windows need one reload followed by daemon restart.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0ab34-b6c5-7b23-a8e0-37e43ba60d92] Prevented simultaneous modern daemon startup with exclusive prepared-directory lifetime ownership. Four-way startup and crash-recovery tests prove one serving owner and no listening losers. Atomic registration and drained watchdog prevent late shutdown writes. Build and targeted/full UI checks pass; all daemon failure files pass serial recheck. Architecture and canonical daemon lifecycle design reconciled. Old windows must reload to adopt the protocol.
<!-- SECTION:FINAL_SUMMARY:END -->
