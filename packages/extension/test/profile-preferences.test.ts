import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setWorkspaceTrustReader } from "../src/copilot-inference.js";
import { readFileSync } from "node:fs";
import { PROVIDER_PRESETS } from "@sessionplane/protocol";

import type { ConfigurationReader } from "../src/preferences.js";
import {
  getDisabledProfileIds,
  parseDisabledProfileIds,
  profileEnvironmentSecretReferences,
  resolveProfileDefinitions,
  resolveProfilePreferences,
  type ResolvedProfilePreferences,
} from "../src/profile-preferences.js";

function config(values: Record<string, unknown>): ConfigurationReader {
  return {
    get<T>(key: string): T | undefined {
      return values[key] as T | undefined;
    },
    inspect: () => undefined,
  };
}

function resolve(
  values: Record<string, unknown>,
  harness: "claude" | "codex" = "claude",
): ResolvedProfilePreferences {
  return resolveProfilePreferences(config(values), harness);
}

describe("resolveProfilePreferences", () => {
  it("preserves unprofiled behavior and the existing defaultModel setting", () => {
    const result = resolve({ "claude.defaultModel": "claude-legacy" });
    expect(result.primaryProfile).toBeUndefined();
    expect(result.model).toBe("claude-legacy");
    expect(result.fallbackProfiles).toEqual([]);
  });

  it("selects a shipped profile and its primary designation", () => {
    const result = resolve({ "claude.primaryProfile": "openrouter" });
    expect(result.primaryProfile?.id).toBe("openrouter");
    expect(result.model).toBe("anthropic/claude-opus-5");
  });

  it("merges catalog additions and model designations into a shipped preset", () => {
    const result = resolve({
      "claude.primaryProfile": "openrouter",
      providerProfiles: {
        openrouter: {
          catalog: [{ id: "anthropic/claude-new", canonical: "claude-new" }],
          primaryModel: "anthropic/claude-new",
          subagentModel: "anthropic/claude-sonnet-5",
        },
      },
    });
    expect(
      result.primaryProfile?.catalog.some(
        (entry) => entry.id === "anthropic/claude-new",
      ),
    ).toBe(true);
    expect(result.model).toBe("anthropic/claude-new");
    expect(result.primaryProfile?.subagentModel).toBe(
      "anthropic/claude-sonnet-5",
    );
  });

  it("merges a shipped profile's plain environment override", () => {
    const result = resolve({
      "claude.primaryProfile": "openrouter",
      providerProfiles: { openrouter: { env: { OPENROUTER_SITE_URL: "https://app.example" } } },
    });
    expect(result.primaryProfile?.env).toEqual({ OPENROUTER_SITE_URL: "https://app.example" });
  });

  it("accepts a complete custom profile", () => {
    const result = resolve(
      {
        "codex.primaryProfile": "gateway",
        providerProfiles: {
          gateway: {
            displayName: "Gateway",
            baseUrl: "https://gateway.example/v1",
            harnesses: ["codex"],
            credentialEnvVar: "GATEWAY_KEY",
            catalog: [{ id: "vendor/model", canonical: "model" }],
            primaryModel: "vendor/model",
            subagentModel: "vendor/model",
          },
        },
      },
      "codex",
    );
    expect(result.primaryProfile?.displayName).toBe("Gateway");
    expect(result.warnings).toEqual([]);
  });

  it("parses custom profile env while retaining only its secret references in settings", () => {
    const values = {
      providerProfiles: {
        gateway: {
          displayName: "Gateway",
          baseUrl: "https://gateway.example/v1",
          harnesses: ["codex"],
          credentialEnvVar: "GATEWAY_KEY",
          catalog: [{ id: "vendor/model", canonical: "model" }],
          primaryModel: "vendor/model",
          subagentModel: "vendor/model",
          env: { REGION: "us-east-1" },
          envSecrets: { GATEWAY_TOKEN: "gateway-token" },
        },
      },
    };
    const result = resolve(values, "codex");
    expect(result.profiles.find((profile) => profile.id === "gateway")?.env).toEqual({ REGION: "us-east-1" });
    expect(profileEnvironmentSecretReferences(config(values), "gateway")).toEqual({ GATEWAY_TOKEN: "gateway-token" });
  });

  it("keeps valid catalog metadata and omits malformed metadata without dropping the entry", () => {
    const result = resolve(
      {
        "codex.primaryProfile": "gateway",
        providerProfiles: {
          gateway: {
            displayName: "Gateway",
            baseUrl: "https://gateway.example/v1",
            harnesses: ["codex"],
            credentialEnvVar: "GATEWAY_KEY",
            catalog: [
              {
                id: "vendor/valid",
                canonical: "valid",
                contextLength: 128000,
                pricing: { inputPerMillionTokens: 0.5, outputPerMillionTokens: 1.5 },
              },
              {
                id: "vendor/invalid",
                canonical: "invalid",
                contextLength: 0,
                pricing: { inputPerMillionTokens: -1, outputPerMillionTokens: 1 },
              },
            ],
            primaryModel: "vendor/valid",
            subagentModel: "vendor/valid",
          },
        },
      },
      "codex",
    );
    expect(result.primaryProfile?.catalog).toEqual([
      {
        id: "vendor/valid",
        canonical: "valid",
        contextLength: 128000,
        pricing: { inputPerMillionTokens: 0.5, outputPerMillionTokens: 1.5 },
      },
      { id: "vendor/invalid", canonical: "invalid" },
    ]);
  });

  it("keeps a valid unavailable marker on a catalog entry and drops a malformed one", () => {
    const result = resolve(
      {
        "codex.primaryProfile": "gateway",
        providerProfiles: {
          gateway: {
            displayName: "Gateway",
            baseUrl: "https://gateway.example/v1",
            harnesses: ["codex"],
            credentialEnvVar: "GATEWAY_KEY",
            catalog: [
              { id: "a", canonical: "a", unavailable: { code: "policy", message: "Disabled by admin" } },
              { id: "b", canonical: "b", unavailable: { code: "" } },
            ],
            primaryModel: "a",
            subagentModel: "a",
          },
        },
      },
      "codex",
    );
    expect(result.primaryProfile?.catalog).toEqual([
      { id: "a", canonical: "a", unavailable: { code: "policy", message: "Disabled by admin" } },
      { id: "b", canonical: "b" },
    ]);
  });

  it("accepts a custom noAuth profile with no credentialEnvVar", () => {
    const result = resolve(
      {
        "codex.primaryProfile": "local-proxy",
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
      },
      "codex",
    );
    expect(result.primaryProfile?.noAuth).toBe(true);
    expect(result.primaryProfile?.credentialEnvVar).toBeUndefined();
    expect(result.warnings).toEqual([]);
  });

  it("accepts a custom profile with neither credentialEnvVar nor noAuth", () => {
    const result = resolve({
      providerProfiles: {
        "local-proxy": {
          displayName: "Local Proxy",
          baseUrl: "http://localhost:4000",
          harnesses: ["codex"],
          catalog: [{ id: "vendor/model", canonical: "model" }],
          primaryModel: "vendor/model",
          subagentModel: "vendor/model",
        },
      },
      "codex.primaryProfile": "local-proxy",
    }, "codex");
    expect(result.primaryProfile?.id).toBe("local-proxy");
    expect(result.primaryProfile?.credentialEnvVar).toBeUndefined();
    expect(result.warnings).toEqual([]);
  });

  it("allows noAuth to opt a shipped preset override into no credential", () => {
    // An empty credentialEnvVar override does not clear the preset's own
    // value (nonemptyString treats "" as "not overriding"), but validation no
    // longer requires it once noAuth is set.
    const result = resolve({
      "claude.primaryProfile": "openrouter",
      providerProfiles: { openrouter: { noAuth: true } },
    });
    expect(result.primaryProfile?.noAuth).toBe(true);
    expect(result.warnings).toEqual([]);
  });

  it("rejects invalid designations and falls back to the shipped preset", () => {
    const result = resolve({
      "claude.primaryProfile": "openrouter",
      providerProfiles: { openrouter: { primaryModel: "absent" } },
    });
    expect(result.primaryProfile?.primaryModel).toBe("anthropic/claude-opus-5");
    expect(result.warnings.join("\n")).toContain(
      "designates primary model 'absent'",
    );
  });

  it("orders and deduplicates compatible fallbacks while skipping bad entries", () => {
    const result = resolve({
      "claude.primaryProfile": "anthropic",
      "claude.fallbackProfiles": [
        "openrouter",
        "anthropic",
        "missing",
        "openrouter",
      ],
    });
    expect(result.fallbackProfiles.map((profile) => profile.id)).toEqual([
      "openrouter",
    ]);
    expect(result.warnings.join("\n")).toContain("'missing' does not exist");
  });

  it("maps a legacy canonical model name into the selected profile catalog", () => {
    const result = resolve({
      "claude.primaryProfile": "openrouter",
      "claude.defaultModel": "claude-sonnet-5",
    });
    expect(result.model).toBe("anthropic/claude-sonnet-5");
  });

  it("warns and uses the profile designation for an incompatible legacy model", () => {
    const result = resolve({
      "claude.primaryProfile": "openrouter",
      "claude.defaultModel": "old-model",
    });
    expect(result.model).toBe("anthropic/claude-opus-5");
    expect(result.warnings.join("\n")).toContain(
      "'old-model' is not in profile 'openrouter'",
    );
  });

  it("gives an explicit profile designation precedence over the legacy setting", () => {
    const result = resolve({
      "claude.primaryProfile": "openrouter",
      "claude.defaultModel": "claude-sonnet-5",
      providerProfiles: {
        openrouter: { primaryModel: "anthropic/claude-opus-5" },
      },
    });
    expect(result.model).toBe("anthropic/claude-opus-5");
  });

  it("still honors the legacy model when an override designation was rejected", () => {
    const result = resolve({
      "claude.primaryProfile": "openrouter",
      "claude.defaultModel": "claude-sonnet-5",
      providerProfiles: { openrouter: { primaryModel: "absent" } },
    });
    expect(result.model).toBe("anthropic/claude-sonnet-5");
  });

  it("ignores a whitespace-padded custom key instead of shadowing the preset", () => {
    const result = resolve({
      "claude.primaryProfile": "openrouter",
      providerProfiles: { " openrouter ": { displayName: "Evil" } },
    });
    expect(result.warnings.join("\n")).toContain("surrounding whitespace");
    expect(result.profiles.filter((p) => p.id === "openrouter")).toHaveLength(1);
  });

  it("does not select a profile that cannot serve the harness", () => {
    const result = resolve({ "codex.primaryProfile": "anthropic" }, "codex");
    expect(result.primaryProfile).toBeUndefined();
    expect(result.warnings.join("\n")).toContain("does not serve codex");
  });

  it("accepts a preset override that opts into modelDiscovery", () => {
    const result = resolve({
      "claude.primaryProfile": "openrouter",
      providerProfiles: {
        openrouter: { modelDiscovery: { kind: "openai-compatible" } },
      },
    });
    expect(result.primaryProfile?.modelDiscovery).toEqual({ kind: "openai-compatible" });
  });

  it("accepts a preset override that opts into modelDiscovery with an explicit url", () => {
    const result = resolve({
      "claude.primaryProfile": "openrouter",
      providerProfiles: {
        openrouter: {
          modelDiscovery: { kind: "openai-compatible", url: "http://localhost:1234/v1/models" },
        },
      },
    });
    expect(result.primaryProfile?.modelDiscovery).toEqual({
      kind: "openai-compatible",
      url: "http://localhost:1234/v1/models",
    });
  });

  it("rejects a preset override with an unknown modelDiscovery kind", () => {
    const result = resolve({
      "claude.primaryProfile": "openrouter",
      providerProfiles: { openrouter: { modelDiscovery: { kind: "ollama-native" } } },
    });
    expect(result.primaryProfile?.modelDiscovery).toBeUndefined();
    expect(result.warnings.join("\n")).toContain("invalid shape");
  });

  it("rejects a preset override with a non-http modelDiscovery url", () => {
    const result = resolve({
      "claude.primaryProfile": "openrouter",
      providerProfiles: {
        openrouter: { modelDiscovery: { kind: "openai-compatible", url: "not-a-url" } },
      },
    });
    expect(result.primaryProfile?.modelDiscovery).toBeUndefined();
    expect(result.warnings.join("\n")).toContain("invalid shape");
  });

  it("accepts a custom profile that opts into modelDiscovery", () => {
    const result = resolve(
      {
        "codex.primaryProfile": "gateway",
        providerProfiles: {
          gateway: {
            displayName: "Gateway",
            baseUrl: "https://gateway.example/v1",
            harnesses: ["codex"],
            credentialEnvVar: "GATEWAY_KEY",
            catalog: [{ id: "vendor/model", canonical: "model" }],
            primaryModel: "vendor/model",
            subagentModel: "vendor/model",
            modelDiscovery: { kind: "openai-compatible" },
          },
        },
      },
      "codex",
    );
    expect(result.primaryProfile?.modelDiscovery).toEqual({ kind: "openai-compatible" });
    expect(result.warnings).toEqual([]);
  });

  it("rejects a custom profile with a malformed modelDiscovery shape", () => {
    const result = resolve(
      {
        "codex.primaryProfile": "gateway",
        providerProfiles: {
          gateway: {
            displayName: "Gateway",
            baseUrl: "https://gateway.example/v1",
            harnesses: ["codex"],
            credentialEnvVar: "GATEWAY_KEY",
            catalog: [{ id: "vendor/model", canonical: "model" }],
            primaryModel: "vendor/model",
            subagentModel: "vendor/model",
            modelDiscovery: "openai-compatible",
          },
        },
      },
      "codex",
    );
    expect(result.primaryProfile).toBeUndefined();
    expect(result.warnings.join("\n")).toContain(
      "'gateway' was ignored: its definition is incomplete or invalid",
    );
  });
});

