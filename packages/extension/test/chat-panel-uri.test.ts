import { beforeEach, describe, expect, it } from 'vitest';

import { TabInputCustom, Uri, commands, window } from '../test/vscode-stub.js';

import { ChatPanels, chatDocumentUri, sessionIdFromChatUri } from '../src/chat-panel.js';

const SESSION_ID = '6f1c0a52-1111-4222-8333-944455556666';

describe('chat document URI helpers', () => {
  it('round-trips the session id and puts the title last', () => {
    const uri = chatDocumentUri(SESSION_ID, 'Fix the build');
    expect(uri.scheme).toBe('vsagent-session');
    expect(uri.path).toBe(`/${SESSION_ID}/Fix the build`);
    expect(sessionIdFromChatUri(uri)).toBe(SESSION_ID);
  });

  it('round-trips ids that need percent-encoding', () => {
    expect(sessionIdFromChatUri(chatDocumentUri('a/b c', 'T'))).toBe('a/b c');
  });

  it('replaces separators and control characters in the title', () => {
    const uri = chatDocumentUri(SESSION_ID, 'a/b\\c\u0000d\ne');
    expect(uri.path).toBe(`/${SESSION_ID}/a-b-c-d e`);
    expect(sessionIdFromChatUri(uri)).toBe(SESSION_ID);
  });

  it('falls back to the default title when empty or undefined', () => {
    expect(chatDocumentUri(SESSION_ID, '').path).toBe(`/${SESSION_ID}/Agent Chat`);
    expect(chatDocumentUri(SESSION_ID, undefined).path).toBe(`/${SESSION_ID}/Agent Chat`);
  });

  it('truncates long titles', () => {
    const segment = chatDocumentUri(SESSION_ID, 'x'.repeat(200)).path.split('/')[2]!;
    expect([...segment].length).toBeLessThanOrEqual(40);
  });

  it('parses the legacy suffix form', () => {
    const legacy = Uri.from({ scheme: 'vsagent-session', path: `/${encodeURIComponent(SESSION_ID)}.vsagent-session` });
    expect(sessionIdFromChatUri(legacy)).toBe(SESSION_ID);
  });
});

function harness(title: string | undefined): ChatPanels {
  const session = { sessionId: SESSION_ID, title, project: { rootPath: '/p' } };
  const client = {
    call: async (method: string): Promise<unknown> => {
      if (method === 'sessions.list') return [session];
      throw new Error(`unexpected ${method}`);
    },
  };
  const context = { asAbsolutePath: (relative: string) => `/ext/${relative}` };
  return new ChatPanels(context as never, client as never, () => undefined);
}

function openedPaths(): string[] {
  return commands.executed.filter((entry) => entry.command === 'vscode.openWith').map((entry) => (entry.args[0] as Uri).path);
}

describe('chat tab reuse', () => {
  beforeEach(() => {
    commands.executed.length = 0;
    window.tabGroups.all = [];
  });

  it('builds the URI from the daemon title when no tab exists', async () => {
    await harness('Original title').open(SESSION_ID).catch(() => undefined);
    expect(openedPaths()[0]).toBe(`/${SESSION_ID}/Original title`);
  });

  it('reuses the URI of a resolved panel after the title changes', async () => {
    const panels = harness('Renamed');
    const resolved = chatDocumentUri(SESSION_ID, 'Old title');
    (panels as unknown as { documentUris: Map<string, Uri> }).documentUris.set(SESSION_ID, resolved);
    await panels.open(SESSION_ID).catch(() => undefined);
    expect(openedPaths()).toEqual([resolved.path]);
  });

  it('reuses the URI of an unresolved restored tab, legacy or current', async () => {
    const restoredUris = [
      Uri.from({ scheme: 'vsagent-session', path: `/${SESSION_ID}.vsagent-session` }),
      chatDocumentUri(SESSION_ID, 'Stale title'),
    ];
    for (const restored of restoredUris) {
      commands.executed.length = 0;
      window.tabGroups.all = [{ tabs: [
        { input: new TabInputCustom(restored, 'other.editor') },
        { input: new TabInputCustom(restored, 'vsagent.chat') },
      ] }];
      await harness('Renamed').open(SESSION_ID).catch(() => undefined);
      expect(openedPaths()).toEqual([restored.path]);
    }
  });
});
