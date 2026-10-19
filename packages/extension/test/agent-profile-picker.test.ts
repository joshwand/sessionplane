// The combined agent-and-profile pick at session creation (TASK-31.5):
// default-row acceptance, an explicit non-default profile, the unprofiled
// "CLI's own auth" row, and the missing-credential prompt.

import { describe, expect, it } from "vitest";

import type { ConfigurationReader } from "../src/preferences.js";
import {
  pickAgentAndProfile,
  resolvePickedProfile,
  resolveConfiguredSessionPick,
  type AgentProfilePickItem,
  type PickAgentAndProfileDeps,
} from "../src/agent-profile-picker.js";
import { resolveProfilePreferences } from "../src/profile-preferences.js";
import { environmentSecretKey } from "../src/environment-settings.js";

function config(values: Record<string, unknown>): ConfigurationReader {
  return {
    get<T>(key: string): T | undefined {
      return values[key] as T | undefined;
    },
    inspect: () => undefined,
  };
}

/** An in-memory SecretStorage stand-in, recording every value stored. */
function secretStore(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    stored: store,
    get: (key: string) => Promise.resolve(store.get(key)),
    store: (key: string, value: string) => {
      store.set(key, value);
      return Promise.resolve();
    },
    delete: (key: string) => {
      store.delete(key);
      return Promise.resolve();
    },
  };
}

/** Builds deps around a quick-pick chooser and an optional input-box answer. */
function deps(args: {
  config: ConfigurationReader;
  secrets: ReturnType<typeof secretStore>;
  ambient?: Record<string, string | undefined>;
  choose: (items: AgentProfilePickItem[]) => AgentProfilePickItem | undefined;
  inputBoxAnswers?: (string | undefined)[];
}): PickAgentAndProfileDeps & { offered: AgentProfilePickItem[][]; warnings: string[] } {
  const offered: AgentProfilePickItem[][] = [];
  const warnings: string[] = [];
  const answers = [...(args.inputBoxAnswers ?? [])];
  return {
    config: args.config,
    secrets: args.secrets,
    ambient: args.ambient,
    offered,
    warnings,
    showQuickPick: (items) => {
      offered.push(items);
      return Promise.resolve(args.choose(items));
    },
    showInputBox: () => Promise.resolve(answers.shift()),
    showWarningMessage: (message) => warnings.push(message),
  };
}

const NO_SETTINGS = config({});

