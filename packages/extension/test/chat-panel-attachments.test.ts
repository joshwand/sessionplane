// The extension half of attachments and mentions: what the composer's send
// carries to the daemon, what the @-mention picker gets back, and what a
// capture of the editor's selection produces.

import { afterEach, describe, expect, it } from 'vitest';

import { FILE_SEARCH_LIMIT, MAX_ATTACHMENT_BYTES, RpcErrorCodes } from '@sessionplane/protocol';

import { ChatPanels } from '../src/chat-panel.js';
import { DaemonRpcError } from '../src/daemon-client.js';
// Resolved through the same alias the extension's `vscode` import uses, so
// this is the module the code under test reads its host state from.
import { window, workspace } from './vscode-stub.js';

interface RecordedCall {
  method: string;
  params: unknown;
}

interface Harness {
  panels: ChatPanels;
  calls: RecordedCall[];
  posted: Record<string, unknown>[];
  panel: unknown;
}

function harness(answer: (method: string, params: unknown) => unknown = () => ({ ok: true })): Harness {
  const calls: RecordedCall[] = [];
  const posted: Record<string, unknown>[] = [];
  const client = {
    call: async (method: string, params: unknown): Promise<unknown> => {
      calls.push({ method, params });
      return answer(method, params);
    },
  };
  const panel = {
    webview: { postMessage: (message: Record<string, unknown>) => posted.push(message) },
  };
  const panels = new ChatPanels({} as never, client as never, () => undefined);
  return { panels, calls, posted, panel };
}

/** send is private; the message router is its only caller. */
function send(
  panels: ChatPanels,
  panel: unknown,
  text: string,
  attachments?: unknown[],
): Promise<void> {
  return (
    panels as unknown as {
      send: (
        sessionId: string,
        panel: unknown,
        text: string,
        attachments?: unknown[],
      ) => Promise<void>;
    }
  ).send('s1', panel, text, attachments);
}

/** queryFiles is private; the message router is its only caller. */
function queryFiles(panels: ChatPanels, panel: unknown, query: string): Promise<void> {
  return (
    panels as unknown as {
      queryFiles: (sessionId: string, panel: unknown, query: string) => Promise<void>;
    }
  ).queryFiles('s1', panel, query);
}

/** Settings are fetched through the same host route as the composer toggle. */
function postSettings(panels: ChatPanels, panel: unknown): Promise<void> {
  return (
    panels as unknown as {
      postSettings: (sessionId: string, panel: unknown) => Promise<void>;
    }
  ).postSettings('s1', panel);
}

const IMAGE_ATTACHMENT = { kind: 'image', mediaType: 'image/png', data: 'AAAA', name: 'shot.png' };

const originalWorkspaceFolders = workspace.workspaceFolders;
const originalFindFiles = workspace.findFiles;
const originalGetConfiguration = workspace.getConfiguration;
const originalAsRelativePath = workspace.asRelativePath;
const originalActiveEditor = window.activeTextEditor;

afterEach(() => {
  workspace.workspaceFolders = originalWorkspaceFolders;
  workspace.findFiles = originalFindFiles;
  workspace.getConfiguration = originalGetConfiguration;
  workspace.asRelativePath = originalAsRelativePath;
  window.activeTextEditor = originalActiveEditor;
  window.warnings.length = 0;
});

describe('session settings forwarding', () => {
  it('preserves an inapplicable provider result for the webview', async () => {
    const { panels, posted, panel } = harness((method) => {
      if (method === 'sessions.settings') {
        return {
          cwd: '/repo',
          applicable: false,
          reason: 'Settings inspection applies to Claude sessions only.',
          entries: [],
          overrides: { model: 'gpt-5-codex', permissionMode: 'auto' },
        };
      }
      return { ok: true };
    });
    await postSettings(panels, panel);
    expect(posted).toEqual([
      {
        type: 'settings',
        cwd: '/repo',
        applicable: false,
        reason: 'Settings inspection applies to Claude sessions only.',
        entries: [],
        overrides: { model: 'gpt-5-codex', permissionMode: 'auto' },
      },
    ]);
  });
});

