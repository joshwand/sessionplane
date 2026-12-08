import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COPILOT_INFERENCE_PRESET,
  COPILOT_INFERENCE_PRESET_ID,
  RpcErrorCodes,
  type CopilotInferenceStatus,
  type ProviderProfile,
} from '@sessionplane/protocol';

import {
  CopilotInferenceService,
  CopilotDaemonNotConnectedError,
  CopilotRepairError,
  MESSAGE_CREDENTIAL_REJECTED,
  MESSAGE_DAEMON_NOT_CONNECTED,
  MESSAGE_DAEMON_RESTART,
  MESSAGE_GH_FAILED,
  MESSAGE_GH_MISSING,
  MESSAGE_GH_TIMEOUT,
  MESSAGE_DISABLED,
  MESSAGE_NOT_ACCEPTED,
  MESSAGE_SIGN_IN_GH,
  MESSAGE_SIGN_IN_VSCODE,
  MESSAGE_UNTRUSTED,
  RISK_NOTICE_ACCEPT_LABEL,
  RISK_NOTICE_STATE_KEY,
  RISK_NOTICE_TEXT,
  RISK_NOTICE_VERSION,
  copilotDaemonEnv,
  copilotPresetVisible,
  missingCopilotProfileRepair,
  repairMessageForStatus,
  setWorkspaceTrustReader,
  type CopilotInferenceDeps,
} from '../src/copilot-inference.js';
import type { ConfigurationReader } from '../src/preferences.js';
import { activePresets, resolveProfilePreferences } from '../src/profile-preferences.js';
import { resolveProfileCredential } from '../src/profile-secrets.js';

function config(values: Record<string, unknown>): ConfigurationReader {
  return { get: <T>(key: string) => values[key] as T | undefined, inspect: () => undefined };
}

const available: CopilotInferenceStatus = { state: 'available', source: 'vscode', login: 'octo' };

interface Harness {
  service: CopilotInferenceService;
  deps: CopilotInferenceDeps;
  state: Map<string, unknown>;
  setCredential: ReturnType<typeof vi.fn>;
  getSession: ReturnType<typeof vi.fn>;
  confirmRisk: ReturnType<typeof vi.fn>;
  getStatus: ReturnType<typeof vi.fn>;
}

function harness(
  settings: Record<string, unknown> = { 'copilotInference.enabled': true },
  overrides: Partial<CopilotInferenceDeps> = {},
): Harness {
  const state = new Map<string, unknown>();
  const setCredential = vi.fn(async () => available);
  const getSession = vi.fn(async () => ({ accessToken: 'gho_secret', account: { label: 'octo' } }));
  const confirmRisk = vi.fn(async () => true);
  const getStatus = vi.fn(async () => available as CopilotInferenceStatus | undefined);
  const deps: CopilotInferenceDeps = {
    config: () => config(settings),
    isTrusted: () => true,
    getSession,
    globalState: {
      get: <T>(key: string) => state.get(key) as T | undefined,
      update: async (key, value) => void state.set(key, value),
    },
    confirmRisk,
    setCredential,
    getStatus,
    sleep: async () => undefined,
    ...overrides,
  };
  return { service: new CopilotInferenceService(deps), deps, state, setCredential, getSession, confirmRisk, getStatus };
}

async function failureOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(CopilotRepairError);
    return (error as Error).message;
  }
  throw new Error('expected a CopilotRepairError');
}