describe("pickAgentAndProfile", () => {
  it("accepting the default row resolves to the settings-configured primary and its model", async () => {
    const cfg = config({ "claude.primaryProfile": "anthropic" });
    const secrets = secretStore();
    const d = deps({
      config: cfg,
      secrets,
      ambient: { ANTHROPIC_API_KEY: "sk-ambient" },
      choose: (items) =>
        items.find((item) => item.provider === "claude" && item.description?.includes("default")),
    });

    const result = await pickAgentAndProfile(d);

    expect(result).toEqual({ provider: "claude", profile: expect.objectContaining({ id: "anthropic" }), model: "claude-opus-5" });
    expect(d.warnings).toEqual([]);
  });

  it("picking an explicit non-default profile returns that profile and its model", async () => {
    const cfg = config({ "claude.primaryProfile": "anthropic" });
    const secrets = secretStore();
    const d = deps({
      config: cfg,
      secrets,
      ambient: { ANTHROPIC_API_KEY: "sk-ambient", OPENROUTER_API_KEY: "or-ambient" },
      choose: (items) =>
        items.find((item) => item.provider === "claude" && item.profile?.id === "openrouter"),
    });

    const result = await pickAgentAndProfile(d);

    expect(result?.provider).toBe("claude");
    expect(result?.profile?.id).toBe("openrouter");
    expect(result?.model).toBe("anthropic/claude-opus-5");
  });

  it("picking the CLI's-own-auth row returns no profile and no model", async () => {
    const secrets = secretStore();
    const d = deps({
      config: NO_SETTINGS,
      secrets,
      choose: (items) => items.find((item) => item.provider === "codex" && item.profile === undefined),
    });

    const result = await pickAgentAndProfile(d);

    expect(result).toEqual({ provider: "codex" });
  });

  it.each(["claude", "codex"] as const)("puts %s's configured primary first, then CLI auth and other profiles", async (provider) => {
    const cfg = config({ [`${provider}.primaryProfile`]: "zai" });
    const d = deps({ config: cfg, secrets: secretStore(), choose: () => undefined });

    await pickAgentAndProfile(d);

    const rows = d.offered[0]!.filter((item) => item.provider === provider);
    expect(rows[0]).toMatchObject({ provider, profile: { id: "zai" } });
    expect(rows[0]!.description).toContain("default");
    expect(rows[1]).toMatchObject({ label: "CLI's own auth", provider });
    expect(rows[1]!.profile).toBeUndefined();
    expect(rows.slice(2).every((item) => item.profile !== undefined && item.profile.id !== "zai")).toBe(true);
    expect(rows.filter((item) => item.profile?.id === "zai")).toHaveLength(1);
    expect(d.offered[0]!.filter((item) => item.kind !== undefined).map((item) => item.label)).toEqual(["Claude Code", "Codex CLI"]);
  });

  it.each([
    ["claude", ""], ["codex", ""],
    ["claude", "missing-profile"], ["codex", "missing-profile"],
    ["claude", "zai"], ["codex", "zai"],
  ] as const)("keeps CLI first for %s when primary '%s' is empty, missing or disabled", async (provider, primary) => {
    const d = deps({
      config: config({ [`${provider}.primaryProfile`]: primary, disabledProviderProfiles: ["zai"] }),
      secrets: secretStore(),
      choose: (items) => items.find((item) => item.provider === provider),
    });

    expect(await pickAgentAndProfile(d)).toEqual({ provider });
    const rows = d.offered[0]!.filter((item) => item.provider === provider);
    expect(rows[0]).toMatchObject({ label: "CLI's own auth", provider });
    expect(rows.some((item) => item.profile?.id === "zai")).toBe(false);
  });

  it("selecting a profile with no stored key and no ambient variable prompts, stores the key, and returns the profile", async () => {
    const secrets = secretStore();
    const d = deps({
      config: NO_SETTINGS,
      secrets,
      // No ambient ANTHROPIC_API_KEY: the anthropic row starts out unkeyed.
      choose: (items) => items.find((item) => item.provider === "claude" && item.profile?.id === "anthropic"),
      inputBoxAnswers: ["sk-typed-in"],
    });

    const result = await pickAgentAndProfile(d);

    expect(result?.profile?.id).toBe("anthropic");
    expect(secrets.stored.get("anthropic")).toBe("sk-typed-in");
  });

  it("does not prompt when cwd-scoped envSecrets supplies the selected profile credential", async () => {
    const cfg = config({
      "claude.primaryProfile": "openrouter",
      envSecrets: { OPENROUTER_API_KEY: "project-openrouter-key" },
    });
    const secrets = secretStore({ [environmentSecretKey("project-openrouter-key")]: "secret-value" });
    const d = deps({
      config: cfg,
      secrets,
      choose: (items) => items.find((item) => item.provider === "claude" && item.profile?.id === "openrouter"),
      // If the picker asks anyway, cancel it. The result below then proves the
      // configured secret avoided the prompt rather than merely accepting it.
      inputBoxAnswers: [undefined],
    });

    await expect(pickAgentAndProfile(d)).resolves.toMatchObject({ profile: { id: "openrouter" } });
    expect(secrets.stored.get("openrouter")).toBeUndefined();
  });

  it("cancelling the missing-credential prompt returns to the pick instead of resolving", async () => {
    const secrets = secretStore();
    let quickPickCalls = 0;
    const d = deps({
      config: NO_SETTINGS,
      secrets,
      choose: (items) => {
        quickPickCalls += 1;
        if (quickPickCalls === 1) {
          return items.find((item) => item.provider === "claude" && item.profile?.id === "anthropic");
        }
        // Second time around, back at the pick: give up on the session.
        return undefined;
      },
      inputBoxAnswers: [undefined],
    });

    const result = await pickAgentAndProfile(d);

    expect(result).toBeUndefined();
    expect(quickPickCalls).toBe(2);
    expect(secrets.stored.size).toBe(0);
  });

  it("marks each row's model, the default row, and a missing key, and separates agents", () => {
    // Exercised indirectly through the offered items captured by a run.
    const cfg = config({ "codex.primaryProfile": "zai" });
    const secrets = secretStore();
    const d = deps({
      config: cfg,
      secrets,
      ambient: { ZAI_API_KEY: "zai-ambient" },
      choose: () => undefined,
    });
    return pickAgentAndProfile(d).then(() => {
      const items = d.offered[0]!;
      const zaiRow = items.find((item) => item.provider === "codex" && item.profile?.id === "zai");
      expect(zaiRow?.description).toContain("default");
      expect(zaiRow?.description).toContain("glm-4.6");
      const anthropicRow = items.find((item) => item.provider === "claude" && item.profile?.id === "anthropic");
      expect(anthropicRow?.description).toContain("no key stored");
      const separators = items.filter((item) => item.provider === undefined && item.profile === undefined && item.kind !== undefined);
      expect(separators.length).toBe(2);
    });
  });
});

