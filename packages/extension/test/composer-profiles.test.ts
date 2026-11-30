import { describe, expect, it } from "vitest";

import { OPENROUTER_PRESET, translateLiveModel, ZAI_PRESET, type ProviderProfile } from "@sessionplane/protocol";

import { credentialStatusForProfile } from "../src/agent-profile-picker.js";
import { buildComposerProfileOptions } from "../src/composer-profiles.js";
import type { ConfigurationReader } from "../src/preferences.js";
import type { ProfileSecretStore } from "../src/profile-secrets.js";

function config(values: Record<string, unknown> = {}): ConfigurationReader {
  return {
    get<T>(key: string): T | undefined {
      return values[key] as T | undefined;
    },
    inspect: () => undefined,
  };
}

function secretsWith(stored: Record<string, string>): ProfileSecretStore {
  return {
    get: async (key: string) => stored[key],
    store: async () => undefined,
    delete: async () => undefined,
  };
}

// Two custom profiles that coincidentally reuse the same catalog id
// ('shared-id') for two different models: custom-a's is canonically
// 'model-a', custom-b's coincidental entry is an unrelated model, and
// custom-b's *real* equivalent of 'model-a' lives under a different id.
// A preview that matches on id before checking canonical name would land on
// custom-b's unrelated model instead of its real translation.
const customA: ProviderProfile = {
  id: "custom-a",
  displayName: "Custom A",
  baseUrl: "https://a.example",
  harnesses: ["codex"],
  credentialEnvVar: "CUSTOM_A_KEY",
  catalog: [{ id: "shared-id", canonical: "model-a" }],
  primaryModel: "shared-id",
  subagentModel: "shared-id",
};

const customB: ProviderProfile = {
  id: "custom-b",
  displayName: "Custom B",
  baseUrl: "https://b.example",
  harnesses: ["codex"],
  credentialEnvVar: "CUSTOM_B_KEY",
  catalog: [
    { id: "shared-id", canonical: "unrelated-model", displayName: "Coincidental Match" },
    { id: "b-real-id", canonical: "model-a", displayName: "Real Translation" },
  ],
  primaryModel: "b-real-id",
  subagentModel: "b-real-id",
};

function customProfileDefinitions(): Record<string, unknown> {
  const { id: _customAId, ...customAFields } = customA;
  const { id: _customBId, ...customBFields } = customB;
  return { "custom-a": customAFields, "custom-b": customBFields };
}