describe('Copilot preset visibility', () => {
  beforeEach(() => setWorkspaceTrustReader(() => true));

  it('hides the preset by default and shows it only when enabled in a trusted workspace', () => {
    const ids = (values: Record<string, unknown>) => activePresets(config(values)).map((p) => p.id);
    expect(ids({})).not.toContain('github-copilot');
    expect(ids({ 'copilotInference.enabled': false })).not.toContain('github-copilot');
    expect(ids({ 'copilotInference.enabled': true })).toContain('github-copilot');
    setWorkspaceTrustReader(() => false);
    expect(ids({ 'copilotInference.enabled': true })).not.toContain('github-copilot');
    expect(copilotPresetVisible(config({ 'copilotInference.enabled': true }))).toBe(false);
  });

  it('keeps the preset out of profile resolution unless offered, and gives it no credential lookup', async () => {
    expect(resolveProfilePreferences(config({}), 'claude').profiles.map((p) => p.id)).not.toContain('github-copilot');
    const on = resolveProfilePreferences(
      config({ 'copilotInference.enabled': true, 'claude.primaryProfile': 'github-copilot' }),
      'claude',
    );
    expect(on.primaryProfile?.displayName).toContain('(unofficial)');
    const secrets = { get: vi.fn(async () => 'should-not-be-read') };
    expect(await resolveProfileCredential(secrets as never, COPILOT_INFERENCE_PRESET, {})).toEqual({ source: 'none' });
    expect(secrets.get).not.toHaveBeenCalled();
  });

  it('selecting the preset while the feature is off reports a missing profile, not a launch', () => {
    const off = resolveProfilePreferences(config({ 'claude.primaryProfile': 'github-copilot' }), 'claude');
    expect(off.primaryProfile).toBeUndefined();
    expect(off.warnings.join(' ')).toContain("'github-copilot' does not exist");
  });
});

describe('missingCopilotProfileRepair', () => {
  beforeEach(() => setWorkspaceTrustReader(() => true));

  it('reports the disabled message when the setting is off', () => {
    expect(missingCopilotProfileRepair(COPILOT_INFERENCE_PRESET_ID, config({}))).toBe(MESSAGE_DISABLED);
    expect(
      missingCopilotProfileRepair(COPILOT_INFERENCE_PRESET_ID, config({ 'copilotInference.enabled': false })),
    ).toBe(MESSAGE_DISABLED);
  });

  it('reports the untrusted message when enabled in an untrusted workspace', () => {
    setWorkspaceTrustReader(() => false);
    expect(
      missingCopilotProfileRepair(COPILOT_INFERENCE_PRESET_ID, config({ 'copilotInference.enabled': true })),
    ).toBe(MESSAGE_UNTRUSTED);
  });

  it('stays silent for other profiles and when the preset is offered', () => {
    expect(missingCopilotProfileRepair('some-other-profile', config({}))).toBeUndefined();
    expect(
      missingCopilotProfileRepair(COPILOT_INFERENCE_PRESET_ID, config({ 'copilotInference.enabled': true })),
    ).toBeUndefined();
  });
});

describe('daemon environment', () => {
  it('sets the daemon flag only when the machine setting is on', () => {
    expect(copilotDaemonEnv(config({}))).toEqual({});
    expect(copilotDaemonEnv(config({ 'copilotInference.enabled': true }))).toEqual({ SESSIONPLANE_COPILOT_INFERENCE: '1' });
  });
});

describe('package manifest', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const props = manifest.contributes.configuration.properties;

  it('declares both settings machine-scoped with the specified defaults', () => {
    expect(props['sessionplane.copilotInference.enabled']).toMatchObject({ type: 'boolean', default: false, scope: 'machine' });
    expect(props['sessionplane.copilotInference.tokenSource']).toMatchObject({
      enum: ['vscode', 'gh'],
      default: 'vscode',
      scope: 'machine',
    });
    expect(props['sessionplane.copilotInference.enabled'].markdownDescription).toContain('own risk');
  });

  it('contributes the sign-in command', () => {
    expect(manifest.contributes.commands.map((c: { command: string }) => c.command)).toContain(
      'sessionplane.copilotInference.signIn',
    );
  });
});

