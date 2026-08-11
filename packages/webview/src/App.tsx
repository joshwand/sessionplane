import { useCallback, useEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';

import type { ChatItem, Session } from '@vsagent/protocol';

import { onHostMessage, vscodeApi } from './bridge.js';
import { ChatItemView } from './blocks.js';

export function App(): JSX.Element {
  const [session, setSession] = useState<Session | undefined>();
  const [items, setItems] = useState<ChatItem[]>([]);
  const [error, setError] = useState<string | undefined>();
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  useEffect(() => {
    const dispose = onHostMessage((message) => {
      switch (message.type) {
        case 'snapshot':
          setSession(message.session);
          setItems(message.items);
          setError(undefined);
          break;
        case 'append':
          setItems((prev) => [...prev, message.item]);
          break;
        case 'replace':
          setItems((prev) => prev.map((i) => (i.id === message.item.id ? message.item : i)));
          break;
        case 'session':
          setSession(message.session);
          break;
        case 'error':
          setError(message.message);
          break;
      }
    });
    vscodeApi().postMessage({ type: 'ready' });
    return dispose;
  }, []);

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 80,
    overscan: 12,
    getItemKey: (index) => items[index]?.id ?? index,
  });

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (el === null) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  }, []);

  useEffect(() => {
    if (stickToBottom.current && items.length > 0) {
      virtualizer.scrollToIndex(items.length - 1, { align: 'end' });
    }
  }, [items.length, virtualizer]);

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
      {error !== undefined && <div className="error-banner">{error}</div>}
      <div className="scroll" ref={scrollRef} onScroll={onScroll}>
        <div className="virtual-space" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((row) => {
            const item = items[row.index];
            if (item === undefined) return null;
            return (
              <div
                key={row.key}
                data-index={row.index}
                ref={virtualizer.measureElement}
                className="virtual-row"
                style={{ transform: `translateY(${row.start}px)` }}
              >
                <ChatItemView item={item} />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function shortModel(model: string): string {
  return model.replace(/^claude-/, '');
}
