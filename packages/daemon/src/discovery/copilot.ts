import { COPILOT_PROXY_TRANSPORT, pricingFromCredits, type ProviderProfile } from '@sessionplane/protocol';

import { CopilotApiError, type CopilotApiClient } from '../copilot-capi.js';
import { dashedModelId } from '../copilot-transport.js';
import { DiscoveryError, type CatalogDiscoveryAdapter, type DiscoveredCatalogEntry } from '../model-discovery.js';

/** Discovery adapter name; also the cache partition key. */
export const COPILOT_DISCOVERY_ADAPTER_NAME = 'copilot';

/**
 * Lists the Copilot models the account's catalog reports, marking disabled and
 * refused ones unavailable rather than hiding them. Uses the daemon's own
 * Copilot client for authentication, so it needs no credential, and keys its
 * cache on the client's catalog revision so a token change or a new refusal
 * forces a refetch.
 */
export function createCopilotDiscoveryAdapter(
  getClient: () => CopilotApiClient | undefined,
): CatalogDiscoveryAdapter {
  return {
    name: COPILOT_DISCOVERY_ADAPTER_NAME,
    requiresCredential: false,
    handles: (profile: ProviderProfile) => profile.transport === COPILOT_PROXY_TRANSPORT,
    cacheScope: () => getClient()?.catalogRevision() ?? 'no-client',
    async fetch(): Promise<DiscoveredCatalogEntry[]> {
      const client = getClient();
      if (!client) throw new DiscoveryError('unavailable');
      let catalog;
      try {
        catalog = await client.getCatalog();
      } catch (error) {
        if (error instanceof CopilotApiError && error.kind === 'signed-out') throw new DiscoveryError('auth');
        throw new DiscoveryError('unavailable');
      }
      const seen = new Set<string>();
      const entries: DiscoveredCatalogEntry[] = [];
      const add = (entry: DiscoveredCatalogEntry): void => {
        if (seen.has(entry.id)) return;
        seen.add(entry.id);
        entries.push(entry);
      };
      for (const model of catalog) {
        add({
          id: dashedModelId(model.id),
          displayName: model.displayName,
          ...(model.creditPricing !== undefined ? { pricing: pricingFromCredits(model.creditPricing) } : {}),
          ...(model.unavailable !== undefined ? { unavailable: model.unavailable } : {}),
        });
      }
      for (const refused of client.refusedModels()) {
        add({ id: dashedModelId(refused.id), unavailable: refused.unavailable });
      }
      // Array sort is stable, so each group keeps catalog order.
      return entries.sort((a, b) => Number(a.unavailable !== undefined) - Number(b.unavailable !== undefined));
    },
  };
}
