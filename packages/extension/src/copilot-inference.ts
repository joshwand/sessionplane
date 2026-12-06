// GitHub Copilot inference for Claude sessions, extension side: the setting
// gates, the one-time risk notice, and the GitHub token handed to the daemon.
//
// The daemon holds the token in memory only and routes Claude's requests
// through its loopback proxy. This module has no vscode import: every editor
// facility arrives through CopilotInferenceDeps so it can be tested as plain
// data. See _memory/knowledgeBase/designs/copilot-claude-transport.md.

import {
  COPILOT_INFERENCE_PRESET_ID,
  COPILOT_PROXY_TRANSPORT,
  RpcErrorCodes,
  type CopilotCredentialErrorData,
  type CopilotGhFailureCode,
  type CopilotInferenceStatus,
  type CopilotInferenceTokenSource,
  type ProviderProfile,
} from '@sessionplane/protocol';

import type { ConfigurationReader } from './preferences.js';

export const COPILOT_ENABLED_KEY = 'copilotInference.enabled';
export const COPILOT_TOKEN_SOURCE_KEY = 'copilotInference.tokenSource';
export const DEFAULT_TOKEN_SOURCE: CopilotInferenceTokenSource = 'vscode';

/** Environment variable that turns the daemon's Copilot transport on at spawn. */
export const COPILOT_DAEMON_ENV = 'SESSIONPLANE_COPILOT_INFERENCE';
export const COPILOT_DAEMON_ENV_ON = '1';

/** VS Code authentication provider and the narrowest scopes that worked in the probe. */
export const GITHUB_AUTH_PROVIDER_ID = 'github';
export const GITHUB_AUTH_SCOPES: readonly string[] = ['read:user', 'user:email'];

/** globalState key holding the accepted risk-notice version. */
export const RISK_NOTICE_STATE_KEY = 'copilotInference.riskNoticeVersion';
/** Bump when RISK_NOTICE_TEXT changes so users are asked again. */
export const RISK_NOTICE_VERSION = 1;
export const RISK_NOTICE_ACCEPT_LABEL = 'Use at my own risk';
export const RISK_NOTICE_TEXT =
  'GitHub Copilot (unofficial) sends your Claude sessions to an endpoint that GitHub has not documented for third-party tools. ' +
  'GitHub has not approved this use and could change the endpoint or restrict accounts that use it. ' +
  'Every request counts against your Copilot credits. ' +
  'You use this at your own risk.';

/** How long to wait for the daemon's availability probe, and how often to ask. */
export const STATUS_POLL_INTERVAL_MS = 500;
export const STATUS_POLL_ATTEMPTS = 12;

export const MESSAGE_DISABLED =
  'GitHub Copilot (unofficial) is turned off. Turn on the setting sessionplane.copilotInference.enabled, then run "SessionPlane: Restart Daemon".';
export const MESSAGE_UNTRUSTED =
  'GitHub Copilot (unofficial) is available only in trusted workspaces. Trust this workspace to use it.';
export const MESSAGE_NOT_ACCEPTED =
  'GitHub Copilot (unofficial) was not started because the risk notice was not accepted.';
export const MESSAGE_DAEMON_RESTART =
  'The SessionPlane daemon was started without Copilot support. Run "SessionPlane: Restart Daemon" and try again.';
export const MESSAGE_SIGN_IN_VSCODE =
  'Sign in to GitHub to use GitHub Copilot (unofficial). Run "SessionPlane: Sign In to GitHub for Copilot (unofficial)" and allow SessionPlane in the VS Code prompt.';
export const MESSAGE_SIGN_IN_GH =
  'The gh CLI has no GitHub login. Run "gh auth login" in a terminal, or set sessionplane.copilotInference.tokenSource to "vscode".';
export const MESSAGE_GH_MISSING =
  'The gh CLI was not found. Install it from https://cli.github.com and run "gh auth login", or set sessionplane.copilotInference.tokenSource to "vscode".';
export const MESSAGE_GH_TIMEOUT =
  'The gh CLI did not answer in time. Try again, or set sessionplane.copilotInference.tokenSource to "vscode".';
