import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';

import { isWithinProjectOrHome } from './resolve-paths.js';

const DIRECTORY_ICON = '$(folder)';
const FILE_ICON = '$(file)';
const DIRECTORY_SUFFIX = '/';

interface EntryItem extends vscode.QuickPickItem {
  name: string;
  entryPath: string;
  isDirectory: boolean;
}

export interface DirectoryPickOptions {
  /** Session root; with home, bounds which directories may be listed. */
  root: string;
  /** Opens a picked file. */
  openFile: (path: string) => Promise<void>;
  /** Home directory override for tests. */
  homeDir?: string;
}

const byName = (a: EntryItem, b: EntryItem): number => a.name.localeCompare(b.name, undefined, { numeric: true });

/** Lists a directory's entries, subdirectories first, each group sorted by name. Unreadable entries are skipped. */
async function listEntries(dir: string): Promise<EntryItem[]> {
  const names = await fs.readdir(dir);
  const items = await Promise.all(
    names.map(async (name): Promise<EntryItem | undefined> => {
      const entryPath = join(dir, name);
      try {
        const isDirectory = (await fs.stat(entryPath)).isDirectory();
        const label = isDirectory ? `${DIRECTORY_ICON} ${name}${DIRECTORY_SUFFIX}` : `${FILE_ICON} ${name}`;
        return { label, name, entryPath, isDirectory };
      } catch {
        return undefined;
      }
    }),
  );
  const entries = items.filter((item): item is EntryItem => item !== undefined);
  return [...entries.filter((e) => e.isDirectory).sort(byName), ...entries.filter((e) => !e.isDirectory).sort(byName)];
}

/** True when `path` is an existing directory. */
export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await fs.stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Shows a quick-pick of the directory's entries. A picked file is opened; a picked
 * subdirectory is shown in turn. A directory whose real path is outside the session
 * root and the home directory is refused with a warning.
 */
export async function pickFromDirectory(dir: string, options: DirectoryPickOptions): Promise<void> {
  if (!(await isWithinProjectOrHome(options.root, dir, options.homeDir))) {
    void vscode.window.showWarningMessage(`Not listing ${dir}: it is outside the session directory and home.`);
    return;
  }
  let entries: EntryItem[];
  try {
    entries = await listEntries(dir);
  } catch (error) {
    void vscode.window.showWarningMessage(`Could not list ${dir}: ${String(error)}`);
    return;
  }
  const picked = (await vscode.window.showQuickPick(entries, {
    title: dir,
    placeHolder: entries.length === 0 ? 'This directory is empty' : 'Choose a file or subdirectory',
  })) as EntryItem | undefined;
  if (picked === undefined) return;
  if (picked.isDirectory) {
    await pickFromDirectory(picked.entryPath, options);
    return;
  }
  if (!(await isWithinProjectOrHome(options.root, picked.entryPath, options.homeDir))) {
    void vscode.window.showWarningMessage(`Not opening ${picked.entryPath}: it is outside the session directory and home.`);
    return;
  }
  await options.openFile(picked.entryPath);
}