// The picker at extension.ts's createSession runs before the session's cwd
// is known, so its rows are built from unscoped settings. In a multi-root
// workspace, a folder can override a non-primary profile's definition
// (base URL, credential env var, model catalog) via folder-scoped
// providerProfiles settings; explicitly picking that profile must re-resolve
// against the cwd-scoped preferences rather than the picker's stale object
// (TASK-31.5 follow-up defect).
describe("resolvePickedProfile", () => {
  it("re-resolves an explicitly picked non-default profile against cwd-scoped folder overrides", async () => {
    const unscopedConfig = config({ "claude.primaryProfile": "anthropic" });
    const secrets = secretStore();
    const d = deps({
      config: unscopedConfig,
      secrets,
      ambient: { ANTHROPIC_API_KEY: "sk-ambient", OPENROUTER_API_KEY: "or-ambient" },
      choose: (items) =>
        items.find((item) => item.provider === "claude" && item.profile?.id === "openrouter"),
    });
    const picked = await pickAgentAndProfile(d);
    expect(picked?.profile?.id).toBe("openrouter");
    // The picker's stale object reflects the unscoped (unfolder-overridden)
    // definition.
    expect(picked?.profile?.baseUrl).not.toBe("https://folder-override.example/v1");

    // The folder this session's cwd falls in overrides openrouter's baseUrl
    // and credential env var.
    const cwdScopedConfig = config({
      "claude.primaryProfile": "anthropic",
      providerProfiles: {
        openrouter: {
          baseUrl: "https://folder-override.example/v1",
          credentialEnvVar: "FOLDER_OPENROUTER_KEY",
        },
      },
    });
    const cwdScopedPrefs = resolveProfilePreferences(cwdScopedConfig, "claude");

    const resolved = resolvePickedProfile(picked!, cwdScopedPrefs);

    expect(resolved.ok).toBe(true);
    if (!resolved.ok) throw new Error("expected ok result");
    expect(resolved.profile?.id).toBe("openrouter");
    expect(resolved.profile?.baseUrl).toBe("https://folder-override.example/v1");
    expect(resolved.profile?.credentialEnvVar).toBe("FOLDER_OPENROUTER_KEY");
  });

  it("fails legibly, without falling back to a wrong profile, when the picked id is not in the cwd-scoped set", async () => {
    // "acme" is a custom profile defined at, say, user scope, so the picker
    // (built from the unscoped, merged config) offers it.
    const acmeDefinition = {
      displayName: "Acme",
      baseUrl: "https://acme.example/v1",
      harnesses: ["claude"],
      credentialEnvVar: "ACME_API_KEY",
      catalog: [{ id: "acme-large", canonical: "acme-large" }],
      primaryModel: "acme-large",
      subagentModel: "acme-large",
    };
    const unscopedConfig = config({ providerProfiles: { acme: acmeDefinition } });
    const secrets = secretStore();
    const d = deps({
      config: unscopedConfig,
      secrets,
      ambient: { ACME_API_KEY: "acme-ambient" },
      choose: (items) => items.find((item) => item.provider === "claude" && item.profile?.id === "acme"),
    });
    const picked = await pickAgentAndProfile(d);
    expect(picked?.profile?.id).toBe("acme");

    // The folder this session's cwd falls in has its own providerProfiles
    // setting that does not define "acme" at all, so it is absent from the
    // cwd-scoped resolution -- VS Code folder-level object settings replace
    // rather than merge with the higher scope that defined it.
    const cwdScopedConfig = config({});
    const cwdScopedPrefs = resolveProfilePreferences(cwdScopedConfig, "claude");
    expect(cwdScopedPrefs.profiles.some((p) => p.id === "acme")).toBe(false);

    const resolved = resolvePickedProfile(picked!, cwdScopedPrefs);

    expect(resolved.ok).toBe(false);
    if (resolved.ok) throw new Error("expected a failure result");
    expect(resolved.error).toContain("acme");
    expect(resolved.error).toContain("not available");
  });

  it("still reproduces prior behaviour for the accepted default row", () => {
    const cfg = config({ "claude.primaryProfile": "anthropic" });
    const prefs = resolveProfilePreferences(cfg, "claude");
    const resolved = resolvePickedProfile(
      { provider: "claude", profile: prefs.primaryProfile, model: prefs.model },
      prefs,
    );
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) throw new Error("expected ok result");
    expect(resolved.profile?.id).toBe("anthropic");
    expect(resolved.model).toBe(prefs.model);
  });

  it("passes through the unprofiled CLI's-own-auth pick unchanged", () => {
    const prefs = resolveProfilePreferences(NO_SETTINGS, "codex");
    const resolved = resolvePickedProfile({ provider: "codex" }, prefs);
    expect(resolved).toEqual({ ok: true });
  });
});