export const MESSAGE_GH_FAILED =
  'The gh CLI failed to provide a token. Run "gh auth status" in a terminal to see why, or set sessionplane.copilotInference.tokenSource to "vscode".';
export const MESSAGE_CREDENTIAL_REJECTED =
  'The SessionPlane daemon rejected the GitHub credential as malformed. Sign in again, and if it keeps happening, report it as a bug.';
export const MESSAGE_DAEMON_NOT_CONNECTED =
  'The SessionPlane daemon is not connected yet. Try again in a moment.';
export const MESSAGE_UNAVAILABLE =
  'The GitHub Copilot API could not be reached. Check your network connection and try again.';
export const MESSAGE_STILL_CHECKING =
  'Checking your GitHub Copilot access took too long. Try again in a moment.';

/** A failure with a user-facing repair step; shown instead of starting a turn that would fail. */
export class CopilotRepairError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CopilotRepairError';
  }
}

export interface GithubSessionLike {
  accessToken: string;
  account: { label: string };
}

export interface CopilotInferenceDeps {
  /** Machine-scoped settings. */
  config: () => ConfigurationReader;
  isTrusted: () => boolean;
  /** `createIfNone` asks VS Code to prompt; omitted, the lookup is silent. */
  getSession: (createIfNone: boolean) => Promise<GithubSessionLike | undefined>;
  globalState: { get<T>(key: string): T | undefined; update(key: string, value: unknown): PromiseLike<void> };
  /** Shows the modal risk notice; true when the user accepted. */
  confirmRisk: (message: string, acceptLabel: string) => Promise<boolean>;
  setCredential: (params: {
    source: CopilotInferenceTokenSource;
    token?: string;
    login?: string;
    clear?: boolean;
  }) => Promise<CopilotInferenceStatus>;
  /** The daemon's current Copilot status; undefined when the daemon has no Copilot support. */
  getStatus: () => Promise<CopilotInferenceStatus | undefined>;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
}

export function copilotInferenceEnabled(config: ConfigurationReader): boolean {
  return config.get<unknown>(COPILOT_ENABLED_KEY) === true;
}

export function readTokenSource(config: ConfigurationReader): CopilotInferenceTokenSource {
  return config.get<unknown>(COPILOT_TOKEN_SOURCE_KEY) === 'gh' ? 'gh' : DEFAULT_TOKEN_SOURCE;
}

let workspaceTrustReader: () => boolean = () => false;

/** Installs the workspace-trust reader; until then the preset is treated as untrusted (fail closed). */
export function setWorkspaceTrustReader(reader: () => boolean): void {
  workspaceTrustReader = reader;
}

/** Whether the Copilot preset should be offered: the machine setting is on and the workspace is trusted. */
export function copilotPresetVisible(config: ConfigurationReader): boolean {
  return copilotInferenceEnabled(config) && workspaceTrustReader();
}

/**
 * The repair message for a session bound to the Copilot preset whose profile
 * no longer resolves because the setting is off or the workspace is untrusted.
 * Undefined for any other profile id, or when the preset is offered.
 */
export function missingCopilotProfileRepair(
  profileId: string,
  config: ConfigurationReader,
): string | undefined {
  if (profileId !== COPILOT_INFERENCE_PRESET_ID) return undefined;
  if (!copilotInferenceEnabled(config)) return MESSAGE_DISABLED;
  if (!workspaceTrustReader()) return MESSAGE_UNTRUSTED;
  return undefined;
}

export function usesCopilotTransport(profile: ProviderProfile | undefined): boolean {
  return profile?.transport === COPILOT_PROXY_TRANSPORT;
}

/** Environment additions for a spawned daemon: the Copilot flag, only when the setting is on. */
export function copilotDaemonEnv(config: ConfigurationReader): Record<string, string> {
  return copilotInferenceEnabled(config) ? { [COPILOT_DAEMON_ENV]: COPILOT_DAEMON_ENV_ON } : {};
}

