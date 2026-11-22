import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentProvider, CatalogDiscoveryError, CatalogDiscoverySource, ModelCatalogEntry, ModelShortlist } from '@vsagent/protocol';
import type { SettingsScope, SettingsViewMessage } from '@vsagent/session-view';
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
        const [, , messageTarget] = JSON.parse(context || '[null,null,{}]') as [unknown, unknown, Target];
        if (context !== '' && matchesTarget(message, messageTarget)) setShortlist({ context, value: message.shortlist });
        return;
      }
      if (message.type !== 'settingsModels' || message.requestId !== pending.current || latestContext.current !== context) return;
      pending.current = undefined;
      if (message.shortlist) setShortlist({ context, value: message.shortlist });
      setState({ context, value: { catalog: message.catalog, loading: false, source: message.source, ...(message.error ? { error: message.error } : {}) } });
    });
    request(false);
    return () => { pending.current = undefined; unsubscribe(); };
  }, [context, request]);
  const onRefresh = useCallback(() => request(true), [request]);
  const current = shortlist?.context === context ? shortlist.value : undefined;
  const toggleStar = useCallback((modelId: string, starred: boolean) => {
    if (!context) return;
    const [requestScope, , requestTarget] = JSON.parse(context) as [SettingsScope, string, Target];
    setShortlist(existing => existing?.context === context ? { context, value: applyStar(existing.value, modelId, starred) } : existing);
    const message: SettingsViewMessage = { type: 'toggleModelStar', requestId: `settings-models-${++sequence}`, scope: requestScope, ...requestTarget, modelId, starred };
    settingsVscodeApi().postMessage(message);
  }, [context]);
  return { ...(state.context === context ? state.value : EMPTY), onRefresh, ...(current ? { starred: current.starred, onToggleStar: toggleStar } : {}) };
}
