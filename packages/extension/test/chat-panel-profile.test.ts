import { describe, expect, it } from "vitest";

import { OPENROUTER_PRESET } from "@sessionplane/protocol";

import { ChatPanels } from "../src/chat-panel.js";

describe("ChatPanels provider profile wiring", () => {
  it("resends the profile and stored secret when a cold session resumes", async () => {
    const calls: { method: string; params: unknown }[] = [];
    const resolvedCwds: (string | undefined)[] = [];
    const client = {
      call: async (method: string, params: unknown) => {
        calls.push({ method, params });
        return { ok: true };
      },
    };
    const panels = new ChatPanels(
      {} as never,
      client as never,
      () => undefined,
      {
        resolve: async (_sessionId, cwd) => {
          resolvedCwds.push(cwd);
          return {
          profile: OPENROUTER_PRESET,
          profileSecret: "stored-secret",
          env: { PROJECT_REGION: "us-east-1" },
        };
        },
      },
    );
    (panels as unknown as { sessionRoots: Map<string, string> }).sessionRoots.set("session-1", "/workspace/project");

    await (
      panels as unknown as { ensureResumed(sessionId: string): Promise<void> }
    ).ensureResumed("session-1");

    expect(calls).toEqual([
      {
        method: "sessions.resume",
        params: {
          sessionId: "session-1",
          profile: OPENROUTER_PRESET,
          profileSecret: "stored-secret",
          env: { PROJECT_REGION: "us-east-1" },
        },
      },
    ]);
    expect(resolvedCwds).toEqual(["/workspace/project"]);
  });

  it("populates the model picker from the active profile catalog", async () => {
    const daemonCalls: string[] = [];
    const posted: unknown[] = [];
    const client = {
      call: async (method: string) => {
        daemonCalls.push(method);
        return { models: [] };
      },
    };
    const panels = new ChatPanels(
      {} as never,
      client as never,
      () => undefined,
      {
        resolve: async () => ({ profile: OPENROUTER_PRESET }),
        credentialTrusted: () => true,
      },
    );
    const panel = {
      webview: {
        postMessage: async (message: unknown) => posted.push(message),
      },
    };
    (panels as unknown as { panels: Map<string, unknown> }).panels.set("session-1", panel);

    await (
      panels as unknown as {
        postModels(sessionId: string, panel: unknown): Promise<void>;
      }
    ).postModels("session-1", panel);

    expect(daemonCalls.filter((method) => method !== "daemon.status")).toEqual(["models.discover"]);
    expect(posted).toEqual([
      {
        type: "models",
        models: OPENROUTER_PRESET.catalog.map((entry) => ({
          value: entry.id,
          displayName: entry.displayName ?? entry.id,
          description: entry.canonical,
        })),
      },
    ]);
  });

  it("keeps the daemon model list for an unprofiled session", async () => {
    const posted: unknown[] = [];
    const calls: { method: string; params: unknown }[] = [];
    const models = [{ value: "local-model", displayName: "Local Model" }];
    const client = {
      call: async (method: string, params: unknown) => {
        calls.push({ method, params });
        return { models };
      },
    };
    const panels = new ChatPanels(
      {} as never,
      client as never,
      () => undefined,
      {
        resolve: async () => ({ env: { PROJECT_REGION: "us-east-1" } }),
      },
    );
    const panel = {
      webview: {
        postMessage: async (message: unknown) => posted.push(message),
      },
    };

    (panels as unknown as { panels: Map<string, unknown> }).panels.set("session-1", panel);
    await (
      panels as unknown as {
        postModels(sessionId: string, panel: unknown): Promise<void>;
      }
    ).postModels("session-1", panel);

    expect(posted).toEqual([{ type: "models", models }]);
    expect(calls.filter((call) => call.method !== "daemon.status")).toEqual([{ method: "models.list", params: { sessionId: "session-1" } }]);
  });
});
