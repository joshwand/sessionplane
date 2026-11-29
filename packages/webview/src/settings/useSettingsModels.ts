import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentProvider, CatalogDiscoveryError, CatalogDiscoverySource, ModelCatalogEntry, ModelShortlist } from '@sessionplane/protocol';
import type { SettingsScope, SettingsViewMessage } from '@sessionplane/session-view';
import { applyStar } from '../model-combobox/filter.js';
import { onSettingsHostMessage, settingsVscodeApi } from './bridge.js';

type Target = { provider: AgentProvider } | { profileId: string };
interface CatalogState {
  catalog: readonly ModelCatalogEntry[];
  loading: boolean;
  source?: CatalogDiscoverySource;
  error?: CatalogDiscoveryError;
}
const EMPTY: CatalogState = { catalog: [], loading: false };
let sequence = 0;
/** How long a catalog reply's shortlist is ignored after a toggle if the host never answers. */
const TOGGLE_SETTLE_MS = 5000;

/** Reads never enter the settings mutation queue or change the form baseline. */
export type SettingsModels = CatalogState & {
  onRefresh(): void;
  /** Starred IDs for the key; undefined until the daemon supplies a shortlist. */
  starred?: readonly string[];
  /** Absent when the daemon sent no shortlist, so stars do not render. */
  onToggleStar?(id: string, starred: boolean): void;
};

function matchesTarget(message: { provider?: AgentProvider; profileId?: string }, target: Target): boolean {
  return 'profileId' in target ? message.profileId === target.profileId : message.profileId === undefined && message.provider === target.provider;
}

export function useSettingsModels(scope: SettingsScope | undefined, generation: string, target: Target | undefined): SettingsModels {
  // Primitive identity avoids refetch loops from new scope/target objects on renders.
  const context = scope && target ? JSON.stringify([scope, generation, target]) : '';
  // The shortlist is per scope and target, so saves (which change the generation) do not reset it.
  const shortlistContext = scope && target ? JSON.stringify([scope, target]) : '';
  const latestShortlistContext = useRef(shortlistContext);
  latestShortlistContext.current = shortlistContext;
  const outstandingToggles = useRef(0);
  const settleTimer = useRef<ReturnType<typeof setTimeout>>();
  const latestContext = useRef(context);
  latestContext.current = context;
  const pending = useRef<string>();
  const [shortlist, setShortlist] = useState<{ context: string; value: ModelShortlist }>();
  const [state, setState] = useState<{ context: string; value: CatalogState }>({ context: '', value: EMPTY });
  const request = useCallback((refresh: boolean) => {
    if (!context) return;
    const [requestScope, , requestTarget] = JSON.parse(context) as [SettingsScope, string, Target];
    const requestId = `settings-models-${++sequence}`;
    pending.current = requestId;
    setState(current => ({ context, value: { ...(current.context === context ? current.value : EMPTY), loading: true } }));
    const message: SettingsViewMessage = { type: 'loadModels', requestId, scope: requestScope, ...requestTarget, ...(refresh ? { refresh: true } : {}) };
    settingsVscodeApi().postMessage(message);
  }, [context]);
  useEffect(() => {
    const unsubscribe = onSettingsHostMessage(message => {
      if (message.type === 'settingsModelShortlist') {
        if (shortlistContext === '' || latestShortlistContext.current !== shortlistContext) return;
        const [, messageTarget] = JSON.parse(shortlistContext) as [unknown, Target];
        if (!matchesTarget(message, messageTarget)) return;
        outstandingToggles.current = Math.max(0, outstandingToggles.current - 1);
        if (outstandingToggles.current === 0) clearTimeout(settleTimer.current);
        setShortlist({ context: shortlistContext, value: message.shortlist });
        return;
      }
      if (message.type !== 'settingsModels' || message.requestId !== pending.current || latestContext.current !== context) return;
      pending.current = undefined;
      // A catalog reply read before a toggle can arrive after it; the toggle's answer is newer.
      if (message.shortlist && outstandingToggles.current === 0) setShortlist({ context: shortlistContext, value: message.shortlist });
      setState({ context, value: { catalog: message.catalog, loading: false, source: message.source, ...(message.error ? { error: message.error } : {}) } });
    });
    request(false);
    return () => { pending.current = undefined; unsubscribe(); };
  }, [context, shortlistContext, request]);
  const onRefresh = useCallback(() => request(true), [request]);
  const current = shortlist?.context === shortlistContext ? shortlist.value : undefined;
  const toggleStar = useCallback((modelId: string, starred: boolean) => {
    if (!shortlistContext) return;
    const [requestScope, requestTarget] = JSON.parse(shortlistContext) as [SettingsScope, Target];
    setShortlist(existing => existing?.context === shortlistContext ? { context: shortlistContext, value: applyStar(existing.value, modelId, starred) } : existing);
    outstandingToggles.current += 1;
    clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => { outstandingToggles.current = 0; }, TOGGLE_SETTLE_MS);
    const message: SettingsViewMessage = { type: 'toggleModelStar', requestId: `settings-models-${++sequence}`, scope: requestScope, ...requestTarget, modelId, starred };
    settingsVscodeApi().postMessage(message);
  }, [shortlistContext]);
  useEffect(() => () => clearTimeout(settleTimer.current), []);
  return { ...(state.context === context ? state.value : EMPTY), onRefresh, ...(current ? { starred: current.starred, onToggleStar: toggleStar } : {}) };
}
