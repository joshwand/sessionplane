// TASK-31.5 AC5: picking a provider profile at session creation applies to
// that session only and must never write back to settings.json. Two prior
// audits found no `vscode.workspace.getConfiguration(...).update(...)` call
// anywhere in the profile-pick path; this asserts the absence directly
// against the same `vscode` module singleton (aliased to vscode-stub.ts)
// that the real path under test imports, so a stray write introduced later
// - here or in resolvePickedProfile - would be caught.

import { afterEach, describe, expect, it } from "vitest";

import type { ConfigurationReader } from "../src/preferences.js";
import {
  pickAgentAndProfile,
  resolvePickedProfile,
  type AgentProfilePickItem,
  type PickAgentAndProfileDeps,
} from "../src/agent-profile-picker.js";
import { resolveProfilePreferences } from "../src/profile-preferences.js";
import { workspace } from "./vscode-stub.js";

function config(values: Record<string, unknown>): ConfigurationReader {
  return {
    get<T>(key: string): T | undefined {
      return values[key] as T | undefined;
    },
    inspect: () => undefined,
  };
}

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

function deps(args: {
  config: ConfigurationReader;
  secrets: ReturnType<typeof secretStore>;
  ambient?: Record<string, string | undefined>;
  choose: (items: AgentProfilePickItem[]) => AgentProfilePickItem | undefined;
}): PickAgentAndProfileDeps {
  return {
    config: args.config,
    secrets: args.secrets,
    ambient: args.ambient,
    showQuickPick: (items) => Promise.resolve(args.choose(items)),
    showInputBox: () => Promise.resolve(undefined),
    showWarningMessage: () => undefined,
  };
}

afterEach(() => {
  workspace.configUpdates.length = 0;
});

describe("provider profile pick never writes to settings", () => {
  it("picking an explicit non-default profile, then re-resolving it for session creation, records no configuration update", async () => {
    const cfg = config({ "claude.primaryProfile": "anthropic" });
    const secrets = secretStore();
    const d = deps({
      config: cfg,
      secrets,
      ambient: { ANTHROPIC_API_KEY: "sk-ambient", OPENROUTER_API_KEY: "or-ambient" },
      choose: (items) =>
        items.find((item) => item.provider === "claude" && item.profile?.id === "openrouter"),
    });

    const picked = await pickAgentAndProfile(d);
    expect(picked?.profile?.id).toBe("openrouter");

    // Mirror what createSession does next: re-resolve the pick against the
    // (here, identical) cwd-scoped preferences before starting the session.
    const cwdPreferences = resolveProfilePreferences(cfg, "claude");
    const resolved = resolvePickedProfile(picked!, cwdPreferences);
    expect(resolved).toEqual({ ok: true, profile: expect.objectContaining({ id: "openrouter" }), model: expect.any(String) });

    expect(workspace.configUpdates).toEqual([]);
  });

  it("accepting the default row records no configuration update either", async () => {
    const cfg = config({ "claude.primaryProfile": "anthropic" });
    const secrets = secretStore();
    const d = deps({
      config: cfg,
      secrets,
      ambient: { ANTHROPIC_API_KEY: "sk-ambient" },
      choose: (items) =>
        items.find((item) => item.provider === "claude" && item.description?.includes("default")),
    });

    const picked = await pickAgentAndProfile(d);
    const resolved = resolvePickedProfile(picked!, resolveProfilePreferences(cfg, "claude"));

    expect(resolved.ok).toBe(true);
    expect(workspace.configUpdates).toEqual([]);
  });
});