describe('sending a turn with attachments', () => {
  it('carries the attachments to the daemon and posts the token estimate back', async () => {
    const { panels, calls, posted, panel } = harness(() => ({
      ok: true,
      attachedTokens: { tokens: 242, partial: false },
    }));
    await send(panels, panel, 'look at this', [IMAGE_ATTACHMENT]);
    expect(calls[1]).toEqual({
      method: 'sessions.send',
      params: { sessionId: 's1', text: 'look at this', attachments: [IMAGE_ATTACHMENT] },
    });
    expect(posted).toEqual([{ type: 'attachedTokens', tokens: 242, partial: false }]);
  });

  it('passes on a partial estimate as partial', async () => {
    const { panels, posted, panel } = harness(() => ({
      ok: true,
      attachedTokens: { tokens: 12, partial: true },
    }));
    await send(panels, panel, 'and this', [{ kind: 'pdf', data: 'AAAA' }]);
    expect(posted).toEqual([{ type: 'attachedTokens', tokens: 12, partial: true }]);
  });

  it('sends a plain text turn unchanged when nothing is attached', async () => {
    const { panels, calls, posted, panel } = harness();
    await send(panels, panel, 'hello');
    expect(calls[1]?.params).toEqual({ sessionId: 's1', text: 'hello' });
    expect(posted).toEqual([]);
  });

  it('omits an empty attachment list rather than sending one', async () => {
    const { panels, calls, panel } = harness();
    await send(panels, panel, 'hello', []);
    expect(calls[1]?.params).toEqual({ sessionId: 's1', text: 'hello' });
  });

  it('repeats the daemon wording naming the attachment it refused', async () => {
    const { panels, posted, panel } = harness((method) => {
      if (method === 'sessions.send') {
        throw new DaemonRpcError(
          RpcErrorCodes.InvalidParams,
          'attachment 1: declared image/png but the payload is image/jpeg',
        );
      }
      return { ok: true };
    });
    await send(panels, panel, 'look', [IMAGE_ATTACHMENT, IMAGE_ATTACHMENT]);
    expect(posted).toEqual([
      {
        type: 'sendFailed',
        message:
          'That message was not sent. attachment 1: declared image/png but the payload is image/jpeg',
      },
    ]);
  });

  it('retries each known-unsent turn once and clears the stale resume before the next send', async () => {
    const { panels, calls, panel } = harness((method) => {
      if (method === 'sessions.send') throw new DaemonRpcError(RpcErrorCodes.NotAttached, 'no runner');
      return { ok: true };
    });
    await send(panels, panel, 'one');
    await send(panels, panel, 'two');
    expect(calls.map((call) => call.method)).toEqual([
      'sessions.resume',
      'sessions.send',
      'sessions.resume',
      'sessions.send',
      'sessions.resume',
      'sessions.send',
      'sessions.resume',
      'sessions.send',
    ]);
  });

  it('posts attachment tokens when the one automatic retry succeeds', async () => {
    let sends = 0;
    const { panels, calls, posted, panel } = harness((method) => {
      if (method === 'sessions.send') {
        sends += 1;
        if (sends === 1) throw new DaemonRpcError(RpcErrorCodes.NotAttached, 'no runner');
        return { ok: true, attachedTokens: { tokens: 242, partial: false } };
      }
      return { ok: true };
    });
    await send(panels, panel, 'look at this', [IMAGE_ATTACHMENT]);
    expect(calls.map((call) => call.method)).toEqual([
      'sessions.resume',
      'sessions.send',
      'sessions.resume',
      'sessions.send',
    ]);
    expect(posted).toEqual([{ type: 'attachedTokens', tokens: 242, partial: false }]);
  });
});

