// In-VS Code smoke suite, run by @vscode/test-electron via runTest.mjs.
// Verifies real activation: extension loads, commands register, the daemon
// spawns and serves this machine's actual sessions.

import * as assert from 'node:assert';

import * as vscode from 'vscode';

export async function run(): Promise<void> {
  const extension = vscode.extensions.getExtension('joshwand.vsagent');
  assert.ok(extension, 'extension joshwand.vsagent not found');
  await extension.activate();
  assert.ok(extension.isActive, 'extension failed to activate');

  const commands = await vscode.commands.getCommands(true);
  for (const command of [
    'vsagent.refreshSessions',
    'vsagent.openChat',
    'vsagent.revealTranscript',
    'vsagent.copySessionId',
  ]) {
    assert.ok(commands.includes(command), `command ${command} missing`);
  }

  // Give the daemon spawn-or-connect a moment, then verify it is reachable
  // and serving sessions by reading its info file and hitting the WS.
  const { readFile } = await import('node:fs/promises');
  const { homedir } = await import('node:os');
  const { join } = await import('node:path');

  let info: { port: number; token: string } | undefined;
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && info === undefined) {
    try {
      info = JSON.parse(
        await readFile(join(homedir(), '.vsagent', 'daemon.json'), 'utf8'),
      ) as { port: number; token: string };
      const health = await fetch(`http://127.0.0.1:${info.port}/healthz`);
      if (!health.ok) info = undefined;
    } catch {
      info = undefined;
    }
    if (info === undefined) await new Promise((r) => setTimeout(r, 500));
  }
  assert.ok(info, 'daemon did not start');

  const { WebSocket } = await import('ws');
  const socket = new WebSocket(`ws://127.0.0.1:${info.port}/rpc?token=${info.token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', () => resolve());
    socket.once('error', reject);
  });
  const sessions = await new Promise<unknown[]>((resolve, reject) => {
    socket.on('message', (data) => {
      const message = JSON.parse(String(data)) as { id?: number; result?: unknown[] };
      if (message.id === 1) resolve(message.result ?? []);
    });
    socket.send(
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'sessions.list', params: {} }),
    );
    setTimeout(() => reject(new Error('sessions.list timeout')), 20_000);
  });
  socket.close();
  assert.ok(sessions.length > 0, 'daemon returned no sessions');
  console.log(`smoke ok: extension active, daemon serving ${sessions.length} sessions`);
}
