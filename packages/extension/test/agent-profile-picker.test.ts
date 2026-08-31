// The combined agent-and-profile pick at session creation (TASK-31.5):
// default-row acceptance, an explicit non-default profile, the unprofiled
// "CLI's own auth" row, and the missing-credential prompt.

import { describe, expect, it } from "vitest";

import type { ConfigurationReader } from "../src/preferences.js";
import {
  pickAgentAndProfile,
  type AgentProfilePickItem,
  type PickAgentAndProfileDeps,
} from "../src/agent-profile-picker.js";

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