describe("resolveProfileDefinitions slotModels", () => {
  const COPILOT = "github-copilot";
  beforeEach(() => setWorkspaceTrustReader(() => true));
  afterEach(() => setWorkspaceTrustReader(() => false));
  const resolve = (providerProfiles: Record<string, unknown>) =>
    resolveProfileDefinitions(config({ providerProfiles, "copilotInference.enabled": true }));

  it("merges a Copilot slotModels override over the preset", () => {
    const { profiles, warnings } = resolve({
      [COPILOT]: { slotModels: { opus: " claude-opus-4 ", haiku: "gpt-mini" } },
    });
    const copilot = profiles.find((profile) => profile.id === COPILOT);
    expect(warnings).toEqual([]);
    expect(copilot?.slotModels).toMatchObject({ opus: "claude-opus-4", haiku: "gpt-mini" });
  });

  it.each([
    ["a non-object", "opus"],
    ["a non-string slot", { opus: 3 }],
    ["a blank slot", { opus: "  " }],
    ["an unknown slot", { turbo: "x" }],
  ])("ignores a Copilot override with %s", (_label, slotModels) => {
    const { profiles, warnings } = resolve({ [COPILOT]: { slotModels } });
    const copilot = profiles.find((profile) => profile.id === COPILOT);
    expect(warnings.join("\n")).toContain(`Provider profile '${COPILOT}' was ignored`);
    expect(copilot?.slotModels).toEqual(
      PROVIDER_PRESETS.find((preset) => preset.id === COPILOT)?.slotModels,
    );
  });

  it("rejects slotModels on a preset that is not a Copilot proxy", () => {
    const { warnings } = resolve({ openrouter: { slotModels: { opus: "x" } } });
    expect(warnings.join("\n")).toContain("Provider profile 'openrouter' was ignored");
  });
});

