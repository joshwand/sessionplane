// B15 wiring: routePermissionRequest's toast for a hidden panel goes through
// presentPermissionNotification rather than a bare Allow/Deny. For an
// AskUserQuestion request the toast must carry the question's own option
// labels, and choosing one must reach permissions.respond with the
// updatedInput answers map intact — a bug here silently reinstates B15.

import { afterEach, describe, expect, it } from 'vitest';

import { window } from './vscode-stub.js';

import { ChatPanels } from '../src/chat-panel.js';

interface RecordedCall {
  method: string;
  params: unknown;
}

function harness(press: (message: string, items: string[]) => string | undefined): {
  panels: ChatPanels;
  calls: RecordedCall[];
  opened: string[];
} {
  const calls: RecordedCall[] = [];
  const opened: string[] = [];
  const client = {
    call: async (method: string, params: unknown): Promise<unknown> => {
      calls.push({ method, params });
      return { ok: true };
    },
  };
  window.showInformationMessage = ((message: string, ...items: string[]) =>
    Promise.resolve(press(message, items))) as typeof window.showInformationMessage;
  const panels = new ChatPanels({} as never, client as never, () => undefined);
  // Stub out open(): it stands up a real WebviewPanel, which needs more of
  // the vscode API than this test doubles. Only whether it was reached
  // matters here — routing there is presentPermissionNotification's job,
  // covered directly in permission-notification.test.ts.
  (panels as unknown as { open: (sessionId: string) => void }).open = (sessionId: string) => {
    opened.push(sessionId);
  };
  return { panels, calls, opened };
}

const originalShow = window.showInformationMessage;

afterEach(() => {
  window.showInformationMessage = originalShow;
  window.state.focused = true;
});

const ASK_USER_QUESTION_INPUT = {
  questions: [
    {
      question: 'Which database?',
      header: 'Storage',
      multiSelect: false,
      options: [
        { label: 'Postgres', description: 'Relational' },
        { label: 'SQLite', description: 'Embedded' },
      ],
    },
  ],
};

describe('routePermissionRequest toast (no panel, or panel hidden)', () => {
  it('offers the question its own option labels, not Allow/Deny', async () => {
    let seenItems: string[] = [];
    const { panels, calls } = harness((_message, items) => {
      seenItems = items;
      return undefined;
    });
    panels.routePermissionRequest({
      sessionId: 's1',
      requestId: 'r1',
      toolName: 'AskUserQuestion',
      input: ASK_USER_QUESTION_INPUT,
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(seenItems).toEqual(['Postgres', 'SQLite', 'Open Chat']);
    expect(calls).toEqual([]);
  });

  it('answers with updatedInput carrying the answers map when an option is chosen', async () => {
    const { panels, calls } = harness((_message, items) => items[1]);
    panels.routePermissionRequest({
      sessionId: 's1',
      requestId: 'r1',
      toolName: 'AskUserQuestion',
      input: ASK_USER_QUESTION_INPUT,
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toEqual([
      {
        method: 'permissions.respond',
        params: {
          sessionId: 's1',
          requestId: 'r1',
          behavior: 'allow',
          updatedInput: {
            questions: ASK_USER_QUESTION_INPUT.questions,
            answers: { 'Which database?': 'SQLite' },
          },
        },
      },
    ]);
  });

  it('still allows and denies an ordinary tool', async () => {
    const { panels, calls } = harness(() => 'Allow');
    panels.routePermissionRequest({
      sessionId: 's1',
      requestId: 'r1',
      toolName: 'Bash',
      input: { command: 'ls' },
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toEqual([
      {
        method: 'permissions.respond',
        params: { sessionId: 's1', requestId: 'r1', behavior: 'allow' },
      },
    ]);
  });

  it('opens the chat panel when routed there instead of answering', async () => {
    const { panels, calls, opened } = harness(() => 'Open Chat');
    panels.routePermissionRequest({
      sessionId: 's1',
      requestId: 'r1',
      toolName: 'Bash',
      input: {},
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toEqual([]);
    expect(opened).toEqual(['s1']);
  });

  it('does not queue a toast in an unfocused VS Code window', async () => {
    let shown = false;
    const { panels } = harness(() => {
      shown = true;
      return undefined;
    });
    window.state.focused = false;
    panels.routePermissionRequest({
      sessionId: 's1',
      requestId: 'r1',
      toolName: 'Bash',
      input: { command: 'ls' },
    });
    await Promise.resolve();
    expect(shown).toBe(false);
  });

  it('makes a pending local toast inert when another window answers', async () => {
    let choose: ((choice: string | undefined) => void) | undefined;
    const calls: RecordedCall[] = [];
    window.showInformationMessage = ((_message: string, ..._items: string[]) =>
      new Promise((resolve) => { choose = resolve; })) as typeof window.showInformationMessage;
    const panels = new ChatPanels({} as never, {
      call: async (method: string, params: unknown): Promise<unknown> => {
        calls.push({ method, params });
        return { ok: true };
      },
    } as never, () => undefined);
    panels.routePermissionRequest({ sessionId: 's1', requestId: 'r1', toolName: 'Bash', input: {} });
    await Promise.resolve();
    panels.routePermissionResolved({ sessionId: 's1', requestId: 'r1' });
    choose?.('Allow');
    await Promise.resolve();
    expect(calls).toEqual([]);
  });
});

describe('permission mode changes', () => {
  it('reports a rejected Auto change with its mode so the view can roll back', async () => {
    const posted: unknown[] = [];
    const calls: RecordedCall[] = [];
    const panels = new ChatPanels({} as never, { call: async (method: string, params: unknown) => {
      calls.push({ method, params });
      if (method === 'sessions.setPermissionMode') throw new Error('unsupported reviewer');
      return { ok: true };
    } } as never, () => {});
    const panel = { webview: { postMessage: (message: unknown) => posted.push(message) } };
    await (panels as unknown as { onViewMessage: (id: string, panel: unknown, message: unknown) => Promise<void> }).onViewMessage('s1', panel, { type: 'setPermissionMode', mode: 'auto' });
    expect(calls.find((call) => call.method === 'sessions.setPermissionMode')).toEqual({ method: 'sessions.setPermissionMode', params: { sessionId: 's1', mode: 'auto' } });
    expect(posted).toEqual([{ type: 'permissionModeFailed', mode: 'auto', message: 'Could not set permission mode: Error: unsupported reviewer' }]);
  });
});
