// Serves pre-edit file contents from CC's file-history backups (through the
// daemon) so tool edits can open in a native vscode.diff view.

import { basename } from 'node:path';

import * as vscode from 'vscode';

import type { DaemonClient } from './daemon-client.js';

export const FILE_HISTORY_SCHEME = 'sessionplane-fh';

/**
 * The tool item's timestamp is the assistant tool_use line; the backup is
 * written when the edit executes, so its mtime lands at or after that, with
 * this much allowance for clock skew.
 */
const EDIT_TIMESTAMP_SKEW_MS = 5_000;

export class FileHistoryContentProvider implements vscode.TextDocumentContentProvider {
  constructor(private readonly client: DaemonClient) {}

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const params = new URLSearchParams(uri.query);
    const sessionId = params.get('sessionId') ?? '';
    const filePath = params.get('path') ?? '';
    const version = Number(params.get('version'));
    const { content } = await this.client.call('fileHistory.read', {
      sessionId,
      filePath,
      version,
    });
    return content;
  }
}

function fileHistoryUri(sessionId: string, filePath: string, version: number): vscode.Uri {
  const query = new URLSearchParams({
    sessionId,
    path: filePath,
    version: String(version),
  }).toString();
  return vscode.Uri.from({ scheme: FILE_HISTORY_SCHEME, path: filePath, query });
}

/**
 * Open a vscode.diff for one session edit: the pre-edit backup on the left,
 * and on the right either the next backup (the state this edit produced, as
 * captured before the following edit) or the file as it is on disk now.
 */
export async function openFileHistoryDiff(
  client: DaemonClient,
  sessionId: string,
  filePath: string,
  timestamp: string | undefined,
): Promise<boolean> {
  const { versions } = await client.call('fileHistory.versions', { sessionId, filePath });
  if (versions.length === 0) return false;

  let before = versions[versions.length - 1]!;
  const editTime = timestamp !== undefined ? Date.parse(timestamp) : Number.NaN;
  if (!Number.isNaN(editTime)) {
    const match = versions.find(
      (v) => Date.parse(v.mtime) >= editTime - EDIT_TIMESTAMP_SKEW_MS,
    );
    if (match !== undefined) before = match;
  }
  const index = versions.findIndex((v) => v.version === before.version);
  const next = versions[index + 1];

  const beforeUri = fileHistoryUri(sessionId, filePath, before.version);
  const afterUri =
    next !== undefined ? fileHistoryUri(sessionId, filePath, next.version) : vscode.Uri.file(filePath);
  const afterLabel = next !== undefined ? `v${next.version}` : 'current';
  const title = `${basename(filePath)}: v${before.version} vs ${afterLabel}`;
  await vscode.commands.executeCommand('vscode.diff', beforeUri, afterUri, title, {
    preview: true,
  });
  return true;
}
