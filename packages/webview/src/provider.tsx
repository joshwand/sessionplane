import { createContext, useContext } from 'react';
import type { Session } from '@sessionplane/protocol';

const ProviderContext = createContext<Session['provider']>(undefined);
export const SessionProvider = ProviderContext.Provider;
export const useIsCodex = (): boolean => useContext(ProviderContext) === 'codex';
const RootContext = createContext<string | undefined>(undefined);
export const SessionRoot = RootContext.Provider;
export const useSessionRoot = (): string | undefined => useContext(RootContext);
