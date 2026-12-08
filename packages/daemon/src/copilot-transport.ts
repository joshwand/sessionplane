// The copilot-proxy profile transport on the daemon side: the model-slot
// environment derived from the Copilot catalog, and the lifecycle of the
// loopback proxy and its per-session credentials.

import type { ProfileSlotModels } from '@sessionplane/protocol';

import { CopilotApiError, type CapiModel, type RefusedModel } from './copilot-capi.js';
import type { CopilotInferenceService } from './copilot-inference.js';
import { createCopilotProxy, type CopilotUsageDelta, type CopilotListedModel, type CopilotProxy, type CopilotProxyOptions } from './copilot-proxy.js';

/** How long the proxy stays open after the last Copilot runner stops. */
export const COPILOT_PROXY_LINGER_MS = 60_000;

/** The Claude model families Claude Code has slots for. */
export const COPILOT_MODEL_FAMILIES = ['opus', 'sonnet', 'haiku'] as const;
export type CopilotModelFamily = (typeof COPILOT_MODEL_FAMILIES)[number];

const CLAUDE_ID_PREFIX = 'claude';
const ID_SEPARATOR = '-';
const DOT = '.';

/**
 * The family of a Claude model id, or undefined. An id is split on `-`; the
 * first token must be `claude` and the family is the first later token that
 * equals a family name exactly. That covers `claude-sonnet-5.5`,
 * `claude-haiku-4.5-20251001` and the older `claude-3.5-sonnet` order, and
 * rejects ids such as `claude-sonnetx-1` or `gpt-4o-sonnet`.
 */
export function claudeFamilyOf(modelId: string): CopilotModelFamily | undefined {
  const tokens = modelId.split(ID_SEPARATOR);
  if (tokens[0] !== CLAUDE_ID_PREFIX) return undefined;
  return COPILOT_MODEL_FAMILIES.find((family) => tokens.slice(1).includes(family));
}

/** The form the SDK sends: dots in the catalog id become dashes. */
export function dashedModelId(modelId: string): string {
  return modelId.split(DOT).join(ID_SEPARATOR);
}

/** Environment variable for each slot. */
const SLOT_ENV: Record<'opus' | 'sonnet' | 'haiku' | 'smallFast', string> = {
  opus: 'ANTHROPIC_DEFAULT_OPUS_MODEL',
  sonnet: 'ANTHROPIC_DEFAULT_SONNET_MODEL',
  haiku: 'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  smallFast: 'ANTHROPIC_SMALL_FAST_MODEL',
};

/**
 * The model-slot variables for one launch. A slot uses the profile's stored
 * model, else the first enabled catalog model of its family in catalog order.
 * A family with no enabled model leaves its variable unset. The small fast
 * slot uses the Haiku choice and falls back to `primaryModel`.
 */
export function copilotModelEnv(
  catalog: readonly CapiModel[],
  slots: ProfileSlotModels | undefined,
  primaryModel: string | undefined,
  log?: (message: string) => void,
  refused: readonly RefusedModel[] = [],
): Record<string, string> {
  const env: Record<string, string> = {};
  const firstEnabled = (family: CopilotModelFamily): string | undefined =>
    catalog.find((model) => model.enabled && claudeFamilyOf(model.id) === family)?.id;
  const unavailableIds = new Set([...catalog.filter((model) => !model.enabled).map((model) => model.id), ...refused.map((model) => model.id)]);
  /** An override naming an unavailable model gives way to the first enabled model of the slot's family. */
  const pick = (slot: string, family: CopilotModelFamily, override: string | undefined): string | undefined => {
    if (override === undefined || override === '') return override ?? firstEnabled(family);
    if (!unavailableIds.has(override)) return override;
    const fallback = firstEnabled(family);
    log?.(`copilot slot ${slot} names unavailable model ${override}; using ${fallback ?? 'no model'}`);
    return fallback;
  };
  const chosen: Partial<Record<keyof typeof SLOT_ENV, string | undefined>> = {
    opus: pick('opus', 'opus', slots?.opus),
    sonnet: pick('sonnet', 'sonnet', slots?.sonnet),
    haiku: pick('haiku', 'haiku', slots?.haiku),
  };
  const smallFast = slots?.smallFast;
  chosen.smallFast =
    smallFast !== undefined && smallFast !== '' && unavailableIds.has(smallFast)
      ? (log?.(`copilot slot smallFast names unavailable model ${smallFast}; using the haiku choice`), chosen.haiku ?? primaryModel)
      : (smallFast ?? chosen.haiku ?? primaryModel);
  for (const slot of Object.keys(SLOT_ENV) as (keyof typeof SLOT_ENV)[]) {
    const id = chosen[slot];
    if (id !== undefined && id !== '') env[SLOT_ENV[slot]] = dashedModelId(id);
  }
  return env;
}

