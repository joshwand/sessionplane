import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';

import type { ChatItem, Session } from '@vsagent/protocol';

import {
  onHostMessage,
  vscodeApi,
  type CommandInfo,
  type FileSuggestion,
  type ModelChoice,
  type SettingsEntry,
  type SettingsOverrides,
} from './bridge.js';
import { ChatItemView } from './blocks.js';
import { Composer } from './Composer.js';
import { ComposerToolbar } from './ComposerToolbar.js';
import { Markdown } from './markdown.js';
import { SettingsPanel } from './SettingsPanel.js';
import { PermissionCard, type PermissionRequestState } from './permissions.js';

/** Within this distance of the bottom, the view stays pinned as content grows. */
const STICK_TO_BOTTOM_THRESHOLD_PX = 60;
/** Breathing room between the last transcript item and the dock below the list. */
const LIST_BOTTOM_GAP_PX = 8;

interface LiveText {
  text: string;
  thinking: string;
}

export function App(): JSX.Element {
  const [session, setSession] = useState<Session | undefined>();
  const [items, setItems] = useState<ChatItem[]>([]);
  const [live, setLive] = useState<LiveText | undefined>();
  const [permissions, setPermissions] = useState<PermissionRequestState[]>([]);
  const [commands, setCommands] = useState<CommandInfo[]>([]);
  const [models, setModels] = useState<ModelChoice[]>([]);
  const [fileSuggestions, setFileSuggestions] = useState<FileSuggestion[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [permissionMode, setPermissionMode] = useState('default');
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** Settings snapshot from the last getSettings; undefined until one arrives. */
  const [settings, setSettings] = useState<
    { cwd: string; entries: SettingsEntry[]; overrides: SettingsOverrides } | undefined
  >();
  /** Set when the last getSettings failed; cleared by a fresh request or a successful reply. */
  const [settingsError, setSettingsError] = useState<string | undefined>();
  /** Byte-offset cursor for the next backward page; undefined hides the button. */
  const [earlierCursor, setEarlierCursor] = useState<string | undefined>();
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  /** Bumped per prepend; keys the scroll-anchoring layout effect. */
  const [prependCount, setPrependCount] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  /** Scroll metrics captured just before a prepend, consumed by the layout effect. */
  const prependAnchor = useRef<{ scrollHeight: number; scrollTop: number } | undefined>(undefined);

  useEffect(() => {
    const dispose = onHostMessage((message) => {
      switch (message.type) {
        case 'snapshot':
          setSession(message.session);
          setItems(message.items);
          setEarlierCursor(message.earlier?.cursor);
          setLoadingEarlier(false);
          setError(undefined);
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
            setItems((prev) => [...earlierItems, ...prev]);
            setPrependCount((n) => n + 1);
          } else {
            // An empty page (extension error/retry path) prepends nothing; a
            // leftover anchor would skew the next real prepend's scroll fix-up.
            prependAnchor.current = undefined;
          }
          setEarlierCursor(message.earlier?.cursor);
          setLoadingEarlier(false);
          break;
        }
        case 'append':
          setItems((prev) => [...prev, message.item]);
          // An assistant item landing on disk supersedes the live stream view.
          if (message.item.kind === 'assistant-text' || message.item.kind === 'thinking') {
            setLive(undefined);
          }
          break;
        case 'replace':
          setItems((prev) => prev.map((i) => (i.id === message.item.id ? message.item : i)));
          break;
        case 'session':
          setSession(message.session);
          if (message.session.status !== 'running') setLive(undefined);
          break;
        case 'delta':
          setLive((prev) => {
            const base = prev ?? { text: '', thinking: '' };
            return message.channel === 'text'
              ? { ...base, text: base.text + message.textDelta }
              : { ...base, thinking: base.thinking + message.textDelta };
          });
          break;
        case 'permission':
          setPermissions((prev) => [
            ...prev.filter((p) => p.requestId !== message.requestId),
            { requestId: message.requestId, toolName: message.toolName, input: message.input },
          ]);
          break;
        case 'permissionResolved':
          setPermissions((prev) => prev.filter((p) => p.requestId !== message.requestId));
          break;
        case 'commands':
          setCommands(message.commands);
          break;
        case 'models':
          setModels(message.models);
          break;
        case 'fileSuggestions':
          setFileSuggestions(message.files);
          break;
        case 'permissionMode':
          setPermissionMode(message.mode);
          break;
        case 'settings':
          setSettings({
            cwd: message.cwd,
            entries: message.entries,
            overrides: message.overrides,
          });
          setSettingsError(undefined);
          break;
        case 'settingsError':
          setSettingsError(message.message);
          break;
        case 'sendFailed':
        case 'error':
          setError(message.message);
          break;
      }
    });
    vscodeApi().postMessage({ type: 'ready' });
    return dispose;
  }, []);

  const rowCount = items.length + (live !== undefined ? 1 : 0);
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
    getItemKey: (index) => (index < items.length ? items[index]?.id ?? index : 'live'),
  });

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
  }, [rowCount, live?.text.length, live?.thinking.length, totalSize, scrollToBottom]);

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

  // The session record carries the authoritative permission mode (runner truth
  // when attached, transcript truth when cold); re-sync the picker to it.
  const sessionPermissionMode = session?.permissionMode;
  useEffect(() => {
    if (sessionPermissionMode !== undefined) setPermissionMode(sessionPermissionMode);
  }, [sessionPermissionMode]);

  const running = session?.status === 'running';

  return (
    <div className="app">
      <header className="header">
        <span className={`status-dot status-${session?.status ?? 'unknown'}`} />
        <span className="title">{session?.title ?? 'Loading…'}</span>
        <span className="meta">
          {session?.model !== undefined && <span>{shortModel(session.model)}</span>}
          {session?.contextUsage !== undefined && (
            <span>{Math.round(session.contextUsage.usedTokens / 1000)}k ctx</span>
          )}
          {session?.gitBranch !== undefined && <span>{session.gitBranch}</span>}
        </span>
      </header>
      {error !== undefined && (
        <div className="error-banner">
          {error}
          <button className="dismiss" onClick={() => setError(undefined)}>
            ✕
          </button>
        </div>
      )}
      <div className="scroll" ref={scrollRef} onScroll={onScroll}>
        {earlierCursor !== undefined && (
          <div className="load-earlier-row">
            <button className="load-earlier" disabled={loadingEarlier} onClick={onLoadEarlier}>
              {loadingEarlier ? 'Loading earlier messages…' : 'Load earlier messages'}
            </button>
          </div>
        )}
        <div
          className="virtual-space"
          ref={virtualSpaceRef}
          style={{ height: totalSize + LIST_BOTTOM_GAP_PX }}
        >
          {virtualizer.getVirtualItems().map((row) => {
            const isLive = row.index >= items.length;
            const item = isLive ? undefined : items[row.index];
            return (
              <div
                key={row.key}
                data-index={row.index}
                ref={virtualizer.measureElement}
                className="virtual-row"
                style={{ transform: `translateY(${row.start - listScrollMargin}px)` }}
              >
                {isLive ? (
                  <LiveItem live={live} />
                ) : item !== undefined ? (
                  <ChatItemView item={item} />
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
      <div className="dock" ref={dockRef}>
        {permissions.map((request) => (
          <PermissionCard key={request.requestId} request={request} />
        ))}
        {settingsOpen && (
          <SettingsPanel
            cwd={settings?.cwd}
            entries={settings?.entries ?? []}
            overrides={settings?.overrides ?? {}}
            loading={settings === undefined && settingsError === undefined}
            error={settingsError}
          />
        )}
        <ComposerToolbar
          session={session}
          permissionMode={permissionMode}
          models={models}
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
          onSetPermissionMode={(mode) => {
            setPermissionMode(mode);
            vscodeApi().postMessage({ type: 'setPermissionMode', mode });
          }}
          onSetModel={(model) => vscodeApi().postMessage({ type: 'setModel', model })}
        />
        <Composer
          running={running === true}
          disabled={session === undefined}
          placeholder={
            session?.liveness === 'attached'
              ? 'Message the agent — / for commands, @ for files'
              : 'Send to resume this session — / for commands, @ for files'
          }
          commands={commands}
          fileSuggestions={fileSuggestions}
          onQueryFiles={(query) => vscodeApi().postMessage({ type: 'queryFiles', query })}
          onSend={(text) => vscodeApi().postMessage({ type: 'send', text })}
          onInterrupt={() => vscodeApi().postMessage({ type: 'interrupt' })}
        />
      </div>
    </div>
  );
}

function LiveItem({ live }: { live: LiveText | undefined }): JSX.Element | null {
  if (live === undefined) return null;
  return (
    <div className="item live-item">
      {live.thinking.length > 0 && live.text.length === 0 && (
        <div className="thinking-body live-thinking">{live.thinking}</div>
      )}
      {live.text.length > 0 && <Markdown text={live.text} />}
      <span className="live-cursor">▋</span>
    </div>
  );
}

function shortModel(model: string): string {
  return model.replace(/^claude-/, '');
}
