// Reader for CC's pre-edit backups under <claudeDir>/file-history/<sessionId>/.
// Backups are named <sha256(absolutePath) first 16 hex>@v<N> and hold the full
// file contents as they were just before the edit that created the backup.

import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

const HASH_PREFIX_LENGTH = 16;
const SESSION_ID_PATTERN = /^[0-9a-zA-Z-]+$/;

function historyDir(claudeDir: string, sessionId: string): string | undefined {
  if (!SESSION_ID_PATTERN.test(sessionId)) return undefined;
  return join(claudeDir, 'file-history', sessionId);
}

export function backupHashForPath(filePath: string): string {
  return createHash('sha256').update(filePath).digest('hex').slice(0, HASH_PREFIX_LENGTH);
}

export interface FileHistoryVersion {
  version: number;
  /** ISO timestamp of the backup file's mtime (when the edit happened). */
  mtime: string;
}

export async function listFileHistoryVersions(
  claudeDir: string,
  sessionId: string,
  filePath: string,
): Promise<FileHistoryVersion[]> {
  const dir = historyDir(claudeDir, sessionId);
  if (dir === undefined) return [];
  const prefix = `${backupHashForPath(filePath)}@v`;
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const versions: FileHistoryVersion[] = [];
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    const version = Number(name.slice(prefix.length));
    if (!Number.isInteger(version)) continue;
    try {
      const info = await stat(join(dir, name));
      versions.push({ version, mtime: info.mtime.toISOString() });
    } catch {
      // Deleted between readdir and stat; skip.
    }
  }
  versions.sort((a, b) => a.version - b.version);
  return versions;
}

export async function readFileHistoryVersion(
  claudeDir: string,
  sessionId: string,
  filePath: string,
  version: number,
): Promise<string | undefined> {
  const dir = historyDir(claudeDir, sessionId);
  if (dir === undefined || !Number.isInteger(version)) return undefined;
  const name = `${backupHashForPath(filePath)}@v${version}`;
  try {
    return await readFile(join(dir, name), 'utf8');
  } catch {
    return undefined;
  }
}
