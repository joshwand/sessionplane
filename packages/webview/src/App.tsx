import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';

import type { ChatItem, ModelShortlist, ModelShortlistKey, Session, TaskSummary, TurnTokenEstimate } from '@sessionplane/protocol';

import {
  onHostMessage,
  vscodeApi,
  type CommandInfo,
  type ComposerProfileOption,
  type FileSuggestionState,
  type ModelChoice,
  type SettingsEntry,
  type SettingsOverrides,
  type ViewMessage,
} from './bridge.js';
import {
  attachmentFromFile,
  isOversizeImage,
  oversizeImageMessage,
  probeImageDimensions,
  turnCapacityRefusal,
  wireAttachments,
  type AttachmentSource,
  type ImageDimensions,
  type PendingAttachment,
} from './attachments.js';
import { BlockingBar } from './BlockingBar.js';
import { applyStar } from './model-combobox/filter.js';
import { ChatItemView, OpenTodosProvider, ToolChainView } from './blocks.js';
import {
  DelegationProvider,
  type SubagentTranscript,
  type TranscriptRef,
} from './delegation.js';
import { groupRows, openTodoIds } from './folds.js';
import { findJumpRowIndex, pageBytesSpent, shouldKeepPaging } from './jump.js';
import { StatusLine } from './StatusLine.js';
import { LatencyTracer } from './latency-trace.js';
import { WorkProjection } from './work-projection.js';
import { BackgroundWorkDock, type BackgroundWorkDockHandle, type JobOutputView } from './BackgroundWorkDock.js';
import { ComposerWorkSummary } from './ComposerWorkSummary.js';
import {
  IDLE_STATUS_LINE,
  statusLineReduce,
  type StatusLineEvent,
  type StatusLineState,
} from './turnStatus.js';
import { Composer, type ComposerHandle } from './Composer.js';
import { ComposerPickers, ComposerReadouts } from './ComposerToolbar.js';
import { Markdown } from './markdown.js';
import { MessageQueue } from './MessageQueue.js';
import { SessionHeader, editedPaths } from './SessionHeader.js';
import { SessionProvider, SessionRoot } from './provider.js';
import { SettingsPanel } from './SettingsPanel.js';
import { type PermissionRequestState } from './permissions.js';
import { RunningGlyph } from './RunningGlyph.js';
import {
  EMPTY_QUEUE,
  canRelease,
  queueReduce,
  type QueueEvent,
  type QueueResult,
  type QueuedMessage,
  type QueueState,
} from './queue.js';

/** Within this distance of the bottom, the view stays pinned as content grows. */
const STICK_TO_BOTTOM_THRESHOLD_PX = 60;
/** Breathing room between the last transcript item and the dock below the list. */
const LIST_BOTTOM_GAP_PX = 8;
/**
 * How often the standalone subagent reader asks for its sidecar again while
 * the run behind it is still going. Nothing pushes sidecar records at the
 * reader — it holds one answer to one RPC — so following a live subagent is
 * asking again, and this is the gap between asks. Close enough to the
 * daemon's own sidecar refresh that the reader does not visibly lag the
 * inline lane, far enough apart that a long run is not a steady stream of
 * whole-transcript reads.
 */
const SUBAGENT_FOLLOW_POLL_MS = 3_000;

/**
 * A session in one of these statuses has no turn in flight or has ended, so a
 * pending permission or question card is stale. 'error' is excluded: the
 * daemon keeps a runner attached after a recoverable error, so an open card
 * stays answerable; when the runner really dies the daemon broadcasts
 * permission.resolved for each request.
 */
function isPermissionTerminalStatus(status: Session['status']): boolean {
  return status === 'idle' || status === 'done';
}

/**
 * How long a jumped-to row stays marked. Long enough to find on a page that
 * just moved under a backward-paging scroll, short enough that it reads as a
 * pointer at where you landed rather than a permanent state of that row.
 */
const JUMP_HIGHLIGHT_MS = 2_500;

/**
 * Shown when a jump gives up because it spent its whole byte budget still
 * paging backward — there is more history left, unlike the "reached the
 * start of the transcript" case, which says nothing since a hit that turns
 * out to be wrong about a session is not something a banner can usefully
 * explain. The design doc requires this one to say so explicitly: a jump
 * that silently narrowed to "the most recent 16 MB of history" would be a
 * scope change, not a detail.
 */
const JUMP_BUDGET_EXCEEDED_MESSAGE =
  "Couldn't find that match within the backward-paging budget for this session.";

interface LiveText {
  text: string;
  thinking: string;
}