describe("disabled profile selections", () => {
  it("hides a disabled primary while permitting an explicit CLI choice", async () => {
    const d = deps({
      config: config({ disabledProviderProfiles: ["zai"], "claude.primaryProfile": "zai" }),
      secrets: secretStore(),
      choose: items => items.find(item => item.provider === "claude" && item.profile === undefined),
    });
    const result = await pickAgentAndProfile(d);
    expect(result).toEqual({ provider: "claude" });
    expect(d.offered[0]!.some(item => item.profile?.id === "zai")).toBe(false);
    expect(d.warnings.join(" ")).toContain("disabled on this machine");
  });

  it("rejects disabled stale/default selections instead of turning them into CLI auth", () => {
    const prior = resolveProfilePreferences(config({ "claude.primaryProfile": "zai" }), "claude");
    const current = resolveProfilePreferences(config({ "claude.primaryProfile": "zai", disabledProviderProfiles: ["zai"] }), "claude");
    const result = resolvePickedProfile({ provider: "claude", profile: prior.primaryProfile! }, current);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("Re-enable");
    expect(resolvePickedProfile({ provider: "claude" }, current)).toEqual({ ok: true });
  });

  it("rejects a forged disabled row before prompting for credentials", async () => {
    const prior = resolveProfilePreferences(config({ "claude.primaryProfile": "zai" }), "claude");
    let attempts = 0;
    const d = deps({
      config: config({ disabledProviderProfiles: ["zai"] }),
      secrets: secretStore(),
      choose: () => attempts++ === 0 ? { label: "Forged", provider: "claude", profile: prior.primaryProfile! } : undefined,
    });
    d.showInputBox = async () => { throw new Error("must not ask for a key"); };
    expect(await pickAgentAndProfile(d)).toBeUndefined();
    expect(d.warnings.join(" ")).toContain("disabled on this machine");
  });
});


