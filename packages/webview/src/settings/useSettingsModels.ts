import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentProvider, CatalogDiscoveryError, CatalogDiscoverySource, ModelCatalogEntry } from '@vsagent/protocol';
import type { SettingsScope, SettingsViewMessage } from '@vsagent/session-view';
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
export function useSettingsModels(scope: SettingsScope | undefined, generation: string, target: Target | undefined): CatalogState & { onRefresh(): void } {
  // Primitive identity avoids refetch loops from new scope/target objects on renders.
  const context = scope && target ? JSON.stringify([scope, generation, target]) : '';
  const latestContext = useRef(context);
  latestContext.current = context;
  const pending = useRef<string>();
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
      if (message.type !== 'settingsModels' || message.requestId !== pending.current || latestContext.current !== context) return;
      pending.current = undefined;
      setState({ context, value: { catalog: message.catalog, loading: false, source: message.source, ...(message.error ? { error: message.error } : {}) } });
    });
    request(false);
    return () => { pending.current = undefined; unsubscribe(); };
  }, [context, request]);
  const onRefresh = useCallback(() => request(true), [request]);
  return { ...(state.context === context ? state.value : EMPTY), onRefresh };
}