describe('prepareLaunch', () => {
  it('ignores profiles that do not use the Copilot transport', async () => {
    const h = harness({});
    await h.service.prepareLaunch({ id: 'anthropic' } as ProviderProfile, true);
    expect(h.setCredential).not.toHaveBeenCalled();
    expect(h.confirmRisk).not.toHaveBeenCalled();
  });

  it('refuses when the feature is off or the workspace is untrusted, before any prompt', async () => {
    const off = harness({});
    expect(await failureOf(off.service.prepareLaunch(COPILOT_INFERENCE_PRESET, true))).toBe(MESSAGE_DISABLED);
    const untrusted = harness({ 'copilotInference.enabled': true }, { isTrusted: () => false });
    expect(await failureOf(untrusted.service.prepareLaunch(COPILOT_INFERENCE_PRESET, true))).toBe(MESSAGE_UNTRUSTED);
    expect(off.confirmRisk).not.toHaveBeenCalled();
    expect(untrusted.getSession).not.toHaveBeenCalled();
  });

  it('shows the risk notice once, stores the version, signs in and pushes the token to the daemon', async () => {
    const h = harness();
    await h.service.prepareLaunch(COPILOT_INFERENCE_PRESET, true);
    expect(h.confirmRisk).toHaveBeenCalledWith(RISK_NOTICE_TEXT, RISK_NOTICE_ACCEPT_LABEL);
    expect(RISK_NOTICE_TEXT).toMatch(/not documented/);
    expect(RISK_NOTICE_TEXT).toMatch(/credits/);
    expect(RISK_NOTICE_TEXT).toMatch(/own risk/);
    expect(h.state.get(RISK_NOTICE_STATE_KEY)).toBe(RISK_NOTICE_VERSION);
    expect(h.getSession).toHaveBeenCalledWith(true);
    expect(h.setCredential).toHaveBeenCalledWith({ source: 'vscode', token: 'gho_secret', login: 'octo' });
    await h.service.prepareLaunch(COPILOT_INFERENCE_PRESET, true);
    expect(h.confirmRisk).toHaveBeenCalledTimes(1);
  });

  it('stores nothing and signs in to nothing when the notice is declined', async () => {
    const h = harness();
    h.confirmRisk.mockResolvedValue(false);
    expect(await failureOf(h.service.prepareLaunch(COPILOT_INFERENCE_PRESET, true))).toBe(MESSAGE_NOT_ACCEPTED);
    expect(h.state.size).toBe(0);
    expect(h.getSession).not.toHaveBeenCalled();
    expect(h.setCredential).not.toHaveBeenCalled();
  });

  it('asks again when the stored notice version is older', async () => {
    const h = harness();
    h.state.set(RISK_NOTICE_STATE_KEY, RISK_NOTICE_VERSION - 1);
    await h.service.prepareLaunch(COPILOT_INFERENCE_PRESET, true);
    expect(h.confirmRisk).toHaveBeenCalledTimes(1);
  });

  it('does not prompt on a non-interactive launch (resume) when the notice is unaccepted', async () => {
    const h = harness();
    expect(await failureOf(h.service.prepareLaunch(COPILOT_INFERENCE_PRESET, false))).toBe(MESSAGE_NOT_ACCEPTED);
    expect(h.confirmRisk).not.toHaveBeenCalled();
  });

  it('uses a silent GitHub lookup on a non-interactive launch', async () => {
    const h = harness();
    h.state.set(RISK_NOTICE_STATE_KEY, RISK_NOTICE_VERSION);
    await h.service.prepareLaunch(COPILOT_INFERENCE_PRESET, false);
    expect(h.getSession).toHaveBeenCalledWith(false);
  });

  it('gives a sign-in repair message when VS Code has no GitHub session', async () => {
    const h = harness();
    h.state.set(RISK_NOTICE_STATE_KEY, RISK_NOTICE_VERSION);
    h.getSession.mockResolvedValue(undefined);
    h.setCredential.mockResolvedValue({ state: 'signed-out' });
    expect(await failureOf(h.service.prepareLaunch(COPILOT_INFERENCE_PRESET, false))).toBe(MESSAGE_SIGN_IN_VSCODE);
    expect(h.setCredential).toHaveBeenCalledWith({ source: 'vscode', clear: true });
  });

  it('names the account when it has no Copilot plan', async () => {
    const h = harness();
    h.state.set(RISK_NOTICE_STATE_KEY, RISK_NOTICE_VERSION);
    h.setCredential.mockResolvedValue({ state: 'no-copilot', login: 'octo' });
    const message = await failureOf(h.service.prepareLaunch(COPILOT_INFERENCE_PRESET, true));
    expect(message).toContain('"octo"');
    expect(message).toContain('no GitHub Copilot plan');
  });

  it('waits out a checking status and then reports the daemon verdict', async () => {
    const h = harness();
    h.state.set(RISK_NOTICE_STATE_KEY, RISK_NOTICE_VERSION);
    h.setCredential.mockResolvedValue({ state: 'checking' });
    h.getStatus.mockResolvedValueOnce({ state: 'checking' }).mockResolvedValueOnce(available);
    await h.service.prepareLaunch(COPILOT_INFERENCE_PRESET, true);
    expect(h.getStatus).toHaveBeenCalledTimes(2);
  });

  it('asks for a daemon restart when the daemon has no Copilot support', async () => {
    const h = harness();
    h.state.set(RISK_NOTICE_STATE_KEY, RISK_NOTICE_VERSION);
    h.setCredential.mockRejectedValue(Object.assign(new Error('flag off'), { code: RpcErrorCodes.MethodNotFound }));
    expect(await failureOf(h.service.prepareLaunch(COPILOT_INFERENCE_PRESET, true))).toBe(MESSAGE_DAEMON_RESTART);
  });

  it('treats a cancelled VS Code consent prompt (a rejected interactive getSession) as signed out', async () => {
    const h = harness();
    h.state.set(RISK_NOTICE_STATE_KEY, RISK_NOTICE_VERSION);
    h.getSession.mockRejectedValue(new Error('User did not consent to login.'));
    h.setCredential.mockResolvedValue({ state: 'signed-out' });
    expect(await failureOf(h.service.prepareLaunch(COPILOT_INFERENCE_PRESET, true))).toBe(MESSAGE_SIGN_IN_VSCODE);
    expect(h.setCredential).toHaveBeenCalledWith({ source: 'vscode', clear: true });
  });

  it('returns the sign-in message from signIn when the consent prompt is cancelled', async () => {
    const h = harness();
    h.state.set(RISK_NOTICE_STATE_KEY, RISK_NOTICE_VERSION);
    h.getSession.mockRejectedValue(new Error('User did not consent to login.'));
    h.setCredential.mockResolvedValue({ state: 'signed-out' });
    expect(await h.service.signIn()).toBe(MESSAGE_SIGN_IN_VSCODE);
  });

  it('keeps a silent getSession failure visible instead of reading it as signed out', async () => {
    const h = harness();
    h.state.set(RISK_NOTICE_STATE_KEY, RISK_NOTICE_VERSION);
    h.getSession.mockRejectedValue(new Error('provider crashed'));
    await expect(h.service.pushCredential(false)).rejects.toThrow('provider crashed');
  });

  it('does not call a credential validation failure a missing daemon feature', async () => {
    const h = harness();
    h.state.set(RISK_NOTICE_STATE_KEY, RISK_NOTICE_VERSION);
    h.setCredential.mockRejectedValue(Object.assign(new Error('token has whitespace'), { code: RpcErrorCodes.InvalidParams }));
    expect(await failureOf(h.service.prepareLaunch(COPILOT_INFERENCE_PRESET, true))).toBe(MESSAGE_CREDENTIAL_REJECTED);
  });

  it.each([
    ['gh-missing', MESSAGE_GH_MISSING],
    ['gh-timeout', MESSAGE_GH_TIMEOUT],
    ['gh-failed', MESSAGE_GH_FAILED],
    ['gh-not-logged-in', MESSAGE_SIGN_IN_GH],
  ])('maps the gh failure %s to its own repair step', async (ghFailure, expected) => {
    const h = harness({ 'copilotInference.enabled': true, 'copilotInference.tokenSource': 'gh' });
    h.state.set(RISK_NOTICE_STATE_KEY, RISK_NOTICE_VERSION);
    h.setCredential.mockRejectedValue(Object.assign(new Error('gh'), { code: RpcErrorCodes.AuthRequired, data: { ghFailure } }));
    expect(await failureOf(h.service.prepareLaunch(COPILOT_INFERENCE_PRESET, true))).toBe(expected);
  });

  it('shows a repair message when the daemon is not connected', async () => {
    const h = harness();
    h.state.set(RISK_NOTICE_STATE_KEY, RISK_NOTICE_VERSION);
    h.setCredential.mockRejectedValue(new CopilotDaemonNotConnectedError());
    expect(await failureOf(h.service.prepareLaunch(COPILOT_INFERENCE_PRESET, true))).toBe(MESSAGE_DAEMON_NOT_CONNECTED);
  });

  it('with the gh source, never reads a VS Code session and maps a missing gh login to its repair step', async () => {
    const h = harness({ 'copilotInference.enabled': true, 'copilotInference.tokenSource': 'gh' });
    h.state.set(RISK_NOTICE_STATE_KEY, RISK_NOTICE_VERSION);
    h.setCredential.mockRejectedValue(Object.assign(new Error('gh not logged in'), { code: RpcErrorCodes.AuthRequired }));
    expect(await failureOf(h.service.prepareLaunch(COPILOT_INFERENCE_PRESET, true))).toBe(MESSAGE_SIGN_IN_GH);
    expect(h.setCredential).toHaveBeenCalledWith({ source: 'gh' });
    expect(h.getSession).not.toHaveBeenCalled();
  });
});