/** The models GET /v1/models lists: enabled, Messages-capable Claude models in dashed form. */
export function listedModels(catalog: readonly CapiModel[]): CopilotListedModel[] {
  return catalog
    .filter((model) => model.enabled)
    .map((model) => ({ id: dashedModelId(model.id), displayName: model.displayName }));
}

/** A launch that cannot proceed; `kind` selects the RPC error code. */
export class CopilotLaunchRefusal extends Error {
  constructor(
    readonly kind: 'disabled' | 'auth' | 'unavailable',
    message: string,
  ) {
    super(message);
    this.name = 'CopilotLaunchRefusal';
  }
}

const SIGN_IN_STEP = 'sign in to GitHub from the extension, or run gh auth login and select the gh token source';
const NO_COPILOT_STEP = 'this GitHub account has no Copilot plan; sign in with an account that has one';
const UNAVAILABLE_STEP = 'the Copilot API could not be reached; check the network connection and try again';
const FLAG_OFF_STEP = 'start the daemon with SESSIONPLANE_COPILOT_INFERENCE=1 to enable the GitHub Copilot transport';

export interface CopilotLaunchContext {
  proxyUrl: string;
  catalog: readonly CapiModel[];
}

export interface CopilotTransportOptions {
  userAgent: string;
  lingerMs?: number;
  /** Test seam. */
  createProxy?: (options: CopilotProxyOptions) => CopilotProxy;
  setTimer?: (fn: () => void, ms: number) => NodeJS.Timeout;
  clearTimer?: (timer: NodeJS.Timeout) => void;
  log?: (message: string) => void;
  /** Receives each proxied response's usage delta for a session. */
  onUsage?: (sessionId: string, delta: CopilotUsageDelta) => void;
}

/** Owns the proxy: starts it on first use, issues and revokes per-session credentials, closes it after a linger. */
export class CopilotTransport {
  private proxy: CopilotProxy | undefined;
  private proxyStart: Promise<CopilotProxy> | undefined;
  /** Bumped by dispose(); a proxy start from an earlier epoch stops its proxy instead of publishing it. */
  private epoch = 0;
  private readonly active = new Set<string>();
  private lingerTimer: NodeJS.Timeout | undefined;
  private readonly lingerMs: number;
  private readonly createProxy: (options: CopilotProxyOptions) => CopilotProxy;
  private readonly setTimer: (fn: () => void, ms: number) => NodeJS.Timeout;
  private readonly clearTimer: (timer: NodeJS.Timeout) => void;

  constructor(
    private readonly service: CopilotInferenceService | undefined,
    private readonly options: CopilotTransportOptions,
  ) {
    this.lingerMs = options.lingerMs ?? COPILOT_PROXY_LINGER_MS;
    this.createProxy = options.createProxy ?? createCopilotProxy;
    this.setTimer =
      options.setTimer ??
      ((fn, ms) => {
        const timer = setTimeout(fn, ms);
        timer.unref();
        return timer;
      });
    this.clearTimer = options.clearTimer ?? clearTimeout;
  }

  /** Whether the proxy listener is currently open. */
  isRunning(): boolean {
    return this.proxy !== undefined;
  }