export function App(): JSX.Element {
  // The dock and composer will subscribe to this one owner in their follow-up
  // tasks. Keeping it here makes host snapshot/event ordering independent of
  // either surface mounting first.
  const workProjection = useRef(new WorkProjection());
  const latencyTracer = useRef(new LatencyTracer());
  /** Messages whose echoed row is committed but not yet painted (W3 pending). */
  const awaitingPaint = useRef<string[]>([]);
  const [, redrawWorkProjection] = useState(0);
  const backgroundWorkDockRef = useRef<BackgroundWorkDockHandle>(null);
  const [jobOutput, setJobOutput] = useState<Record<string, JobOutputView | undefined>>({});
  const [backgroundActionResults, setBackgroundActionResults] = useState<Record<string, string | undefined>>({});
  const [session, setSession] = useState<Session | undefined>();
  const [items, setItems] = useState<ChatItem[]>([]);
  const [live, setLive] = useState<LiveText | undefined>();
  const [permissions, setPermissions] = useState<PermissionRequestState[]>([]);
  const [commands, setCommands] = useState<CommandInfo[]>([]);
  const [models, setModels] = useState<ModelChoice[]>([]);
  const [shortlistEntry, setShortlistEntry] = useState<{ key: ModelShortlistKey; shortlist: ModelShortlist } | undefined>(undefined);
  // undefined means no 'profiles' message has arrived for this session yet —
  // distinct from an answer that carries only the unprofiled row.
  const [profiles, setProfiles] = useState<ComposerProfileOption[] | undefined>(undefined);
  const [currentProfileId, setCurrentProfileId] = useState<string | null>(null);
  // The shortlist applies only to the profile (or, unprofiled, the provider) it was keyed for,
  // whichever of the `modelShortlist` and `profiles` messages arrives first.
  const shortlist = shortlistEntry !== undefined && ('profileId' in shortlistEntry.key
    ? shortlistEntry.key.profileId === currentProfileId
    : currentProfileId === null) ? shortlistEntry.shortlist : undefined;
  const [suggestions, setSuggestions] = useState<FileSuggestionState | undefined>();
  /** Attachments the next turn will carry, in the order they were added. */
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  /** The daemon's estimate for the last turn that carried attachments. */
  const [sentTokens, setSentTokens] = useState<TurnTokenEstimate | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [permissionMode, setPermissionMode] = useState('default');
  // A rejected optimistic selection returns to daemon truth, even when a
  // subsequent refresh repeats the same mode and cannot retrigger an effect.
  const confirmedPermissionModeRef = useRef('default');
  /**
   * Whether the host has an editor to capture a selection from. Starts true so
   * the control is live from the first paint; the host answers `ready` with the
   * truth, which arrives before anyone can click.
   */
  const [hasEditor, setHasEditor] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** Settings snapshot from the last getSettings; undefined until one arrives. */
  const [settings, setSettings] = useState<
    {
      cwd: string;
      applicable?: boolean;
      reason?: string;
      entries: SettingsEntry[];
      overrides: SettingsOverrides;
    } | undefined
  >();
  /** Set when the last getSettings failed; cleared by a fresh request or a successful reply. */
  const [settingsError, setSettingsError] = useState<string | undefined>();
  /** Byte-offset cursor for the next backward page; undefined hides the button. */
  const [earlierCursor, setEarlierCursor] = useState<string | undefined>();
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  /**
   * A search hit's record being chased down (B43 increment 4), while it is
   * not yet among the loaded rows. `bytesSpent` is the running cost of the
   * backward pages already fetched hunting for it, checked against
   * JUMP_BYTE_BUDGET so a hit in a pathologically large session gives up
   * rather than reading the whole transcript. Undefined once the record is
   * found (or the hunt has given up).
   */
  const [jumpTarget, setJumpTarget] = useState<{ uuid: string; bytesSpent: number } | undefined>();
  /** The row a jump landed on, transiently marked; see JUMP_HIGHLIGHT_MS. */
  const [jumpHighlightRowId, setJumpHighlightRowId] = useState<string | undefined>();
  /** Bumped per prepend; keys the scroll-anchoring layout effect. */
  const [prependCount, setPrependCount] = useState(0);
  /**
   * Items that headed the loaded window when a page was prepended above them.
   * They start their own row so a prepended run of tool calls cannot merge
   * into the fold the reader is anchored on.
   */
  const [pageSeams, setPageSeams] = useState<ReadonlySet<string>>(() => new Set());
  /** Composer submissions waiting for the current turn to yield. */
  const [queue, setQueue] = useState<QueueState>(EMPTY_QUEUE);
  /**
   * Id of the message the composer dispatched straight out, while it was the
   * user's only copy. A message released from the queue instead has a row of
   * its own to go back to, so the two are told apart by this rather than by
   * the queue state, which does not record where a message came from.
   */
  const composerSendRef = useRef<string | undefined>(undefined);
  /** Session identity gates picker hydration so a closed-session snapshot cannot retain another session's facts. */
  const sessionIdRef = useRef<string | undefined>(undefined);
  /** A local picker change wins over stale same-session snapshots until the host confirms or refuses it. */
  const pendingPermissionModeRef = useRef<string | undefined>(undefined);
  /** What the live status line at the transcript tail says (D13). */
  const [statusLine, setStatusLine] = useState<StatusLineState>(IDLE_STATUS_LINE);
  /** Sidecar transcripts fetched for expanded subagent panels, by agentId. */
  const [transcripts, setTranscripts] = useState<Record<string, SubagentTranscript>>({});
  /** Stops the daemon refused, by taskId, so the row that asked can say so. */
  const [taskErrors, setTaskErrors] = useState<Record<string, string>>({});
  /**
   * The subagent shown read-only over the transcript, asked for from outside
   * it. Undefined while nothing is being read that way.
   */
  const [subagentView, setSubagentView] = useState<SubagentViewRequest | undefined>(undefined);
  /**
   * Ask the host for one sidecar transcript and park the row on 'loading'
   * until it answers. Both the inline subagent panels and the read-only reader
   * come through here, so one fetch serves whichever asks second.
   */
  /** Mirror of the fetched transcripts, read from the host-message listener. */
  const transcriptsRef = useRef<Record<string, SubagentTranscript>>({});
  useEffect(() => {
    transcriptsRef.current = transcripts;
  }, [transcripts]);
  const requestTranscript = useCallback((ref: TranscriptRef): void => {
    setTranscripts((prev) =>
      storeTranscript(prev, [ref.agentId, ref.toolUseId], { status: 'loading' }),
    );
    vscodeApi().postMessage({ type: 'loadSubagentTranscript', ...ref });
  }, []);
  /**
   * Ask again for a transcript already on screen, without parking it back on
   * 'loading'. The RPC reads the sidecar off disk on every call, so the only
   * stale thing is this cache; blanking the reader to a loading line every
   * few seconds would cost more than the staleness it announces.
   */
  const refreshTranscript = useCallback((ref: TranscriptRef): void => {
    vscodeApi().postMessage({ type: 'loadSubagentTranscript', ...ref });
  }, []);
  /** Opens only the inspection route this provider exposes for a direct task. */
  const inspectSessionTask = useCallback((task: TaskSummary): void => {
    if (session?.provider === 'codex') {
      // Codex task ids are child thread ids, so the existing session route is
      // the supported conversation view for this provider.
      vscodeApi().postMessage({ type: 'openSession', sessionId: task.taskId });
      return;
    }
    const ref: SubagentViewRequest = { label: task.label, agentId: task.taskId };
    if (task.toolUseId !== undefined) ref.toolUseId = task.toolUseId;
    setSubagentView(ref);
    const fetchRef: TranscriptRef = { agentId: task.taskId };
    if (ref.toolUseId !== undefined) fetchRef.toolUseId = ref.toolUseId;
    if (readTranscript(transcriptsRef.current, fetchRef)?.status !== 'ready') requestTranscript(fetchRef);
  }, [requestTranscript, session?.provider]);
  /** Whether the run the reader is showing is still going. */
  const readerFollowing =
    subagentView !== undefined && readerTask(session?.tasks, subagentView)?.state === 'running';
  // Following a live subagent in the reader means asking for its sidecar
  // again on an interval: the run is nobody's runner here, so no records are
  // pushed and the answer already on screen never grows on its own. A run
  // that has stopped needs none of this — its transcript is final — so the
  // polling ends with the run, and with the reader.
  useEffect(() => {
    if (subagentView === undefined || !readerFollowing) return undefined;
    const ref: TranscriptRef = {};
    if (subagentView.agentId !== undefined) ref.agentId = subagentView.agentId;
    if (subagentView.toolUseId !== undefined) ref.toolUseId = subagentView.toolUseId;
    const timer = setInterval(() => refreshTranscript(ref), SUBAGENT_FOLLOW_POLL_MS);
    return () => clearInterval(timer);
  }, [subagentView, readerFollowing, refreshTranscript]);
  // The queue machine is driven from the host-message listener and from event
  // handlers, both of which close over stale state; mirrors keep the reductions
  // reading current values.
  const queueRef = useRef<QueueState>(EMPTY_QUEUE);
  /**
   * Imperative handle onto the composer's draft: puts a refused message back
   * in it, and loads one back in when the user edits a queued message.
   */
  const composerRef = useRef<ComposerHandle>(null);
  /** Monotonic source of attachment ids, for list keys and per-chip removal. */
  const nextAttachmentId = useRef(1);
  /**
   * Mirror of the attachment list, read where state has not flushed yet: a
   * pasted batch is added file by file within one tick, and each file's
   * against-the-turn-limit check has to see the ones before it.
   */
  const attachmentsRef = useRef<PendingAttachment[]>([]);
  const statusRef = useRef<Session['status'] | undefined>(undefined);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  /** Scroll metrics captured just before a prepend, consumed by the layout effect. */
  const prependAnchor = useRef<{ scrollHeight: number; scrollTop: number } | undefined>(undefined);
  /**
   * Mirror of earlierCursor, read from the host-message listener (registered
   * once, so its own closure over the state is permanently stale — the
   * established pattern in this file, see transcriptsRef/queueRef/statusRef).
   * The 'earlier' handler needs the cursor a page was requested with, to
   * charge that page's byte cost against a jump in progress.
   */
  const earlierCursorRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    earlierCursorRef.current = earlierCursor;
  }, [earlierCursor]);

  /** Feeds one event to the status line's machine. */
  const applyStatusLineEvent = useCallback((event: StatusLineEvent) => {
    setStatusLine((previous) => statusLineReduce(previous, event));
  }, []);

  /** Records the session facts the status line reacts to: its turn and its tasks. */
  const noteSessionForStatusLine = useCallback(
    (next: Session) => {
      applyStatusLineEvent({ type: 'status', status: next.status, now: Date.now() });
      applyStatusLineEvent({ type: 'tasks', tasks: next.tasks });
    },
    [applyStatusLineEvent],
  );

  /**
   * Runs one queue reduction and performs the send it releases, if any. The
   * reduction is returned so a caller can tell which message went out — the
   * failed-send path needs to know whether the message the host refused was
   * the one still owed to the composer.
   */
  const applyQueueEvent = useCallback((event: QueueEvent): QueueResult => {
    const result = queueReduce(queueRef.current, event);
    queueRef.current = result.state;
    setQueue(result.state);
    const released = result.send;
    if (released !== undefined) {
      // A turn with no attachments sends exactly the message it always did:
      // the field is left off rather than sent empty.
      const wire = wireAttachments(released.attachments);
      const message: ViewMessage = (event.type === 'interruptAndSend' || event.type === 'interruptAndSendNext')
        ? wire.length > 0
          ? { type: 'interruptAndSend', text: released.text, attachments: wire, clientMessageId: released.clientMessageId }
          : { type: 'interruptAndSend', text: released.text, clientMessageId: released.clientMessageId }
        : wire.length > 0
          ? { type: 'send', text: released.text, attachments: wire, clientMessageId: released.clientMessageId }
          : { type: 'send', text: released.text, clientMessageId: released.clientMessageId };
      vscodeApi().postMessage(message);
      latencyTracer.current.mark(released.clientMessageId, 'W1', Date.now());
    }
    return result;
  }, []);

  /**
   * Records W0 (and Wq when the message was queued rather than sent) for the
   * message a submit produced. A queued submit appends to the end of the queue.
   */
  const markSubmitted = useCallback((result: QueueResult, submittedAt: number) => {
    const tracer = latencyTracer.current;
    if (!tracer.isEnabled()) return;
    const queued = result.state.items[result.state.items.length - 1];
    const target = result.send ?? queued;
    if (target === undefined) return;
    tracer.mark(target.clientMessageId, 'W0', submittedAt);
    if (result.send === undefined) tracer.mark(target.clientMessageId, 'Wq', submittedAt);
  }, []);

  /** After each commit, reports W3 for echoed rows at the next animation frame. */
  useEffect(() => {
    if (awaitingPaint.current.length === 0) return;
    const ids = awaitingPaint.current;
    awaitingPaint.current = [];
    requestAnimationFrame(() => {
      const at = Date.now();
      for (const id of ids) {
        const payload = latencyTracer.current.noteRendered(id, at);
        if (payload !== undefined) {
          vscodeApi().postMessage({ type: 'latencyTrace', ...payload, marks: payload.marks as Record<string, number> });
        }
      }
    });
  }, [items]);

  /** Applies one change to the attachment list, keeping the mirror current. */
  const updateAttachments = useCallback(
    (change: (prev: PendingAttachment[]) => PendingAttachment[]) => {
      const next = change(attachmentsRef.current);
      attachmentsRef.current = next;
      setAttachments(next);
    },
    [],
  );

  /**
   * Pulls a queued message back into the composer, and takes it out of the
   * queue.
   *
   * The item comes from the row the user just clicked, rendered from
   * `queue.items` a moment before — the "queued, not yet released" set.
   * Nothing here can turn into a duplicate of an already-sent message: a
   * message stops being reachable from this list the instant it releases
   * (MessageQueue's `sending` guard hides Edit on that row, and it does so
   * by unmounting the button — a click that lost the race has nothing left
   * to land on). `remove` is still asked for the same id defensively, in
   * case that ever changes; it does nothing unless the id is still queued.
   *
   * A draft already sitting in the composer is not the click's business to
   * discard: this hands it back to `swapDraft` and, if it was non-empty,
   * re-queues it behind whatever is already waiting, rather than losing it.
   */
  const editQueuedMessage = useCallback(
    (item: QueuedMessage) => {
      const displacedAttachments = attachmentsRef.current;
      const displacedText = composerRef.current?.swapDraft(item.text) ?? '';
      applyQueueEvent({ type: 'remove', id: item.id });
      updateAttachments(() => item.attachments);
      setSentTokens(undefined);
      if (displacedText.trim().length > 0 || displacedAttachments.length > 0) {
        applyQueueEvent({
          type: 'submit',
          text: displacedText,
          status: statusRef.current,
          attachments: displacedAttachments,
        });
      }
    },
    [applyQueueEvent, updateAttachments],
  );

  /**
   * Adds one attachment, unless the turn has no room for it.
   *
   * The per-turn count and byte limits are the daemon's, checked here so a
   * turn that would be refused after the payloads have crossed two message
   * boundaries is refused while the user is still assembling it. Returns
   * whether the attachment was taken.
   */
  const addAttachment = useCallback(
    (pending: PendingAttachment): boolean => {
      if (session?.provider === 'codex' && !['image', 'imageUrl'].includes(pending.attachment.kind)) {
        setError('Codex supports image attachments only; PDF and text-file attachments are unavailable.');
        return false;
      }
      const refusal = turnCapacityRefusal(attachmentsRef.current, pending);
      if (refusal !== undefined) {
        setError(refusal);
        return false;
      }
      updateAttachments((prev) => [...prev, pending]);
      setSentTokens(undefined);
      return true;
    },
    [updateAttachments, session?.provider],
  );

  /** Mints the next attachment id. */
  const mintAttachmentId = useCallback((): string => {
    const id = `a${nextAttachmentId.current}`;
    nextAttachmentId.current += 1;
    return id;
  }, []);

  /**
   * Records the real pixel dimensions of an attachment once the browser has
   * decoded it. The chip is already on screen by then; this is what turns its
   * estimate from a floor into a figure with a basis. A removed or already
   * sent attachment is simply not there to update.
   *
   * Dimensions past what the API accepts take the chip away again, since the
   * turn carrying it would be refused. Nothing else can catch this: the size
   * is only known once the decode lands, which is after the chip appears.
   */
  const measureAttachment = useCallback(
    (id: string, size: ImageDimensions) => {
      if (isOversizeImage(size.width, size.height)) {
        const dropped = attachmentsRef.current.find((a) => a.id === id);
        if (dropped === undefined) return;
        updateAttachments((prev) => prev.filter((a) => a.id !== id));
        setError(oversizeImageMessage(dropped.label, size.width, size.height));
        return;
      }
      updateAttachments((prev) =>
        prev.map((a) => (a.id === id ? { ...a, width: size.width, height: size.height } : a)),
      );
    },
    [updateAttachments],
  );

  /**
   * Turns picked or pasted files into attachments, one at a time so a file
   * that cannot be read says so without taking the rest of the batch with it.
   */
  const attachFiles = useCallback(
    async (files: File[], source: AttachmentSource): Promise<void> => {
      for (const file of files) {
        const result = await attachmentFromFile(file, mintAttachmentId(), source);
        if (!result.ok) {
          setError(result.message);
          continue;
        }
        if (!addAttachment(result.pending)) continue;
        const preview = result.pending.previewUrl;
        if (preview !== undefined) {
          const id = result.pending.id;
          void probeImageDimensions(preview).then((size) => {
            if (size !== undefined) measureAttachment(id, size);
          });
        }
      }
    },
    [addAttachment, measureAttachment, mintAttachmentId],
  );

  /** Records a session status and lets the queue react to the transition. */
  const noteStatus = useCallback(
    (next: Session['status']) => {
      const previous = statusRef.current;
      statusRef.current = next;
      if (previous !== next) applyQueueEvent({ type: 'status', previous, next });
    },
    [applyQueueEvent],
  );

  /**
   * Adopts a status without telling the queue a transition happened. A snapshot
   * restates the session — the extension re-posts one for every subscriber
   * after a daemon reconnect — and a restatement that happens to read 'idle'
   * after a 'running' one is not a turn that yielded. Feeding it to the queue
   * would release a message the user never asked to send, into a session the
   * send path would silently resume.
   */
  const resetStatus = useCallback((next: Session['status']) => {
    statusRef.current = next;
  }, []);

  useEffect(() => {
    const dispose = onHostMessage((message) => {
      switch (message.type) {
        case 'workProjectionSnapshot':
          workProjection.current.replace(message);
          redrawWorkProjection((version) => version + 1);
          break;
        case 'workProjectionEvent':
          workProjection.current.apply(message.event);
          redrawWorkProjection((version) => version + 1);
          break;
        case 'workProjectionDisconnected':
          workProjection.current.disconnect();
          redrawWorkProjection((version) => version + 1);
          break;
        case 'workProjectionSequenceGap':
          workProjection.current.sequenceGap();
          redrawWorkProjection((version) => version + 1);
          break;
        case 'jobOutput':
          setJobOutput((previous) => ({ ...previous, [message.jobId]: { chunks: message.chunks, truncated: message.truncated, hasMore: message.hasMore, end: message.end } }));
          break;
        case 'jobOutputError':
          setJobOutput((previous) => ({ ...previous, [message.jobId]: { ...(previous[message.jobId] ?? { chunks: [], truncated: false, hasMore: false, end: '' }), error: message.message } }));
          break;
        case 'backgroundWorkActionResult':
          setBackgroundActionResults((previous) => ({ ...previous, [message.key]: `${message.requestId}\u0000${message.message ?? ''}` }));
          break;
        case 'snapshot':
          if (sessionIdRef.current !== message.session.sessionId) {
            sessionIdRef.current = message.session.sessionId;
            pendingPermissionModeRef.current = undefined;
            const mode = message.session.permissionMode ?? 'default';
            confirmedPermissionModeRef.current = mode;
            setPermissionMode(mode);
            // Model catalogs are session-scoped. Do not let a prior panel's
            // catalog masquerade as choices for this cold session while its
            // host fetch is in flight.
            setModels([]);
            setShortlistEntry(undefined);
            setProfiles(undefined);
            setCurrentProfileId(null);
            setSettings(undefined);
            setSettingsError(undefined);
          } else if (message.session.permissionMode !== undefined) {
            confirmedPermissionModeRef.current = message.session.permissionMode;
            if (
              pendingPermissionModeRef.current === undefined ||
              pendingPermissionModeRef.current === message.session.permissionMode
            ) {
              pendingPermissionModeRef.current = undefined;
              setPermissionMode(message.session.permissionMode);
            }
          }
          setSession(message.session);
          resetStatus(message.session.status);
          noteSessionForStatusLine(message.session);
          // The daemon's subscribe reply carries its authoritative pending set;
          // replacing rather than appending means a permission.resolved
          // notification missed while disconnected cannot leave a stale card,
          // and a session that is idle/done at subscribe time starts with no
          // cards regardless of what an earlier panel instance held. A status
          // of 'error' does not clear: the daemon's list is trusted.
          if (message.pendingPermissions !== undefined) {
            setPermissions(message.pendingPermissions);
          } else if (
            isPermissionTerminalStatus(message.session.status) ||
            message.session.status === 'error'
          ) {
            // Older daemon without pendingPermissions: it cannot say whether
            // a runner survived an error, so keep the old defensive clear.
            setPermissions([]);
          }
          // else: leave existing permissions unchanged for a live session
          // and an older daemon
          setItems(message.items);
          // A fresh window has no pages above it yet.
          setPageSeams(new Set());
          setEarlierCursor(message.earlier?.cursor);
          setLoadingEarlier(false);
          setError(undefined);
          // A fresh snapshot is a different window than whatever a jump in
          // flight was chasing through the old one.
          setJumpTarget(undefined);
          break;
        case 'earlier': {
          // The user is reading history at the top; growth must not re-pin.
          stickToBottom.current = false;
          if (message.items.length > 0) {
            // Anchor the viewport before the prepend so the content in view
            // stays put; the layout effect below applies the height delta.
            const el = scrollRef.current;
            if (el !== null) {
              prependAnchor.current = { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop };
            }
            const earlierItems = message.items;
            setItems((prev) => {
              const seam = prev[0]?.id;
              if (seam !== undefined) {
                setPageSeams((seams) =>
                  seams.has(seam) ? seams : new Set([...seams, seam]),
                );
              }
              return [...earlierItems, ...prev];
            });
            setPrependCount((n) => n + 1);
          } else {
            // An empty page (extension error/retry path) prepends nothing; a
            // leftover anchor would skew the next real prepend's scroll fix-up.
            prependAnchor.current = undefined;
          }
          // Charge this page's byte cost against a jump in progress, if any —
          // the effect below re-checks after the state settles and decides
          // whether to page again or give up. earlierCursorRef holds the
          // cursor this very page was requested with (see its own comment).
          setJumpTarget((prev) =>
            prev === undefined
              ? prev
              : {
                  ...prev,
                  bytesSpent:
                    prev.bytesSpent +
                    pageBytesSpent(earlierCursorRef.current ?? '0', message.earlier?.cursor),
                },
          );
          setEarlierCursor(message.earlier?.cursor);
          setLoadingEarlier(false);
          break;
        }
        case 'jumpTo':
          if (message.uuid !== '') setJumpTarget({ uuid: message.uuid, bytesSpent: 0 });
          break;
        case 'traceConfig':
          latencyTracer.current.setEnabled(message.latencyTrace);
          break;
        case 'append':
          if (message.item.kind === 'user') {
            const traced = latencyTracer.current.noteUserAppend(message.item.id, Date.now());
            if (traced !== undefined) awaitingPaint.current.push(traced);
          }
          setItems((prev) => [...prev, message.item]);
          applyStatusLineEvent({ type: 'append', item: message.item });
          // An assistant item landing on disk supersedes the live stream view.
          if (message.item.kind === 'assistant-text' || message.item.kind === 'thinking') {
            setLive(undefined);
          }
          break;
        case 'replace':
          setItems((prev) => prev.map((i) => (i.id === message.item.id ? message.item : i)));
          applyStatusLineEvent({ type: 'replace', item: message.item });
          break;
        case 'session':
          if (sessionIdRef.current !== message.session.sessionId) {
            sessionIdRef.current = message.session.sessionId;
            pendingPermissionModeRef.current = undefined;
            const mode = message.session.permissionMode ?? 'default';
            confirmedPermissionModeRef.current = mode;
            setPermissionMode(mode);
            setModels([]);
            setShortlistEntry(undefined);
            setProfiles(undefined);
            setCurrentProfileId(null);
            setSettings(undefined);
            setSettingsError(undefined);
          } else if (message.session.permissionMode !== undefined) {
            confirmedPermissionModeRef.current = message.session.permissionMode;
            if (
              pendingPermissionModeRef.current === undefined ||
              pendingPermissionModeRef.current === message.session.permissionMode
            ) {
              pendingPermissionModeRef.current = undefined;
              setPermissionMode(message.session.permissionMode);
            }
          }
          setSession(message.session);
          noteStatus(message.session.status);
          noteSessionForStatusLine(message.session);
          if (message.session.status !== 'running') setLive(undefined);
          // A card left over from a missed permission.resolved broadcast (the
          // process that owned it exited or errored mid-flight, or the panel
          // was briefly disconnected) is worse than no card: it blocks the
          // composer on a question nobody can still answer. Once the session
          // itself reports idle/done, no answer is coming and any card still
          // shown is stale. An 'error' status keeps cards: the runner may
          // still be attached, and a dead runner's cards are dropped by the
          // daemon's permission.resolved broadcasts.
          if (isPermissionTerminalStatus(message.session.status)) setPermissions([]);
          break;
        case 'subagentTranscript':
          setTranscripts((prev) =>
            storeTranscript(prev, [message.agentId, message.toolUseId], {
              status: 'ready',
              items: message.items,
              summary: message.summary,
            }),
          );
          break;
        case 'subagentTranscriptError':
          setTranscripts((prev) =>
            // A refused re-read is not a reason to throw away the transcript
            // already on screen. The reader asks again every few seconds
            // while a run is going, and one failed ask would otherwise
            // replace the whole conversation with an error line.
            readTranscript(prev, message)?.status === 'ready'
              ? prev
              : storeTranscript(prev, [message.agentId, message.toolUseId], {
                  status: 'error',
                  message: message.message,
                }),
          );
          break;
        case 'showSubagent': {
          const ref: SubagentViewRequest = { label: message.label };
          if (message.agentId !== undefined) ref.agentId = message.agentId;
          if (message.toolUseId !== undefined) ref.toolUseId = message.toolUseId;
          setSubagentView(ref);
          // The fetch is addressed by the identifiers alone: the label is the
          // reader's own, and the host has no use for it.
          const fetchRef: TranscriptRef = {};
          if (ref.agentId !== undefined) fetchRef.agentId = ref.agentId;
          if (ref.toolUseId !== undefined) fetchRef.toolUseId = ref.toolUseId;
          // A transcript already read for an inline panel is the same fetch,
          // so the reader shows it rather than asking for it again.
          if (readTranscript(transcriptsRef.current, fetchRef)?.status !== 'ready') {
            requestTranscript(fetchRef);
          }
          break;
        }
        case 'taskStopFailed':
          setTaskErrors((prev) => ({ ...prev, [message.taskId]: message.message }));
          break;
        case 'delta':
          applyStatusLineEvent({ type: 'delta', channel: message.channel });
          setLive((prev) => {
            const base = prev ?? { text: '', thinking: '' };
            return message.channel === 'text'
              ? { ...base, text: base.text + message.textDelta }
              : { ...base, thinking: base.thinking + message.textDelta };
          });
          break;
        case 'permission':
          setPermissions((prev) => {
            const incoming: PermissionRequestState = {
              requestId: message.requestId,
              toolName: message.toolName,
              input: message.input,
            };
            // A re-delivered request keeps its place in the queue. Moving it to
            // the end would change which card the blocking bar expands, and a
            // card can swap under a cursor already travelling towards Allow.
            const at = prev.findIndex((p) => p.requestId === message.requestId);
            if (at < 0) return [...prev, incoming];
            const next = [...prev];
            next[at] = incoming;
            return next;
          });
          break;
        case 'permissionResolved':
          setPermissions((prev) => prev.filter((p) => p.requestId !== message.requestId));
          break;
        case 'commands':
          setCommands(message.commands);
          break;
        case 'modelShortlist':
          setShortlistEntry({ key: message.key, shortlist: message.shortlist });
          break;
        case 'models':
          setModels(message.models);
          break;
        case 'profiles':
          setProfiles(message.profiles);
          setCurrentProfileId(message.currentProfileId);
          break;
        case 'fileSuggestions':
          setSuggestions({
            query: message.query,
            files: message.files,
            truncated: message.truncated,
            limit: message.limit,
            notice: message.notice,
          });
          break;
        case 'selectionAttachment':
          // Also arrives unprompted, from the attach-selection command and the
          // editor context menu, so it is adopted wherever it lands rather
          // than only as the answer to a captureSelection this composer sent.
          addAttachment({
            id: mintAttachmentId(),
            source: 'selection',
            attachment: message.attachment,
            label: message.attachment.name ?? 'editor selection',
            wholeFile: message.wholeFile,
          });
          break;
        case 'selectionAttachmentError':
          setError(message.message);
          break;
        case 'editorState':
          setHasEditor(message.hasEditor);
          break;
        case 'attachedTokens':
          setSentTokens({ tokens: message.tokens, partial: message.partial });
          break;
        case 'permissionMode':
          confirmedPermissionModeRef.current = message.mode;
          if (
            pendingPermissionModeRef.current === undefined ||
            pendingPermissionModeRef.current === message.mode
          ) {
            pendingPermissionModeRef.current = undefined;
            setPermissionMode(message.mode);
          }
          break;
        case 'permissionModeFailed':
          // A late refusal of Auto must not overwrite a newer selection.
          if (pendingPermissionModeRef.current === message.mode) {
            pendingPermissionModeRef.current = undefined;
            setPermissionMode(confirmedPermissionModeRef.current);
          }
          setError(message.message);
          break;
        case 'settings':
          setSettings({
            cwd: message.cwd,
            ...(message.applicable === undefined ? {} : { applicable: message.applicable }),
            ...(message.reason === undefined ? {} : { reason: message.reason }),
            entries: message.entries,
            overrides: message.overrides,
          });
          setSettingsError(undefined);
          break;
        case 'settingsError':
          setSettingsError(message.message);
          break;
        case 'sendFailed': {
          // The message the host refused, before the reduction takes it out of
          // the in-flight slot. Only a message the composer itself dispatched
          // is owed back to the composer; one the queue released belongs to
          // the queue, and goes back at its head.
          const refused = queueRef.current.inFlight;
          if (refused !== undefined) latencyTracer.current.discard(refused.clientMessageId);
          const owedToComposer =
            refused !== undefined && refused.id === composerSendRef.current;
          // The claim is spent either way. Left standing after a restore this
          // refuses, it would still match when the queue releases the same
          // message later and pull a queued message into the composer.
          composerSendRef.current = undefined;
          // The rest of the queue would fire into the same broken session;
          // hold it so the user decides.
          applyQueueEvent({ type: 'sendFailed' });
          if (
            owedToComposer &&
            refused !== undefined &&
            attachmentsRef.current.length === 0 &&
            composerRef.current?.restoreDraft(refused.text) === true
          ) {
            // The composer has the text again, so the queue row for it would
            // be a second copy of the same message.
            applyQueueEvent({ type: 'remove', id: refused.id });
            updateAttachments(() => refused.attachments);
          }
          // The readout under the composer belongs to a turn that landed. Left
          // standing under a failure banner it reads as the cost of the turn
          // that just failed, which attached nothing at all.
          setSentTokens(undefined);
          setError(message.message);
          break;
        }
        case 'commandFailed':
          // Commands never enter the ordinary-turn queue. The host echoes the
          // original draft because command recognition trims only to classify;
          // the user's whitespace still belongs to their draft on refusal.
          composerRef.current?.restoreDraft(message.text);
          setError(message.message);
          break;
        case 'commandAccepted':
          composerRef.current?.commandFinished();
          break;
        case 'interruptAndSendAccepted':
          composerSendRef.current = undefined;
          applyQueueEvent({ type: 'interruptAndSendAccepted' });
          break;
        case 'error':
          setError(message.message);
          break;
      }
    });
    vscodeApi().postMessage({ type: 'ready' });
    return dispose;
  }, [
    addAttachment,
    applyQueueEvent,
    applyStatusLineEvent,
    mintAttachmentId,
    noteSessionForStatusLine,
    noteStatus,
    resetStatus,
  ]);

  // Runs of tool calls are one row rather than one row per call (D7), so the
  // list is virtualized over folded rows and not over raw items.
  const rows = useMemo(() => groupRows(items, pageSeams), [items, pageSeams]);
  // Which checklist card is the current one moves as the turn writes new ones
  // and as backward pages arrive, so it is recomputed from the loaded items
  // rather than carried on them.
  const openTodos = useMemo(() => openTodoIds(items), [items]);
  const rowCount = rows.length + (live !== undefined ? 1 : 0);
  // Offset of the virtualized list within the scroller's content: the
  // load-earlier row above it shifts the list origin, and without a matching
  // scrollMargin every row-range computation would be off by its height.
  const virtualSpaceRef = useRef<HTMLDivElement>(null);
  const [listScrollMargin, setListScrollMargin] = useState(0);
  useLayoutEffect(() => {
    const list = virtualSpaceRef.current;
    const scroller = scrollRef.current;
    if (list === null || scroller === null) return;
    setListScrollMargin(list.offsetTop - scroller.offsetTop);
  }, [earlierCursor, loadingEarlier]);
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 80,
    overscan: 12,
    scrollMargin: listScrollMargin,
    getItemKey: (index) => (index < rows.length ? rows[index]?.id ?? index : 'live'),
  });

  // The newest loaded edit, which the header's "Changes N" jumps to. Edits
  // hidden in unloaded earlier pages are not reachable, so a session whose
  // loaded window holds none leaves the count as a plain readout.
  const lastChangeIndex = useMemo(() => {
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const row = rows[i];
      if (row === undefined) continue;
      // A subagent row is the jump target for edits made under it: its own
      // items are not rows of this list, so the row that delegated the work is
      // the nearest thing the transcript can scroll to. A folded run of tool
      // calls is the same case: the fold is the row, the calls inside are not.
      const rowItems = row.kind === 'item' ? [row.item] : row.items;
      if (editedPaths(rowItems).size > 0) return i;
    }
    return -1;
  }, [rows]);
  const showLastChange = useCallback(() => {
    if (lastChangeIndex < 0) return;
    // Jumping into history is a deliberate move away from the tail; letting
    // the next appended item re-pin would undo it under the reader.
    stickToBottom.current = false;
    virtualizer.scrollToIndex(lastChangeIndex, { align: 'start' });
  }, [lastChangeIndex, virtualizer]);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (el === null) return;
    stickToBottom.current =
      el.scrollHeight - el.scrollTop - el.clientHeight < STICK_TO_BOTTOM_THRESHOLD_PX;
  }, []);

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (el !== null) el.scrollTop = el.scrollHeight;
  }, []);

  // While pinned, follow content growth: new rows, streaming deltas, and rows
  // that grow after render (an expanded tool fold or diff re-measures and
  // changes totalSize). scrollTop = scrollHeight is exact, unlike
  // scrollToIndex, which relies on cached row measurements.
  const totalSize = virtualizer.getTotalSize();
  useEffect(() => {
    if (stickToBottom.current && rowCount > 0) scrollToBottom();
    // The status line sits below the virtualized rows, so its arrival and its
    // changing text grow the scroller without changing the list's total size.
  }, [
    rowCount,
    live?.text.length,
    live?.thinking.length,
    totalSize,
    statusLine.running,
    scrollToBottom,
  ]);

  // After a prepend, shift scrollTop by the height the new rows added so the
  // previously visible content does not jump.
  useLayoutEffect(() => {
    const anchor = prependAnchor.current;
    const el = scrollRef.current;
    if (anchor === undefined || el === null) return;
    prependAnchor.current = undefined;
    el.scrollTop = anchor.scrollTop + (el.scrollHeight - anchor.scrollHeight);
  }, [prependCount]);

  const onLoadEarlier = useCallback(() => {
    if (earlierCursor === undefined) return;
    setLoadingEarlier(true);
    vscodeApi().postMessage({ type: 'loadEarlier', cursor: earlierCursor });
  }, [earlierCursor]);

  // Drives a jump in progress (B43 increment 4): once `rows` is up to date —
  // on the jump's own arrival and after every backward page that follows —
  // look for the record among what is loaded. Found: scroll to it and mark
  // it, the "Changes N" jump above is the precedent for scrollToIndex. Not
  // found: fire the same backward page the "Load earlier messages" button
  // does, automated, as long as there is a cursor left to page to and the
  // hunt has not spent its byte budget.
  //
  // Giving up splits two ways. Running out of cursor means the loaded window
  // now reaches the start of the transcript with no match — the hit was
  // simply wrong about this session, which is not something a banner can
  // usefully explain. Running out of budget with a cursor still left is
  // different: there is more history the jump did not get to look at, and
  // the design doc requires that to be said out loud rather than quietly
  // narrowing the search to "the most recent 16 MB".
  useEffect(() => {
    if (jumpTarget === undefined) return;
    const index = findJumpRowIndex(rows, jumpTarget.uuid);
    if (index >= 0) {
      const rowId = rows[index]?.id;
      stickToBottom.current = false;
      virtualizer.scrollToIndex(index, { align: 'center' });
      setJumpTarget(undefined);
      if (rowId !== undefined) setJumpHighlightRowId(rowId);
      return;
    }
    if (loadingEarlier) return;
    if (!shouldKeepPaging(earlierCursor, jumpTarget.bytesSpent)) {
      if (earlierCursor !== undefined) setError(JUMP_BUDGET_EXCEEDED_MESSAGE);
      setJumpTarget(undefined);
      return;
    }
    onLoadEarlier();
  }, [rows, jumpTarget, earlierCursor, loadingEarlier, onLoadEarlier, virtualizer]);

  // The highlight a jump leaves on the row it landed on is transient — see
  // JUMP_HIGHLIGHT_MS.
  useEffect(() => {
    if (jumpHighlightRowId === undefined) return undefined;
    const timer = setTimeout(() => setJumpHighlightRowId(undefined), JUMP_HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [jumpHighlightRowId]);

  // The dock below the list (permission cards, toolbar, composer) grows and
  // shrinks; when it grows the scroll viewport shrinks and would push the last
  // lines out of view, so re-pin whenever its size changes.
  useEffect(() => {
    const dock = dockRef.current;
    if (dock === null || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      if (stickToBottom.current) scrollToBottom();
    });
    observer.observe(dock);
    return () => observer.disconnect();
  }, [scrollToBottom]);

  const running = session?.status === 'running';

  return (
    <SessionProvider value={session?.provider}>
    <SessionRoot value={session?.project.rootPath}>
    <div className="app">
      <header className="header">
        {session?.status === 'running' ? (
          <span className="status-spinner-slot" title={session.statusDetail}>
            <RunningGlyph className="status-spinner" />
          </span>
        ) : (
          <span
            className={`status-dot status-${session?.status ?? 'unknown'}`}
            title={session?.statusDetail}
          />
        )}
        <span className="title">{session?.title ?? 'Loading…'}</span>
        <SessionHeader
          session={session}
          items={items}
          hasEarlier={earlierCursor !== undefined}
          onShowChanges={lastChangeIndex >= 0 ? showLastChange : undefined}
        />
      </header>
      {/* Why the session's dot went red. The daemon sets statusDetail only for
          a failed run, so its presence is the whole condition; it has no
          dismiss button because nothing the user does in here fixes a dead
          runner — driving the session again is what clears it. */}
      {session?.statusDetail !== undefined && (
        <div className="error-banner session-error">
          <span className="session-error-label">Session error:</span> {session.statusDetail}
        </div>
      )}
      {error !== undefined && (
        <div className="error-banner">
          {error}
          <button className="dismiss" onClick={() => setError(undefined)}>
            ✕
          </button>
        </div>
      )}
      {subagentView !== undefined && (
        <SubagentReader
          view={subagentView}
          transcript={readTranscript(transcripts, subagentView)}
          following={readerFollowing}
          onClose={() => setSubagentView(undefined)}
        />
      )}
      <div
        className="scroll"
        ref={scrollRef}
        // Programmatically focusable (not a tab stop) so a click inside the
        // transcript gives the webview document focus; without it VS Code's
        // copy command refocuses the composer and the text selection clears
        // before anything is copied.
        tabIndex={-1}
        onScroll={onScroll}
        // The reader takes the transcript's place rather than floating over
        // it: hidden, not unmounted, so scroll position and virtualization
        // state survive the round trip back when the reader closes.
        style={subagentView !== undefined ? { display: 'none' } : undefined}
        aria-hidden={subagentView !== undefined || undefined}
      >
        {earlierCursor !== undefined && (
          <div className="load-earlier-row">
            <button className="load-earlier" disabled={loadingEarlier} onClick={onLoadEarlier}>
              {loadingEarlier ? 'Loading earlier messages…' : 'Load earlier messages'}
            </button>
          </div>
        )}
        <DelegationProvider
          value={{
            tasks: session?.tasks,
            transcripts,
            taskErrors,
            requestTranscript,
            stopTask: (taskId) => {
              // A retry starts from a clean slate: the previous refusal is no
              // longer what happened to this request.
              setTaskErrors((prev) => {
                if (prev[taskId] === undefined) return prev;
                const next = { ...prev };
                delete next[taskId];
                return next;
              });
              vscodeApi().postMessage({ type: 'stopTask', taskId });
            },
          }}
        >
          <OpenTodosProvider value={openTodos}>
            <div
              className="virtual-space"
              ref={virtualSpaceRef}
              style={{ height: totalSize + LIST_BOTTOM_GAP_PX }}
            >
              {virtualizer.getVirtualItems().map((virtualRow) => {
                const isLive = virtualRow.index >= rows.length;
                const row = isLive ? undefined : rows[virtualRow.index];
                return (
                  <div
                    key={virtualRow.key}
                    data-index={virtualRow.index}
                    ref={virtualizer.measureElement}
                    className={
                      row !== undefined && row.id === jumpHighlightRowId
                        ? 'virtual-row jump-highlight'
                        : 'virtual-row'
                    }
                    style={{ transform: `translateY(${virtualRow.start - listScrollMargin}px)` }}
                  >
                    {isLive ? (
                      <LiveItem live={live} />
                    ) : row === undefined ? null : row.kind === 'item' ? (
                      <ChatItemView item={row.item} />
                    ) : (
                      <ToolChainView items={row.items} />
                    )}
                  </div>
                );
              })}
            </div>
          </OpenTodosProvider>
          <StatusLine state={statusLine} />
        </DelegationProvider>
      </div>
      <div className="dock" ref={dockRef}>
        <BlockingBar requests={permissions} />
        <BackgroundWorkDock
          ref={backgroundWorkDockRef}
          state={workProjection.current.state()}
          output={jobOutput}
          actionResults={backgroundActionResults}
          onReadOutput={(jobId) => vscodeApi().postMessage({ type: 'readJobOutput', jobId })}
          onOpenTranscript={(ref) => vscodeApi().postMessage({ type: 'openTaskTranscript', ref })}
          onFeedJob={(job, requestId) => vscodeApi().postMessage({ type: 'feedJobOutput', jobId: job.jobId, targetSessionId: session?.sessionId ?? '', ...(job.process?.procStart === undefined ? {} : { expectedProcStart: job.process.procStart }), requestId })}
          onSampleJob={(job, requestId) => vscodeApi().postMessage({ type: 'sampleJobOutput', jobId: job.jobId, targetSessionId: session?.sessionId ?? '', ...(job.process?.procStart === undefined ? {} : { expectedProcStart: job.process.procStart }), requestId })}
          onSetSampling={(job, mode, requestId) => vscodeApi().postMessage({ type: 'setJobSampling', jobId: job.jobId, mode, targetSessionId: session?.sessionId ?? '', ...(job.process?.procStart === undefined ? {} : { expectedProcStart: job.process.procStart }), requestId })}
          onStopJob={(job, requestId) => vscodeApi().postMessage({ type: 'stopJob', jobId: job.jobId, expectedProcStart: job.process!.procStart, requestId })}
          onStopTask={(node, requestId) => vscodeApi().postMessage({ type: 'stopTaskExact', ref: node.ref, expectedExecutionId: node.executionId!, requestId })}
        />
        {settingsOpen && (
          <SettingsPanel
            applicable={settings?.applicable ?? (session?.provider !== 'codex')}
            reason={settings?.reason}
            cwd={settings?.cwd}
            entries={settings?.entries ?? []}
            overrides={settings?.overrides ?? {}}
            loading={settings === undefined && settingsError === undefined}
            error={settingsError}
          />
        )}
        <MessageQueue
          items={queue.items}
          inFlight={queue.inFlight}
          held={queue.held}
          heldReason={queue.heldReason}
          // Rendering reads render state; the handlers below read statusRef.
          // The two are written from the same host message before React
          // re-renders, so they agree — the ref exists for the message
          // listener, whose closure is registered once and would go stale.
          canSend={canRelease(queue, session?.status)}
          canInterruptAndSend={running === true && !queue.interrupting && queue.inFlight === undefined}
          onRemove={(id) => applyQueueEvent({ type: 'remove', id })}
          onEdit={editQueuedMessage}
          onClear={() => applyQueueEvent({ type: 'clear' })}
          // Status comes from the ref, the same value the host-message handler
          // reduces against; the render closure's copy can be a beat behind.
          onResume={() => applyQueueEvent({ type: 'resume', status: statusRef.current })}
          onInterruptAndSend={() => {
            applyQueueEvent({ type: 'interruptAndSendNext' });
          }}
        />
        <ComposerWorkSummary
          key={session?.sessionId ?? 'no-session'}
          permissionCount={permissions.length}
          state={workProjection.current.state()}
          {...(session?.tasks === undefined ? {} : { sessionTasks: session.tasks })}
          sessionKey={session?.sessionId}
          onInspectSessionTask={inspectSessionTask}
          onOpenBackgroundWork={() => backgroundWorkDockRef.current?.expandAndFocus()}
        />
        <Composer
          onFirstEdit={() => vscodeApi().postMessage({ type: 'keepOpen' })}
          codex={session?.provider === 'codex'}
          ref={composerRef}
          pickers={
            <ComposerPickers
              key={session?.sessionId ?? 'no-session'}
              session={session}
              permissionMode={permissionMode}
              models={models}
              shortlist={shortlist}
              onToggleStar={(modelId, starred) => {
                setShortlistEntry((prev) => prev === undefined ? prev : { ...prev, shortlist: applyStar(prev.shortlist, modelId, starred) });
                vscodeApi().postMessage({ type: 'toggleModelStar', modelId, starred });
              }}
              profiles={profiles}
              currentProfileId={currentProfileId}
              onSetPermissionMode={(mode) => {
                setPermissionMode(mode);
                pendingPermissionModeRef.current = mode;
                vscodeApi().postMessage({ type: 'setPermissionMode', mode });
              }}
              onSetModel={(model) => vscodeApi().postMessage({ type: 'setModel', model })}
              onSetProfile={(profileId) => vscodeApi().postMessage({ type: 'setProfile', profileId })}
            />
          }
          readouts={
            <ComposerReadouts
              session={session}
              settingsOpen={settingsOpen}
              onToggleSettings={() => {
                // Fetch-on-open: the panel shows a snapshot, it does not watch.
                const opening = !settingsOpen;
                setSettingsOpen(opening);
                if (opening) {
                  // Reopening with a stale snapshot would show old values as if
                  // they were current; clear it so the panel shows loading (or
                  // the error) until the fresh reply lands.
                  setSettings(undefined);
                  setSettingsError(undefined);
                  vscodeApi().postMessage({ type: 'getSettings' });
                }
              }}
            />
          }
          running={running === true}
          interruptAndSendPending={queue.interrupting}
          busy={!canRelease(queue, session?.status)}
          disabled={session === undefined}
          placeholder={
            session?.provider === 'codex'
              ? 'Message Codex — @ for files'
              : session?.liveness === 'attached'
              ? 'Message the agent — / for commands, @ for files'
              : 'Send to resume this session — / for commands, @ for files'
          }
          commands={commands}
          canRunCommands={session?.provider === 'codex' && session.liveness === 'attached' && session.status === 'idle'}
          suggestions={suggestions}
          attachments={attachments}
          sentTokens={sentTokens}
          onQueryFiles={(query) => vscodeApi().postMessage({ type: 'queryFiles', query })}
          onAttachFiles={(files, source) => void attachFiles(files, source)}
          onCaptureSelection={() => vscodeApi().postMessage({ type: 'captureSelection' })}
          canCaptureSelection={hasEditor}
          onRemoveAttachment={(id) =>
            updateAttachments((prev) => prev.filter((a) => a.id !== id))
          }
          onSend={(text) => {
            // The attachments go with this message, queued or sent: the
            // composer is empty afterwards either way, and the queue row is
            // where they live until the message goes out.
            setSentTokens(undefined);
            const submittedAt = Date.now();
            const result = applyQueueEvent({
              type: 'submit',
              text,
              status: statusRef.current,
              attachments,
            });
            markSubmitted(result, submittedAt);
            // Sent rather than queued: until the host acknowledges it, this
            // message exists nowhere the user can see, so a refusal has to
            // put it back in the composer they typed it in. A submission that
            // queued instead leaves this alone — it has a row of its own, and
            // an earlier send may still be out there owed to the composer.
            if (result.send !== undefined) composerSendRef.current = result.send.id;
            updateAttachments(() => []);
          }}
          onCommand={(command, text) => {
            setSentTokens(undefined);
            vscodeApi().postMessage({ type: 'sessionCommand', command, text });
          }}
          onInterrupt={() => {
            // The user stopped the turn on purpose; the queue holds rather than
            // flushing into the session they just interrupted.
            applyQueueEvent({ type: 'interrupted' });
            vscodeApi().postMessage({ type: 'interrupt' });
          }}
          onInterruptAndSend={(text) => {
            setSentTokens(undefined);
            const submittedAt = Date.now();
            const result = applyQueueEvent({ type: 'interruptAndSend', text, attachments });
            markSubmitted(result, submittedAt);
            if (result.send !== undefined) composerSendRef.current = result.send.id;
            // A prior queue release can still be unacknowledged. The reducer
            // kept it and queued this draft, so preserve the ordinary stop
            // action instead of replacing that in-flight message.
            if (result.send === undefined) vscodeApi().postMessage({ type: 'interrupt' });
            updateAttachments(() => []);
          }}
        />
      </div>
    </div>
    </SessionRoot></SessionProvider>
  );
}