describe('answering the mention picker', () => {
  // The session runs somewhere the editor has no idea about — B48's whole
  // point — so the workspace is pointed at an unrelated folder throughout.
  const SESSION_CWD = '/repos/other/.claude/worktrees/wt-feature';

  function searchHarness(
    result: unknown,
  ): Harness & { queries: { sessionId: string; query: string }[] } {
    const queries: { sessionId: string; query: string }[] = [];
    const base = harness((method, params) => {
      if (method !== 'files.search') return { ok: true };
      queries.push(params as { sessionId: string; query: string });
      if (result instanceof Error) throw result;
      return result;
    });
    return { ...base, queries };
  }

  it('asks the daemon for the session\'s own files rather than searching the workspace', async () => {
    workspace.workspaceFolders = [{ uri: { fsPath: '/somewhere/else' } }];
    let searched = false;
    workspace.findFiles = () => {
      searched = true;
      return Promise.resolve([]);
    };
    const { panels, panel, queries } = searchHarness({
      files: [],
      truncated: false,
      limit: FILE_SEARCH_LIMIT,
    });
    await queryFiles(panels, panel, 'chat');
    expect(queries).toEqual([{ sessionId: 's1', query: 'chat' }]);
    expect(searched).toBe(false);
  });

  it('posts the paths the daemon resolved against the session cwd', async () => {
    workspace.workspaceFolders = [{ uri: { fsPath: '/somewhere/else' } }];
    const { panels, posted, panel } = searchHarness({
      files: [
        {
          path: `${SESSION_CWD}/src/chat-panel.ts`,
          relative: 'src/chat-panel.ts',
          name: 'chat-panel.ts',
        },
      ],
      truncated: false,
      limit: FILE_SEARCH_LIMIT,
    });
    await queryFiles(panels, panel, 'chat');
    expect(posted).toEqual([
      {
        type: 'fileSuggestions',
        query: 'chat',
        files: [
          {
            path: `${SESSION_CWD}/src/chat-panel.ts`,
            relative: 'src/chat-panel.ts',
            name: 'chat-panel.ts',
          },
        ],
        truncated: false,
        limit: FILE_SEARCH_LIMIT,
      },
    ]);
    // The mention the composer inserts is this `relative`, so it has to be
    // relative to the session cwd and carry nothing of the open folder.
    const [answer] = posted as { files: { relative: string }[] }[];
    expect(answer?.files[0]?.relative).toBe('src/chat-panel.ts');
  });

  it('passes on the daemon\'s truncation and limit unchanged', async () => {
    const { panels, posted, panel } = searchHarness({
      files: [{ path: `${SESSION_CWD}/a.ts`, relative: 'a.ts', name: 'a.ts' }],
      truncated: true,
      limit: 1,
    });
    await queryFiles(panels, panel, 'a');
    expect(posted[0]).toMatchObject({ truncated: true, limit: 1 });
  });

  it('says so when the daemon is too old to answer', async () => {
    const { panels, posted, panel } = searchHarness(
      new DaemonRpcError(RpcErrorCodes.MethodNotFound, 'unknown method files.search'),
    );
    await queryFiles(panels, panel, 'chat');
    expect(posted[0]).toEqual({
      type: 'fileSuggestions',
      query: 'chat',
      files: [],
      truncated: false,
      limit: FILE_SEARCH_LIMIT,
      notice:
        'This daemon does not support file mentions yet. Restart the daemon to pick up the update.',
    });
  });

  it('answers with the reason when the search itself fails', async () => {
    const { panels, posted, panel } = searchHarness(new Error('search is unavailable'));
    await queryFiles(panels, panel, 'chat');
    expect(posted[0]).toMatchObject({
      type: 'fileSuggestions',
      files: [],
      notice: "Could not search the session's files: search is unavailable",
    });
  });
});

/** A stand-in for the pieces of a TextEditor the capture reads. */
function editor(options: {
  text: string;
  scheme?: string;
  path?: string;
  lineCount?: number;
  selection?: {
    isEmpty: boolean;
    start: { line: number };
    end: { line: number; character: number };
  };
  selectedText?: string;
}): unknown {
  const path = options.path ?? '/work/src/answer.ts';
  return {
    document: {
      uri: { scheme: options.scheme ?? 'file', path, fsPath: path },
      isClosed: false,
      lineCount: options.lineCount ?? 3,
      getText: (selection?: unknown) =>
        selection === undefined ? options.text : (options.selectedText ?? options.text),
    },
    selection: options.selection ?? {
      isEmpty: true,
      start: { line: 0 },
      end: { line: 0, character: 0 },
    },
  };
}