describe("ordinary New Session uses configured defaults", () => {
  it.each(["claude", "codex"] as const)("offers only agents and automatically uses %s's default and configured model", async (provider) => {
    const d = deps({
      config: config({ [`${provider}.primaryProfile`]: "zai", providerProfiles: { zai: { primaryModel: "custom-model", catalog: [{ id: "custom-model", canonical: "custom-model" }] } } }),
      secrets: secretStore({ zai: "saved-key" }),
      choose: (items) => items.find((item) => item.provider === provider),
    });
    const result = await pickAgentAndProfile(d, "default");
    expect(d.offered[0]!.map((item) => item.label)).toEqual(["Claude Code", "Codex CLI"]);
    expect(d.offered[0]!.every((item) => item.profile === undefined)).toBe(true);
    expect(result).toMatchObject({ provider, profile: { id: "zai" }, model: "custom-model" });
  });

  it.each(["claude", "codex"] as const)("uses %s CLI auth and CLI model when no primary is configured", async (provider) => {
    const d = deps({ config: config({ [`${provider}.defaultModel`]: "manual-cli-model" }), secrets: secretStore(), choose: items => items.find(item => item.provider === provider) });
    expect(await pickAgentAndProfile(d, "default")).toEqual({ provider, model: "manual-cli-model" });
  });

  it.each(["missing", "disabled", "incompatible"] as const)("refuses a %s configured primary instead of launching CLI auth", async (kind) => {
    const primary = kind === "missing" ? "gone" : "zai";
    const d = deps({ config: config({ "claude.primaryProfile": primary, ...(kind === "disabled" ? { disabledProviderProfiles: [primary] } : {}), ...(kind === "incompatible" ? { providerProfiles: { zai: { harnesses: ["codex"] } } } : {}) }), secrets: secretStore(), choose: items => items[0] });
    expect(await pickAgentAndProfile(d, "default")).toBeUndefined();
    expect(d.warnings.join(" ")).toMatch(/disabled|unavailable/);
  });

  it("prompts for the configured default's missing credential and returns to agent selection on cancel", async () => {
    let attempts = 0;
    const d = deps({ config: config({ "claude.primaryProfile": "zai" }), secrets: secretStore(), ambient: {}, choose: items => attempts++ === 0 ? items[0] : undefined, inputBoxAnswers: [undefined] });
    expect(await pickAgentAndProfile(d, "default")).toBeUndefined();
    expect(d.offered).toHaveLength(2);
    expect(d.offered.every(items => items.length === 2)).toBe(true);
  });

  it("stores the configured default's typed key before returning it", async () => {
    const secrets = secretStore();
    const d = deps({ config: config({ "claude.primaryProfile": "zai" }), secrets, ambient: {}, choose: items => items[0], inputBoxAnswers: ["typed-key"] });
    expect(await pickAgentAndProfile(d, "default")).toMatchObject({ profile: { id: "zai" } });
    expect(secrets.stored.get("zai")).toBe("typed-key");
  });

  it("keeps explicit CLI authentication available despite a configured default", async () => {
    const d = deps({ config: config({ "claude.primaryProfile": "zai" }), secrets: secretStore(), choose: items => items.find(item => item.provider === "claude" && item.profile === undefined) });
    expect(await pickAgentAndProfile(d, "explicit")).toEqual({ provider: "claude" });
    expect(d.offered[0]!.length).toBeGreaterThan(2);
  });

  it("rejects default changes or deletion after selection and re-resolves unchanged profile definitions", () => {
    const previous = resolveProfilePreferences(config({ "claude.primaryProfile": "zai" }), "claude");
    const picked = { provider: "claude" as const, profile: previous.primaryProfile! };
    expect(resolveConfiguredSessionPick(picked, config({}))).toMatchObject({ ok: false });
    expect(resolveConfiguredSessionPick(picked, config({ "claude.primaryProfile": "gone" }))).toMatchObject({ ok: false });
    expect(resolveConfiguredSessionPick(picked, config({ "claude.primaryProfile": "zai", disabledProviderProfiles: ["zai"] }))).toMatchObject({ ok: false });
    expect(resolveConfiguredSessionPick(picked, config({ "claude.primaryProfile": "zai", providerProfiles: { zai: { baseUrl: "https://updated.test" } } }))).toMatchObject({ ok: true, profile: { id: "zai", baseUrl: "https://updated.test" } });
  });
});
