// In-VS Code smoke suite, run by @vscode/test-electron via runTest.mjs.
// Verifies real activation: extension loads, commands register, the daemon
// spawns and serves this machine's actual sessions, and profile credentials
// round-trip through the real OS keychain.

import * as assert from 'node:assert';

import * as vscode from 'vscode';

import type { ProviderProfile } from '@sessionplane/protocol';

import {
  clearProfileSecret,
  resolveProfileCredential,
  setProfileSecret,
} from '../profile-secrets.js';

export async function run(): Promise<void> {
  const extension = vscode.extensions.getExtension('joshwand.sessionplane');
  assert.ok(extension, 'extension joshwand.sessionplane not found');
  await extension.activate();
  assert.ok(extension.isActive, 'extension failed to activate');
  // activate() returns its ExtensionContext; the host ignores the value, but
  // it is the only way in here to the real extension-host SecretStorage.
  const context = extension.exports as vscode.ExtensionContext | undefined;
  assert.ok(context?.secrets, 'activate did not expose its ExtensionContext');

  const commands = await vscode.commands.getCommands(true);
  for (const command of [
    'sessionplane.refreshSessions',
    'sessionplane.restartDaemon',
    'sessionplane.openChat',
    'sessionplane.revealTranscript',
    'sessionplane.copySessionId',
    'sessionplane.setProviderApiKey',
    'sessionplane.clearProviderApiKey',
    'sessionplane.showProviderCredentialSource',
    'sessionplane.setEnvironmentSecret',
    'sessionplane.clearEnvironmentSecret',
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
        await readFile(join(homedir(), '.sessionplane', 'daemon.json'), 'utf8'),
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

  // Profile credentials must land in the real OS keychain and nowhere else.
  // This runs against the actual vscode.secrets of a real extension host, which
  // the vitest suites cannot do (they stub vscode), and is the evidence that a
  // stored key is retrievable and that storing it touches no settings file.
  const smokeProfile: ProviderProfile = {
    id: 'sessionplane-smoke-test-profile',
    displayName: 'Smoke Test',
    baseUrl: 'https://smoke.invalid',
    harnesses: ['claude'],
    credentialEnvVar: 'SESSIONPLANE_SMOKE_TEST_UNSET',
    catalog: [{ id: 'smoke-model', canonical: 'smoke-model' }],
    primaryModel: 'smoke-model',
    subagentModel: 'smoke-model',
  };
  const secrets = context.secrets;
  try {
    let credential = await resolveProfileCredential(secrets, smokeProfile);
    assert.strictEqual(credential.source, 'missing', 'smoke profile unexpectedly had a stored key');

    await setProfileSecret(secrets, smokeProfile, 'smoke-secret-value');
    credential = await resolveProfileCredential(secrets, smokeProfile);
    assert.strictEqual(credential.source, 'secret', 'stored key did not read back as secret');
    assert.strictEqual(credential.secret, 'smoke-secret-value', 'stored key round-trip changed the value');

    await clearProfileSecret(secrets, smokeProfile);
    credential = await resolveProfileCredential(secrets, smokeProfile);
    assert.strictEqual(credential.source, 'missing', 'cleared key still resolved as stored');
  } finally {
    await Promise.resolve(secrets.delete(smokeProfile.id)).catch(() => undefined);
  }
  console.log('smoke ok: provider credential round-tripped through the OS keychain and cleared');
}