  /**
   * Refuses the launch when the flag is off, no token is held, or discovery
   * reports no usable account; otherwise starts the proxy and returns its URL
   * and the catalog. Nothing is issued here.
   */
  async prepare(): Promise<CopilotLaunchContext> {
    const service = this.service;
    if (service === undefined) throw new CopilotLaunchRefusal('disabled', `GitHub Copilot is off: ${FLAG_OFF_STEP}`);
    if (service.holder.get() === undefined) {
      throw new CopilotLaunchRefusal('auth', `GitHub Copilot has no GitHub token: ${SIGN_IN_STEP}`);
    }
    let catalog: CapiModel[];
    try {
      catalog = await service.client.getCatalog();
    } catch (err) {
      const kind = err instanceof CopilotApiError ? err.kind : 'unavailable';
      throw new CopilotLaunchRefusal(
        kind === 'unavailable' ? 'unavailable' : 'auth',
        `GitHub Copilot is not available: ${kind === 'signed-out' ? `GitHub rejected the token; ${SIGN_IN_STEP}` : kind === 'no-copilot' ? NO_COPILOT_STEP : UNAVAILABLE_STEP}`,
      );
    }
    const proxy = await this.ensureProxy(service);
    // A launch that is refused or fails after this point must not keep the proxy open.
    if (this.active.size === 0) this.startLinger();
    return { proxyUrl: proxy.baseUrl(), catalog };
  }

  /**
   * A fresh credential for the session; any earlier one for the same session
   * is revoked. Starts the proxy again if the linger closed it since prepare().
   */
  async issue(sessionId: string): Promise<string> {
    const service = this.service;
    if (service === undefined) throw new Error('Copilot transport is not enabled');
    const proxy = this.proxy ?? (await this.ensureProxy(service));
    proxy.revokeSession(sessionId);
    this.active.add(sessionId);
    this.cancelLinger();
    return proxy.issueCredential(sessionId);
  }

  /** Revokes the session's credentials; the proxy closes after the linger once no session is left. */
  release(sessionId: string): void {
    if (!this.active.delete(sessionId)) return;
    this.proxy?.revokeSession(sessionId);
    if (this.active.size === 0) this.startLinger();
  }

  async dispose(): Promise<void> {
    this.epoch += 1;
    this.cancelLinger();
    this.active.clear();
    await this.closeProxy();
  }

  private async ensureProxy(service: CopilotInferenceService): Promise<CopilotProxy> {
    if (this.proxy !== undefined) return this.proxy;
    const startEpoch = this.epoch;
    this.proxyStart ??= (async () => {
      const proxy = this.createProxy({
        upstream: service.client.upstream(),
        userAgent: this.options.userAgent,
        models: async () => listedModels(await service.client.getCatalog()),
        onModelRefused: (modelId, code) => {
          service.client.markRefused(modelId, code);
          this.options.log?.(`copilot model ${modelId} refused upstream: ${code}`);
        },
        ...(this.options.onUsage !== undefined ? { onUsage: (sessionId, delta) => this.options.onUsage?.(sessionId, delta) } : {}),
        ...(this.options.log !== undefined ? { log: (message) => this.options.log?.(message) } : {}),
      });
      await proxy.start();
      if (this.epoch !== startEpoch) {
        await proxy.stop().catch(() => undefined);
        throw new Error('Copilot transport was disposed while its proxy was starting');
      }
      this.proxy = proxy;
      return proxy;
    })().finally(() => {
      this.proxyStart = undefined;
    });
    return this.proxyStart;
  }

  private startLinger(): void {
    this.cancelLinger();
    this.lingerTimer = this.setTimer(() => {
      this.lingerTimer = undefined;
      if (this.active.size === 0) void this.closeProxy();
    }, this.lingerMs);
  }

  private cancelLinger(): void {
    if (this.lingerTimer !== undefined) this.clearTimer(this.lingerTimer);
    this.lingerTimer = undefined;
  }

  private async closeProxy(): Promise<void> {
    const proxy = this.proxy;
    this.proxy = undefined;
    await proxy?.stop().catch(() => undefined);
  }
}