/**
 * One subagent the reader is showing: how the sidecar is addressed, plus the
 * name the row that asked gave it, which is all there is to show until the
 * transcript arrives.
 */
export interface SubagentViewRequest extends TranscriptRef {
  label: string;
}

/** What the reader says about the run it is showing. */
const READER_NOTE =
  'Read-only: a finished subagent run, recovered from its transcript on disk.';
/** …and what it says while that run is still going. */
const READER_FOLLOWING_NOTE =
  'Read-only: this subagent is still working. Its transcript refreshes as it goes.';
const READER_CLOSE_LABEL = 'Close subagent';
const READER_LOADING = 'Loading subagent transcript…';

/**
 * The task row for the subagent the reader is showing, under either
 * identifier it was opened with. A row derived from a sidecar names the same
 * agentId a runner's row would, so this finds the run whether the session is
 * one SessionPlane drives or one it only watches.
 */
export function readerTask(
  tasks: TaskSummary[] | undefined,
  view: TranscriptRef,
): TaskSummary | undefined {
  if (tasks === undefined) return undefined;
  return tasks.find(
    (task) =>
      (view.agentId !== undefined && task.taskId === view.agentId) ||
      (view.toolUseId !== undefined && task.toolUseId === view.toolUseId),
  );
}

/** The transcript held for a request, under either identifier it carries. */
function readTranscript(
  transcripts: Record<string, SubagentTranscript>,
  ref: TranscriptRef,
): SubagentTranscript | undefined {
  for (const key of [ref.agentId, ref.toolUseId]) {
    if (key === undefined || key.length === 0) continue;
    const found = transcripts[key];
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * A subagent read on its own, without the Agent call that spawned it. A task
 * row for a run that is over has no item in this transcript to expand — the
 * run may predate the session's loaded window, or belong to a session SessionPlane
 * only observes — so the sidecar is shown here instead.
 *
 * Nothing here drives anything: there is no live handle behind a sidecar, so
 * the view carries no Stop, no Follow, and no composer.
 */
function SubagentReader({
  view,
  transcript,
  following,
  onClose,
}: {
  view: SubagentViewRequest;
  transcript: SubagentTranscript | undefined;
  /** True while the run behind this transcript is still going. */
  following: boolean;
  onClose: () => void;
}): JSX.Element {
  return (
    <section className="subagent-reader" aria-label={view.label}>
      <header className="subagent-reader-head">
        <span className="subagent-badge">SUB</span>
        <span className="subagent-reader-title">{view.label}</span>
        {following && <span className="subagent-dot va-pulse" aria-hidden="true" />}
        <button type="button" className="subagent-reader-close" onClick={onClose}>
          {READER_CLOSE_LABEL}
        </button>
      </header>
      <p className="subagent-reader-note">{following ? READER_FOLLOWING_NOTE : READER_NOTE}</p>
      <div className="subagent-reader-body">
        {transcript === undefined || transcript.status === 'loading' ? (
          <div className="subagent-reader-status">{READER_LOADING}</div>
        ) : transcript.status === 'error' ? (
          <div className="subagent-reader-status error">{transcript.message}</div>
        ) : (
          transcript.items.map((item) => <ChatItemView key={item.id} item={item} />)
        )}
      </div>
    </section>
  );
}

/**
 * File one transcript state under every identifier it answers to. A row that
 * asked by toolUseId and an answer that came back naming an agentId are the
 * same fetch, so both keys point at it and either lookup finds it.
 */
function storeTranscript(
  previous: Record<string, SubagentTranscript>,
  keys: readonly (string | undefined)[],
  value: SubagentTranscript,
): Record<string, SubagentTranscript> {
  const next = { ...previous };
  for (const key of keys) {
    if (key !== undefined && key.length > 0) next[key] = value;
  }
  return next;
}

function LiveItem({ live }: { live: LiveText | undefined }): JSX.Element | null {
  if (live === undefined) return null;
  return (
    <div className={live.text.length > 0 ? 'item assistant live-item' : 'item live-item'}>
      {live.thinking.length > 0 && live.text.length === 0 && (
        <div className="thinking-body live-thinking">{live.thinking}</div>
      )}
      {live.text.length > 0 && <Markdown text={live.text} />}
      <span className="live-cursor">▋</span>
    </div>
  );
}