describe("buildComposerProfileOptions", () => {
  it("lists only the profiles serving the session's agent, with an unprofiled row first", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "codex", activeProfileId: "zai", model: "glm-4.6" },
      { config: config(), secrets: secretsWith({ zai: "key" }), ambient: {} },
    );

    // ANTHROPIC_PRESET serves only claude, so it must not appear for codex.
    expect(result.profiles.map((p) => p.id)).toEqual([null, "openrouter", "zai"]);
    expect(result.profiles[0]).toEqual({ id: null, label: "CLI's own auth" });
    expect(result.currentProfileId).toBe("zai");
  });

  it("reports the unprofiled current id as null", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "claude" },
      { config: config(), secrets: secretsWith({}), ambient: {} },
    );

    expect(result.currentProfileId).toBeNull();
  });

  it("puts the configured primary profile first, ahead of picker order", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "codex" },
      {
        config: config({ "codex.primaryProfile": "zai" }),
        secrets: secretsWith({ zai: "key", openrouter: "key" }),
        ambient: {},
      },
    );

    expect(result.profiles.map((p) => p.id)).toEqual([null, "zai", "openrouter"]);
  });

  it("shows the live model directly when the target catalog already serves that id", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "codex", activeProfileId: "zai", model: "glm-4.6" },
      { config: config(), secrets: secretsWith({ zai: "key", openrouter: "key" }), ambient: {} },
    );

    const zaiOption = result.profiles.find((p) => p.id === "zai");
    expect(zaiOption?.detail).toBe(ZAI_PRESET.catalog.find((e) => e.id === "glm-4.6")?.displayName);
  });

  it("translates the live model by canonical name when the target catalog uses a different id", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "codex", activeProfileId: "zai", model: "glm-4.6" },
      { config: config(), secrets: secretsWith({ zai: "key", openrouter: "key" }), ambient: {} },
    );

    const openrouterOption = result.profiles.find((p) => p.id === "openrouter");
    const translated = OPENROUTER_PRESET.catalog.find((e) => e.id === "z-ai/glm-4.6");
    expect(openrouterOption?.detail).toBe(translated?.displayName);
  });

  it("falls back to the target's primary model when the live model has no equivalent", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "claude" },
      { config: config(), secrets: secretsWith({ openrouter: "key" }), ambient: {} },
    );

    const openrouterOption = result.profiles.find((p) => p.id === "openrouter");
    const primaryEntry = OPENROUTER_PRESET.catalog.find((e) => e.id === OPENROUTER_PRESET.primaryModel);
    expect(openrouterOption?.detail).toBe(primaryEntry?.displayName);
  });

  it("prefers canonical translation over a coincidental id match in the target catalog", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "codex", activeProfileId: "custom-a", model: "shared-id" },
      {
        config: config({ providerProfiles: customProfileDefinitions() }),
        secrets: secretsWith({ "custom-a": "key", "custom-b": "key" }),
        ambient: {},
      },
    );

    // The composer's own preview must land on custom-b's real translation of
    // 'model-a', not the unrelated model that happens to share 'shared-id'.
    const customBOption = result.profiles.find((p) => p.id === "custom-b");
    expect(customBOption?.detail).toBe("Real Translation");

    // And it must match what the daemon's actual switch (setProfile in
    // packages/daemon/src/server.ts) would land on for the same inputs,
    // since both now share translateLiveModel.
    const shared = translateLiveModel(customA, customB, "shared-id", customB.primaryModel);
    expect(shared).toEqual({ model: "b-real-id", usedLive: true });
  });

  it("marks a profile with no resolvable credential as unavailable, without prompting", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "claude" },
      { config: config(), secrets: secretsWith({}), ambient: {} },
    );

    const openrouterOption = result.profiles.find((p) => p.id === "openrouter");
    expect(openrouterOption?.unavailableReason).toBeDefined();
  });

  it("leaves unavailableReason unset when the credential is a stored secret", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "claude" },
      { config: config(), secrets: secretsWith({ openrouter: "key" }), ambient: {} },
    );

    const openrouterOption = result.profiles.find((p) => p.id === "openrouter");
    expect(openrouterOption?.unavailableReason).toBeUndefined();
  });

  it("leaves unavailableReason unset when the credential comes from the ambient environment", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "claude" },
      {
        config: config(),
        secrets: secretsWith({}),
        ambient: { [OPENROUTER_PRESET.credentialEnvVar]: "ambient-key" },
      },
    );

    const openrouterOption = result.profiles.find((p) => p.id === "openrouter");
    expect(openrouterOption?.unavailableReason).toBeUndefined();
  });

  it("leaves unavailableReason unset for a noAuth profile with no stored or ambient credential", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "codex" },
      {
        config: config({
          providerProfiles: {
            "local-proxy": {
              displayName: "Local Proxy",
              baseUrl: "http://localhost:4000",
              harnesses: ["codex"],
              noAuth: true,
              catalog: [{ id: "vendor/model", canonical: "model" }],
              primaryModel: "vendor/model",
              subagentModel: "vendor/model",
            },
          },
        }),
        secrets: secretsWith({}),
        ambient: {},
      },
    );

    const localProxyOption = result.profiles.find((p) => p.id === "local-proxy");
    expect(localProxyOption).toBeDefined();
    expect(localProxyOption?.unavailableReason).toBeUndefined();
  });

  it("reports source none for a noAuth profile whose leftover credentialEnvVar resolves in the session environment", async () => {
    const profile: ProviderProfile = {
      id: "local-proxy",
      displayName: "Local Proxy",
      baseUrl: "http://localhost:4000",
      harnesses: ["claude"],
      credentialEnvVar: "LOCAL_PROXY_KEY",
      noAuth: true,
      catalog: [{ id: "vendor/model", canonical: "model" }],
      primaryModel: "vendor/model",
      subagentModel: "vendor/model",
    };
    const status = await credentialStatusForProfile(
      profile,
      { config: config({ env: { LOCAL_PROXY_KEY: "leftover" } }), secrets: secretsWith({}), ambient: {} },
      new Set(),
    );
    expect(status.source).toBe("none");
  });
});


it("hides disabled switch targets but retains the current disabled profile's label", async () => {
  const result = await buildComposerProfileOptions(
    { provider: "codex", activeProfileId: "zai" },
    { config: config({ disabledProviderProfiles: ["zai", "openrouter"], "codex.primaryProfile": "openrouter" }), secrets: secretsWith({}), ambient: {} },
  );
  expect(result.profiles.map(profile => profile.id)).toEqual([null, "zai"]);
  expect(result.currentProfileId).toBe("zai");
  expect(result.profiles[1]?.label).toBe(ZAI_PRESET.displayName);
  expect(result.profiles[1]?.unavailableReason).toContain("disabled on this machine");
});
