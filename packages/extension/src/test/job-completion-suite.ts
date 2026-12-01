// Opt-in real Extension Host/provider acceptance harness for TASK-17.5.
// The launcher supplies a throwaway SESSIONPLANE_HOME; Claude authentication remains
// the developer's ordinary CLI authentication and this suite uses its default
// permission policy.

import * as assert from 'node:assert/strict';
import { join } from 'node:path';
import * as vscode from 'vscode';

import type { ChatItem, DetachedJob, Session, TaskNode, TaskRef } from '@sessionplane/protocol';

import { ChatPanels } from '../chat-panel.js';
import { DaemonClient } from '../daemon-client.js';

const home = process.env.SESSIONPLANE_COMPLETION_HOME;
const daemonScriptPath = process.env.SESSIONPLANE_COMPLETION_DAEMON;
const extensionRoot = process.env.SESSIONPLANE_COMPLETION_EXTENSION_ROOT;
const nodeExecutable = process.env.SESSIONPLANE_COMPLETION_NODE;
const fakeCodex = process.env.SESSIONPLANE_COMPLETION_FAKE_CODEX === '1';
const marker = 'SESSIONPLANE-COMPLETION-HARNESS-OUTPUT';

function pause(ms: number): Promise<void> { return new Promise((resolve) => setTimeout(resolve, ms)); }
async function eventually(check: () => boolean | Promise<boolean>, message: string, timeoutMs = 120_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) { if (await check()) return; await pause(250); }
  throw new Error(message);
}

export function activate(): void {}

export async function run(): Promise<void> {
  assert.ok(process.env.SESSIONPLANE_LIVE === '1' || fakeCodex, 'Refusing provider use: rerun with SESSIONPLANE_LIVE=1.');
  assert.ok(home, 'SESSIONPLANE_COMPLETION_HOME is required');
  assert.ok(daemonScriptPath, 'SESSIONPLANE_COMPLETION_DAEMON is required');
  assert.ok(extensionRoot, 'SESSIONPLANE_COMPLETION_EXTENSION_ROOT is required');
  assert.ok(nodeExecutable, 'SESSIONPLANE_COMPLETION_NODE is required');
  let panels: ChatPanels | undefined;
  const observed: ChatItem[] = [];
  let renderedCompletion = false;
  const client = new DaemonClient({
    daemonScriptPath, stateDir: home, log: (line) => console.log(`daemon-client: ${line}`),
    onEvent: (method, params) => {
      if (method === 'session.updated') panels?.routeSessionUpdate((params as { session: Session }).session);
      else if (method === 'chat.append' || method === 'chat.replace') {
        const event = params as { sessionId: string; item: ChatItem }; observed.push(event.item); panels?.routeEvent(method, event);
      } else if (method === 'chat.delta') panels?.routeDelta(params as { sessionId: string; channel: 'text' | 'thinking'; textDelta: string });
      else if (method === 'tasks.updated' || method === 'tasks.removed' || method === 'job.updated' || method === 'job.removed') {
        panels?.routeWorkEvent(method, params as { node?: TaskNode; ref?: TaskRef; job?: DetachedJob; jobId?: string; revision: string });
      }
    },
  });
  try {
    await client.connect();
    const created = await client.call('sessions.create', { cwd: process.cwd(), provider: fakeCodex ? 'codex' : 'claude', ...(fakeCodex ? {} : { model: 'haiku' }) });
    const sessionId = created.session.sessionId;
    panels = new ChatPanels({ asAbsolutePath: (path: string) => join(extensionRoot, path) } as vscode.ExtensionContext, client, (line) => console.log(`chat-panel: ${line}`));
    const harnessPanels = panels as unknown as { html(webview: vscode.Webview): string; panels: Map<string, vscode.WebviewPanel>; readyPanels: Set<string> };
    const originalHtml = harnessPanels.html.bind(panels);
    harnessPanels.html = (webview) => {
      const html = originalHtml(webview);
      const nonce = /<script type="module" nonce="([^"]+)" src=/.exec(html)?.[1];
      assert.ok(nonce, 'ChatPanels document did not include a script nonce');
      return html.replace('<script type="module"', `<script nonce="${nonce}">
        (() => { const originalAcquire = acquireVsCodeApi; let api; let reported = false;
          window.acquireVsCodeApi = () => api ??= originalAcquire();
          const report = () => { const completion = Array.from(document.querySelectorAll('.item.user')).find((node) => node.textContent?.includes('SessionPlane job completion result') && node.textContent.includes(${JSON.stringify(marker)}));
            const answered = ${fakeCodex ? 'true' : `completion && Array.from(document.querySelectorAll('.item.assistant')).some((node) => node.textContent?.trim() && (completion.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING))`};
            if (!reported && completion && answered) { reported = true; window.acquireVsCodeApi().postMessage({ type: 'completionHarnessRendered' }); } };
          new MutationObserver(report).observe(document.body, { childList: true, subtree: true, characterData: true }); report(); })();
      </script><script type="module"`);
    };
    await panels.open(sessionId);
    await eventually(() => vscode.window.tabGroups.all.some((group) => group.tabs.some((tab) => tab.input instanceof vscode.TabInputCustom && tab.input.viewType === 'sessionplane.chat' && tab.label === 'Agent Chat')), 'ChatPanels did not open a visible Agent Chat editor');
    await eventually(() => harnessPanels.readyPanels.has(sessionId), 'ChatPanels webview did not complete its ready handshake');
    const panel = harnessPanels.panels.get(sessionId); assert.ok(panel, 'ChatPanels did not retain the opened webview');
    panel.webview.onDidReceiveMessage((message: unknown) => { if ((message as { type?: string })?.type === 'completionHarnessRendered') renderedCompletion = true; });
    if (!fakeCodex) {
      await client.call('sessions.send', { sessionId, text: 'Reply with exactly READY.' });
      await eventually(async () => (await client.call('sessions.subscribe', { sessionId })).session.status === 'idle', 'seed turn did not become idle');
    }
    const observedBeforeCompletion = observed.length;
    const spawned = await client.call('jobs.spawn', { kind: 'shell', label: 'completion acceptance', cwd: process.cwd(), deliverOnExit: true, provenance: { sessionId }, command: { executable: nodeExecutable, args: ['-e', `process.stdout.write(${JSON.stringify(`${marker}\n`)});`] } });
    const jobId = spawned.job.jobId;
    await eventually(async () => (await client.call('jobs.get', { jobId })).job.completion?.state === 'delivered', 'terminal completion was not delivered');
    const completionIndex = () => observed.findIndex((item, index) => index >= observedBeforeCompletion && item.kind === 'user' && item.text.includes('SessionPlane job completion result') && item.text.includes(marker));
    await eventually(() => completionIndex() >= 0, 'completion message was not appended to the visible chat feed');
    if (!fakeCodex) await eventually(() => observed.slice(completionIndex() + 1).some((item) => item.kind === 'assistant-text' && item.text.trim().length > 0), 'provider did not respond to the visible completion message');
    await eventually(() => renderedCompletion, 'ChatPanels webview did not render the completion message and provider response');
    console.log(fakeCodex
      ? `PASS: fake-provider visible ChatPanels completion delivery (${sessionId}, ${jobId}); fake Codex emits no assistant response.`
      : `PASS: visible ChatPanels completion delivery and provider response (${sessionId}, ${jobId})`);
  } finally { panels?.disposeAll(); client.dispose(); }
}