describe('capturing the editor selection', () => {
  it('refuses when no editor has been active', () => {
    window.activeTextEditor = undefined;
    const { panels } = harness();
    expect(panels.captureSelection()).toEqual({
      ok: false,
      message: 'No file is open in an editor, so there is no selection to attach.',
    });
  });

  it('labels a selection with the workspace-relative path and its line range', () => {
    workspace.workspaceFolders = [{ uri: { fsPath: '/work' } }];
    workspace.asRelativePath = () => 'src/answer.ts';
    window.activeTextEditor = editor({
      text: 'whole file',
      selectedText: 'const answer = 42;',
      selection: { isEmpty: false, start: { line: 9 }, end: { line: 11, character: 4 } },
    });
    const { panels } = harness();
    expect(panels.captureSelection()).toEqual({
      ok: true,
      wholeFile: false,
      attachment: { kind: 'text', text: 'const answer = 42;', name: 'src/answer.ts:10-12' },
    });
  });

  it('falls back to the whole file when the selection is empty', () => {
    workspace.workspaceFolders = [{ uri: { fsPath: '/work' } }];
    workspace.asRelativePath = () => 'src/answer.ts';
    window.activeTextEditor = editor({ text: 'line one\nline two\nline three', lineCount: 3 });
    const { panels } = harness();
    expect(panels.captureSelection()).toEqual({
      ok: true,
      wholeFile: true,
      attachment: {
        kind: 'text',
        text: 'line one\nline two\nline three',
        name: 'src/answer.ts:1-3',
      },
    });
  });

  it('names an untitled buffer by its tab name rather than a path', () => {
    workspace.workspaceFolders = [{ uri: { fsPath: '/work' } }];
    window.activeTextEditor = editor({
      text: 'scratch',
      scheme: 'untitled',
      path: 'Untitled-1',
      lineCount: 1,
    });
    const { panels } = harness();
    const capture = panels.captureSelection();
    expect(capture.ok).toBe(true);
    if (!capture.ok) return;
    expect(capture.attachment.name).toBe('Untitled-1:1-1');
  });

  it('refuses an oversized file rather than truncating it', () => {
    workspace.workspaceFolders = [{ uri: { fsPath: '/work' } }];
    workspace.asRelativePath = () => 'src/huge.ts';
    window.activeTextEditor = editor({ text: 'x'.repeat(MAX_ATTACHMENT_BYTES + 1), lineCount: 1 });
    const { panels } = harness();
    const capture = panels.captureSelection();
    expect(capture.ok).toBe(false);
    if (capture.ok) return;
    expect(capture.message).toContain('over the');
  });

  it('tells the user there is nowhere to attach to when no chat is open', () => {
    window.activeTextEditor = editor({ text: 'anything' });
    const { panels } = harness();
    panels.attachSelectionToChat();
    expect(window.warnings).toEqual([
      'Open an agent chat first, then attach the selection to it.',
    ]);
  });
});

