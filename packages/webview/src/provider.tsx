import { createContext, useContext } from 'react';
import type { Session } from '@vsagent/protocol';

const ProviderContext = createContext<Session['provider']>(undefined);
export const SessionProvider = ProviderContext.Provider;
export const useIsCodex = (): boolean => useContext(ProviderContext) === 'codex';