describe('credential refresh', () => {
  it('pushes the session silently, and does nothing before the notice is accepted', async () => {
    const h = harness();
    await h.service.syncSilently();
    expect(h.getSession).not.toHaveBeenCalled();
    h.state.set(RISK_NOTICE_STATE_KEY, RISK_NOTICE_VERSION);
    await h.service.syncSilently();
    expect(h.getSession).toHaveBeenCalledWith(false);
    expect(h.setCredential).toHaveBeenCalledWith({ source: 'vscode', token: 'gho_secret', login: 'octo' });
  });

  it('sends a clear when the GitHub session was removed', async () => {
    const h = harness();
    h.state.set(RISK_NOTICE_STATE_KEY, RISK_NOTICE_VERSION);
    h.getSession.mockResolvedValue(undefined);
    await h.service.syncSilently();
    expect(h.setCredential).toHaveBeenCalledWith({ source: 'vscode', clear: true });
  });

  it('does nothing when disabled, untrusted or using the gh source', async () => {
    for (const h of [
      harness({}),
      harness({ 'copilotInference.enabled': true }, { isTrusted: () => false }),
      harness({ 'copilotInference.enabled': true, 'copilotInference.tokenSource': 'gh' }),
    ]) {
      h.state.set(RISK_NOTICE_STATE_KEY, RISK_NOTICE_VERSION);
      await h.service.syncSilently();
      expect(h.setCredential).not.toHaveBeenCalled();
    }
  });

  it('swallows a daemon error during a silent sync instead of failing the caller', async () => {
    const log = vi.fn();
    const h = harness({ 'copilotInference.enabled': true }, { log });
    h.state.set(RISK_NOTICE_STATE_KEY, RISK_NOTICE_VERSION);
    h.setCredential.mockRejectedValue(new Error('daemon not connected'));
    await expect(h.service.syncSilently()).resolves.toBeUndefined();
    expect(log).toHaveBeenCalled();
  });

  it('clears the daemon credential when the feature is switched off or the source moves to gh', async () => {
    const off = harness({});
    await off.service.settingsChanged();
    expect(off.setCredential).toHaveBeenCalledWith({ source: 'vscode', clear: true });
    const gh = harness({ 'copilotInference.enabled': true, 'copilotInference.tokenSource': 'gh' });
    await gh.service.settingsChanged();
    expect(gh.setCredential).toHaveBeenCalledWith({ source: 'vscode', clear: true });
  });

  it('never persists the token in global state', async () => {
    const h = harness();
    await h.service.prepareLaunch(COPILOT_INFERENCE_PRESET, true);
    expect(JSON.stringify([...h.state.entries()])).not.toContain('gho_secret');
  });
});

describe('repairMessageForStatus', () => {
  it('maps every daemon state to a repair step or none', () => {
    expect(repairMessageForStatus({ state: 'available' }, 'vscode')).toBeUndefined();
    for (const state of ['disabled', 'signed-out', 'no-copilot', 'unavailable', 'checking'] as const) {
      expect(repairMessageForStatus({ state }, 'vscode')).toEqual(expect.any(String));
    }
  });
});