describe('Codex host capability boundary', () => {
  it('fetches the Codex command catalog and rejects stale slash sends or malformed native commands', async () => {
    const h = harness((method) => method === 'sessions.subscribe' ? {
      session: { sessionId: 's1', provider: 'codex', title: 'Codex', project: { rootPath: '/tmp' } }, items: [],
    } : method === 'commands.list' ? [] : method === 'models.list' ? { models: [] } : { ok: true });
    const internals = h.panels as unknown as {
      panels: Map<string, unknown>;
      subscribe: (id: string, panel: unknown) => Promise<void>;
      onViewMessage: (id: string, panel: unknown, message: unknown) => Promise<void>;
    };
    internals.panels.set('s1', h.panel);
    await internals.subscribe('s1', h.panel);
    expect(h.calls).toContainEqual({ method: 'commands.list', params: { projectPath: '/tmp', provider: 'codex' } });
    const before = h.calls.length;
    for (const message of [{ type: 'forkFrom', atUuid: 'u' }, { type: 'openDiff', path: 'f' }, { type: 'captureSelection' }, { type: 'send', text: '/plan' }, { type: 'send', text: '/compact!' }, { type: 'sessionCommand', command: 'compact', text: '/compact later' }]) {
      await internals.onViewMessage('s1', h.panel, message);
    }
    expect(h.calls.length).toBe(before);
    expect(h.posted.some((message) => message.type === 'sendFailed')).toBe(true);
    expect(h.posted).toContainEqual(expect.objectContaining({ type: 'commandFailed', text: '/compact later' }));
  });

  it('runs an exact compact command directly and restores its draft when the native request fails', async () => {
    const h = harness((method) => {
      if (method === 'sessions.command') throw new Error('native compact unavailable');
      return { ok: true };
    });
    const internals = h.panels as unknown as {
      codexSessions: Set<string>;
      onViewMessage: (id: string, panel: unknown, message: unknown) => Promise<void>;
    };
    internals.codexSessions.add('s1');
    await internals.onViewMessage('s1', h.panel, { type: 'sessionCommand', command: 'compact', text: ' /compact ' });
    expect(h.calls).toEqual([{ method: 'sessions.command', params: { sessionId: 's1', command: 'compact' } }]);
    expect(h.posted).toContainEqual(expect.objectContaining({ type: 'commandFailed', text: ' /compact ' }));
    expect(h.calls.some((call) => call.method === 'sessions.resume' || call.method === 'sessions.send' || call.method === 'sessions.interruptAndSend')).toBe(false);
  });

  it('acknowledges a native compact request only after the daemon accepts it', async () => {
    const h = harness(() => ({ ok: true }));
    const internals = h.panels as unknown as {
      codexSessions: Set<string>;
      onViewMessage: (id: string, panel: unknown, message: unknown) => Promise<void>;
    };
    internals.codexSessions.add('s1');
    await internals.onViewMessage('s1', h.panel, { type: 'sessionCommand', command: 'compact', text: '/compact' });
    expect(h.calls).toEqual([{ method: 'sessions.command', params: { sessionId: 's1', command: 'compact' } }]);
    expect(h.posted).toContainEqual({ type: 'commandAccepted' });
  });

  it('routes a named rename directly with its trimmed name and restores the raw draft on failure', async () => {
    const h = harness((method) => {
      if (method === 'sessions.command') throw new Error('native rename unavailable');
      return { ok: true };
    });
    const internals = h.panels as unknown as {
      codexSessions: Set<string>;
      onViewMessage: (id: string, panel: unknown, message: unknown) => Promise<void>;
    };
    internals.codexSessions.add('s1');
    const draft = ' /rename  Useful title  ';
    await internals.onViewMessage('s1', h.panel, { type: 'sessionCommand', command: 'rename', text: draft });
    expect(h.calls).toEqual([{ method: 'sessions.command', params: { sessionId: 's1', command: 'rename', name: 'Useful title' } }]);
    expect(h.posted).toContainEqual(expect.objectContaining({ type: 'commandFailed', text: draft }));
  });

  it('routes a bare rename without a name and restores the raw draft on failure', async () => {
    const h = harness((method) => {
      if (method === 'sessions.command') throw new Error('native rename unavailable');
      return { ok: true };
    });
    const internals = h.panels as unknown as {
      codexSessions: Set<string>;
      onViewMessage: (id: string, panel: unknown, message: unknown) => Promise<void>;
    };
    internals.codexSessions.add('s1');
    const draft = ' /rename   ';
    await internals.onViewMessage('s1', h.panel, { type: 'sessionCommand', command: 'rename', text: draft });
    expect(h.calls).toEqual([{ method: 'sessions.command', params: { sessionId: 's1', command: 'rename' } }]);
    expect(h.posted).toContainEqual(expect.objectContaining({ type: 'commandFailed', text: draft }));
  });
});
