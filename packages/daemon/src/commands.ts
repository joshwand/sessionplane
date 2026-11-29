// Slash-command discovery: user + project command files and skills, plus the
// CLI built-ins users expect to type. Mirrors what the interactive CLI offers.

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { AgentProvider } from '@sessionplane/protocol';

export interface SlashCommand {
  name: string;
  description?: string;
  source: string;
}

const BUILTINS: SlashCommand[] = [
  { name: 'compact', description: 'Compact the conversation context', source: 'builtin' },
  { name: 'clear', description: 'Clear conversation history', source: 'builtin' },
  { name: 'status', description: 'Show session status', source: 'builtin' },
  { name: 'usage', description: 'Show token usage and cost', source: 'builtin' },
  { name: 'context', description: 'Show context window breakdown', source: 'builtin' },
  { name: 'resume', description: 'Resume a previous session', source: 'builtin' },
  { name: 'model', description: 'Switch model', source: 'builtin' },
  { name: 'review', description: 'Review changes', source: 'builtin' },
];

async function commandFiles(dir: string, source: string): Promise<SlashCommand[]> {
  const out: SlashCommand[] = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith('.md')) {
      out.push({ name: entry.name.slice(0, -3), source });
    }
  }
  return out;
}

async function skillCommands(dir: string, source: string): Promise<SlashCommand[]> {
  const out: SlashCommand[] = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const command: SlashCommand = { name: entry.name, source };
    try {
      const skill = await readFile(join(dir, entry.name, 'SKILL.md'), 'utf8');
      const match = /^description:\s*(.+)$/m.exec(skill.slice(0, 4096));
      if (match?.[1] !== undefined) command.description = match[1].slice(0, 120);
    } catch {
      continue; // No SKILL.md: not a skill dir.
    }
    out.push(command);
  }
  return out;
}

export async function listCommands(
  claudeDir: string,
  projectPath?: string,
  provider: AgentProvider = 'claude',
): Promise<SlashCommand[]> {
  if (provider === 'codex') return [
    { name: 'compact', description: 'Compact the conversation context', source: 'builtin' },
    { name: 'rename', description: 'Rename the conversation', source: 'builtin' },
  ];
  const results = await Promise.all([
    commandFiles(join(claudeDir, 'commands'), 'user'),
    skillCommands(join(claudeDir, 'skills'), 'user-skill'),
    projectPath !== undefined
      ? commandFiles(join(projectPath, '.claude', 'commands'), 'project')
      : Promise.resolve([]),
    projectPath !== undefined
      ? skillCommands(join(projectPath, '.claude', 'skills'), 'project-skill')
      : Promise.resolve([]),
  ]);
  const seen = new Set<string>();
  const all = [...BUILTINS, ...results.flat()];
  return all.filter((c) => {
    if (seen.has(c.name)) return false;
    seen.add(c.name);
    return true;
  });
}