/** Maps a daemon Copilot status to the repair step the user should take; undefined when available. */
export function repairMessageForStatus(
  status: CopilotInferenceStatus,
  source: CopilotInferenceTokenSource,
): string | undefined {
  switch (status.state) {
    case 'available':
      return undefined;
    case 'disabled':
      return MESSAGE_DAEMON_RESTART;
    case 'signed-out':
      return source === 'gh' ? MESSAGE_SIGN_IN_GH : MESSAGE_SIGN_IN_VSCODE;
    case 'no-copilot': {
      const who = status.login === undefined ? 'The signed-in GitHub account' : `The GitHub account "${status.login}"`;
      const other =
        source === 'gh'
          ? 'Run "gh auth login" with an account that has Copilot, or set sessionplane.copilotInference.tokenSource to "vscode".'
          : 'Sign in with an account that has Copilot, or set sessionplane.copilotInference.tokenSource to "gh".';
      return `${who} has no GitHub Copilot plan. ${other}`;
    }
    case 'unavailable':
      return MESSAGE_UNAVAILABLE;
    case 'checking':
      return MESSAGE_STILL_CHECKING;
  }
}

/** Thrown by the daemon connection adapter when there is no live daemon connection to send on. */
export class CopilotDaemonNotConnectedError extends CopilotRepairError {
  constructor() {
    super(MESSAGE_DAEMON_NOT_CONNECTED);
    this.name = 'CopilotDaemonNotConnectedError';
  }
}

const GH_FAILURE_MESSAGES: Partial<Record<CopilotGhFailureCode, string>> = {
  'gh-missing': MESSAGE_GH_MISSING,
  'gh-timeout': MESSAGE_GH_TIMEOUT,
  'gh-failed': MESSAGE_GH_FAILED,
};

function ghFailureCode(error: unknown): CopilotGhFailureCode | undefined {
  const data = (error as { data?: Partial<CopilotCredentialErrorData> } | undefined)?.data;
  return data?.ghFailure;
}

function rpcCode(error: unknown): number | undefined {
  const code = (error as { code?: unknown } | undefined)?.code;
  return typeof code === 'number' ? code : undefined;
}

export class CopilotInferenceService {
  constructor(private readonly deps: CopilotInferenceDeps) {}

  private log(message: string): void {
    this.deps.log?.(message);
  }

  private source(): CopilotInferenceTokenSource {
    return readTokenSource(this.deps.config());
  }

  /** True when the stored acceptance matches the current notice version. */
  riskAccepted(): boolean {
    return this.deps.globalState.get<number>(RISK_NOTICE_STATE_KEY) === RISK_NOTICE_VERSION;
  }

  /** Shows the notice unless this version was already accepted; stores acceptance. */
  async ensureRiskAccepted(): Promise<boolean> {
    if (this.riskAccepted()) return true;
    const accepted = await this.deps.confirmRisk(RISK_NOTICE_TEXT, RISK_NOTICE_ACCEPT_LABEL);
    if (!accepted) return false;
    await this.deps.globalState.update(RISK_NOTICE_STATE_KEY, RISK_NOTICE_VERSION);
    return true;
  }

  /**
   * Hands the GitHub credential to the daemon for the configured source and
   * returns the daemon's status. With `vscode`, `interactive` lets VS Code
   * show its sign-in prompt; without it the lookup is silent and no session
   * clears the daemon's credential. With `gh` the daemon reads the token.
   */
  async pushCredential(interactive: boolean): Promise<CopilotInferenceStatus> {
    const source = this.source();
    try {
      if (source === 'gh') return await this.deps.setCredential({ source: 'gh' });
      const session = await this.sessionOrSignedOut(interactive);
      if (session === undefined) return await this.deps.setCredential({ source: 'vscode', clear: true });
      return await this.deps.setCredential({
        source: 'vscode',
        token: session.accessToken,
        login: session.account.label,
      });
    } catch (error) {
      const code = rpcCode(error);
      if (code === RpcErrorCodes.AuthRequired) {
        const failure = source === 'gh' ? ghFailureCode(error) : undefined;
        const ghMessage = failure === undefined ? undefined : GH_FAILURE_MESSAGES[failure];
        if (ghMessage !== undefined) throw new CopilotRepairError(ghMessage);
        return { state: 'signed-out', source, message: error instanceof Error ? error.message : undefined } as CopilotInferenceStatus;
      }
      if (code === RpcErrorCodes.MethodNotFound) return { state: 'disabled', source };
      if (code === RpcErrorCodes.InvalidParams) throw new CopilotRepairError(MESSAGE_CREDENTIAL_REJECTED);
      throw error;
    }
  }

