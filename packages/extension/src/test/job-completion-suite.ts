// Opt-in real Extension Host/provider acceptance harness for TASK-17.5.
// The launcher supplies a throwaway VSAGENT_HOME; Claude authentication remains
// the developer's ordinary CLI authentication and this suite uses its default
// permission policy.

import * as assert from 'node:assert/strict';
import { join } from 'node:path';
import * as vscode from 'vscode';

import type { ChatItem, DetachedJob, Session, TaskNode, TaskRef } from '@vsagent/protocol';

import { ChatPanels } from '../chat-panel.js';
import { DaemonClient } from '../daemon-client.js';

const home = process.env.VSAGENT_COMPLETION_HOME;
const daemonScriptPath = process.env.VSAGENT_COMPLETION_DAEMON;
const extensionRoot = process.env.VSAGENT_COMPLETION_EXTENSION_ROOT;
const nodeExecutable = process.env.VSAGENT_COMPLETION_NODE;
const marker = 'VSAGENT-COMPLETION-HARNESS-OUTPUT';
const acknowledgement = 'VSAGENT-COMPLETION-ACK';

function pause(ms: number): Promise<void> { return new Promise((resolve) => setTimeout(resolve, ms)); }
async function eventually(check: () => boolean | Promise<boolean>, message: string, timeoutMs = 120_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) { if (await check()) return; await pause(250); }
  throw new Error(message);
}

export function activate(): void {}

export async function run(): Promise<void> {
  assert.equal(process.env.VSAGENT_LIVE, '1', 'Refusing provider use: rerun with VSAGENT_LIVE=1.');
  assert.ok(home, 'VSAGENT_COMPLETION_HOME is required');
  assert.ok(daemonScriptPath, 'VSAGENT_COMPLETION_DAEMON is required');
  assert.ok(extensionRoot, 'VSAGENT_COMPLETION_EXTENSION_ROOT is required');
  assert.ok(nodeExecutable, 'VSAGENT_COMPLETION_NODE is required');
  let panels: ChatPanels | undefined;
  const observed: ChatItem[] = [];
  let renderedCompletion = false;
  const client = new DaemonClient({
    daemonScriptPath, vsagentDir: home, log: (line) => console.log(`daemon-client: ${line}`),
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
    const created = await client.call('sessions.create', { cwd: process.cwd(), provider: 'claude', model: 'haiku' });
    const sessionId = created.session.sessionId;
    panels = new ChatPanels({ asAbsolutePath: (path: string) => join(extensionRoot, path) } as vscode.ExtensionContext, client, (line) => console.log(`chat-panel: ${line}`));
    const harnessPanels = panels as unknown as { html(webview: vscode.Webview): string; panels: Map<string, vscode.WebviewPanel>; readyPanels: Set<string> };
    const originalHtml = harnessPanels.html.bind(panels);
    harnessPanels.html = (webview) => originalHtml(webview).replace('</body>', `<script>
      const report = () => { const text = document.body.innerText;
        if (text.includes('VSAgent job completion result') && text.includes(${JSON.stringify(marker)}) && text.includes(${JSON.stringify(acknowledgement)})) acquireVsCodeApi().postMessage({ type: 'completionHarnessRendered' }); };
      new MutationObserver(report).observe(document.body, { childList: true, subtree: true, characterData: true }); report();
    </script></body>`);
    await panels.open(sessionId);
    await eventually(() => vscode.window.tabGroups.all.some((group) => group.tabs.some((tab) => tab.input instanceof vscode.TabInputCustom && tab.input.viewType === 'vsagent.chat' && tab.label === 'Agent Chat')), 'ChatPanels did not open a visible Agent Chat editor');
    await eventually(() => harnessPanels.readyPanels.has(sessionId), 'ChatPanels webview did not complete its ready handshake');
    const panel = harnessPanels.panels.get(sessionId); assert.ok(panel, 'ChatPanels did not retain the opened webview');
    panel.webview.onDidReceiveMessage((message: unknown) => { if ((message as { type?: string })?.type === 'completionHarnessRendered') renderedCompletion = true; });
    await client.call('sessions.send', { sessionId, text: `Reply with exactly READY. For the next user message containing ${marker}, reply with exactly ${acknowledgement}.` });
    await eventually(async () => (await client.call('sessions.subscribe', { sessionId })).session.status === 'idle', 'seed turn did not become idle');
    const observedBeforeCompletion = observed.length;
    const spawned = await client.call('jobs.spawn', { kind: 'shell', label: 'completion acceptance', cwd: process.cwd(), deliverOnExit: true, provenance: { sessionId }, command: { executable: nodeExecutable, args: ['-e', `process.stdout.write(${JSON.stringify(`${marker}\n`)});`] } });
    const jobId = spawned.job.jobId;
    await eventually(async () => (await client.call('jobs.get', { jobId })).job.completion?.state === 'delivered', 'terminal completion was not delivered');
    await eventually(() => observed.slice(observedBeforeCompletion).some((item) => item.kind === 'user' && item.text.includes('VSAgent job completion result') && item.text.includes(marker)), 'completion message was not appended to the visible chat feed');
    await eventually(() => observed.slice(observedBeforeCompletion).some((item) => item.kind === 'assistant-text' && item.text.includes(acknowledgement)), 'provider did not respond to the visible completion message');
    await eventually(() => renderedCompletion, 'ChatPanels webview did not render the completion message and provider response');
    console.log(`PASS: visible ChatPanels completion delivery and provider response (${sessionId}, ${jobId})`);
  } finally { panels?.disposeAll(); client.dispose(); }
}