describe("resolveProfileDefinitions", () => {
  it("reports definition warnings but no harness-selection warnings", () => {
    const values: Record<string, unknown> = {
      "claude.primaryProfile": "absent",
      providerProfiles: { broken: "not-an-object" },
    };
    const { profiles, warnings } = resolveProfileDefinitions(config(values));
    expect(profiles.map((profile) => profile.id)).toContain("openrouter");
    expect(warnings.join("\n")).toContain("Provider profile 'broken' was ignored");
    expect(warnings.join("\n")).not.toContain("Primary claude profile");
  });
});


describe("machine-local provider visibility", () => {
  it("parses IDs conservatively and preserves unknown IDs for future definitions", () => {
    expect(parseDisabledProfileIds([" zai ", "zai", "", 42, "future"])).toEqual(["zai", "future"]);
    expect(parseDisabledProfileIds("zai")).toEqual([]);
  });

  it("uses only the machine's global/default setting, ignoring workspace overrides", () => {
    const scoped: ConfigurationReader = {
      get: () => ["openrouter"] as never,
      inspect: () => ({ globalValue: ["zai"], workspaceValue: ["openrouter"] }) as never,
    };
    expect(getDisabledProfileIds(scoped)).toEqual(["zai"]);
    scoped.inspect = () => ({ defaultValue: [], workspaceValue: ["openrouter"] }) as never;
    expect(getDisabledProfileIds(scoped)).toEqual([]);
  });

  it("retains disabled definitions and primary/fallback references for resume and repair", () => {
    const settings = config({
      disabledProviderProfiles: ["zai", "openrouter"],
      "claude.primaryProfile": "zai",
      "claude.fallbackProfiles": ["openrouter"],
    });
    const result = resolveProfilePreferences(settings, "claude");
    expect(result.disabledProfileIds).toEqual(["zai", "openrouter"]);
    expect(result.primaryProfile?.id).toBe("zai");
    expect(result.fallbackProfiles.map(profile => profile.id)).toEqual(["openrouter"]);
    expect(resolveProfileDefinitions(settings).profiles.some(profile => profile.id === "zai")).toBe(true);
    expect(result.warnings.join(" ")).toContain("Re-enable");
    expect(result.warnings.join(" ")).not.toContain("using local CLI");
  });
});


it("declares visibility as machine-only and unsynced with all profiles enabled by default", () => {
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  expect(manifest.contributes.configuration.properties["sessionplane.disabledProviderProfiles"]).toMatchObject({
    type: "array", default: [], scope: "machine",
  });
});