  /**
   * The GitHub session, or undefined when there is none. VS Code rejects an
   * interactive lookup when the user declines the consent prompt, which is the
   * same outcome as having no session.
   */
  private async sessionOrSignedOut(interactive: boolean): Promise<GithubSessionLike | undefined> {
    try {
      return await this.deps.getSession(interactive);
    } catch (error) {
      if (!interactive) throw error;
      this.log(`GitHub sign-in did not complete: ${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  }

  /**
   * Run before a Claude session starts, resumes or switches onto a Copilot
   * profile. Throws CopilotRepairError naming the repair step when the
   * session could not complete a turn.
   */
  async prepareLaunch(profile: ProviderProfile | undefined, interactive: boolean): Promise<void> {
    if (!usesCopilotTransport(profile)) return;
    await this.ensureReady(interactive);
  }

  /** The gate sequence shared by launches and the sign-in command. */
  private async ensureReady(interactive: boolean): Promise<void> {
    if (!copilotInferenceEnabled(this.deps.config())) throw new CopilotRepairError(MESSAGE_DISABLED);
    if (!this.deps.isTrusted()) throw new CopilotRepairError(MESSAGE_UNTRUSTED);
    if (!this.riskAccepted()) {
      if (!interactive || !(await this.ensureRiskAccepted())) throw new CopilotRepairError(MESSAGE_NOT_ACCEPTED);
    }
    let status = await this.pushCredential(interactive);
    const source = this.source();
    const sleep = this.deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    for (let attempt = 0; status.state === 'checking' && attempt < STATUS_POLL_ATTEMPTS; attempt += 1) {
      await sleep(STATUS_POLL_INTERVAL_MS);
      status = (await this.deps.getStatus()) ?? { state: 'disabled' };
    }
    const repair = repairMessageForStatus(status, source);
    if (repair !== undefined) throw new CopilotRepairError(repair);
  }

  /**
   * Pushes the current GitHub session silently. Called on connect and when
   * GitHub sessions change or the daemon asks for a fresh token. Does nothing
   * until the user has accepted the risk notice, so no token leaves VS Code
   * before consent.
   */
  async syncSilently(): Promise<void> {
    const config = this.deps.config();
    if (!copilotInferenceEnabled(config) || !this.deps.isTrusted() || !this.riskAccepted()) return;
    if (readTokenSource(config) !== 'vscode') return;
    try {
      await this.pushCredential(false);
    } catch (error) {
      this.log(`copilot credential sync failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Removes the daemon's credential, for when the feature is switched off or the source changes. */
  async clearCredential(): Promise<void> {
    try {
      await this.deps.setCredential({ source: 'vscode', clear: true });
    } catch (error) {
      this.log(`copilot credential clear failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Reacts to a change of the enable or token-source setting. */
  async settingsChanged(): Promise<void> {
    const config = this.deps.config();
    if (!copilotInferenceEnabled(config)) {
      await this.clearCredential();
      return;
    }
    if (readTokenSource(config) === 'vscode') {
      await this.syncSilently();
      return;
    }
    await this.clearCredential();
  }

  /** The explicit sign-in command: risk notice, then VS Code's (or gh's) sign-in, then the daemon's verdict. */
  async signIn(): Promise<string | undefined> {
    try {
      await this.ensureReady(true);
      return undefined;
    } catch (error) {
      if (error instanceof CopilotRepairError) return error.message;
      throw error;
    }
  }
}
