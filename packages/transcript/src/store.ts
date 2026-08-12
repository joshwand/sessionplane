// ClaudeStore: read-only enumeration of projects and sessions from a Claude
// Code home directory (~/.claude by default, overridable for tests and fixtures).

import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

import { parseLine, type ParsedLine } from './parser.js';
import { readHeadLines, readTailLines } from './io.js';

const HEAD_SCAN_BYTES = 256 * 1024;
const TAIL_SCAN_BYTES = 256 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface StoreOptions {
  /** Claude home dir; defaults to ~/.claude. */
  claudeDir?: string;
  /** Path to the CC state blob; defaults to ~/.claude.json (sibling of claudeDir's parent). */
  claudeStateFile?: string;
}

export interface SessionMeta {
  sessionId: string;
  transcriptPath: string;
  /** Real cwd from record envelopes ('' when the transcript had no full records). */
  cwd: string;
  title: string;
  gitBranch?: string;
  model?: string;
  /** Last permission mode seen: 'permission-mode' markers and record envelopes both count. */
  permissionMode?: string;
  sizeBytes: number;
  mtimeMs: number;
  /** Sum of last assistant usage fields — approximate current context occupancy. */
  contextTokens?: number;
  /** True if the last visible record suggests the conversation completed a turn. */
  endedWithAssistant: boolean;
}

export interface ProjectMeta {
  rootPath: string;
  name: string;
  sessionCount: number;
  lastActivityMs: number;
}

/**
 * CC's lossy cwd-to-directory-name mangling for ~/.claude/projects: every
 * non-alphanumeric character becomes '-'. Verified against all on-disk
 * project dirs; the real path must still come from record envelopes when
 * reading, since the mangling cannot be reversed.
 */
export function mangleProjectPath(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

/** Where CC will write (or is writing) the transcript for a session. */
export function transcriptPathFor(claudeDir: string, cwd: string, sessionId: string): string {
  return join(claudeDir, 'projects', mangleProjectPath(cwd), `${sessionId}.jsonl`);
}

interface TitleParts {
  customTitle?: string;
  aiTitle?: string;
  summary?: string;
  firstUserPrompt?: string;
}

export class ClaudeStore {
  readonly claudeDir: string;
  readonly claudeStateFile: string;

  constructor(options: StoreOptions = {}) {
    this.claudeDir = options.claudeDir ?? join(homedir(), '.claude');
    this.claudeStateFile = options.claudeStateFile ?? join(homedir(), '.claude.json');
  }

  get projectsDir(): string {
    return join(this.claudeDir, 'projects');
  }

  /** List mangled project directory names that contain at least one transcript. */
  async listProjectDirs(): Promise<string[]> {
    let entries;
    try {
      entries = await readdir(this.projectsDir, { withFileTypes: true });
    } catch {
      return [];
    }
    return entries.filter((e) => e.isDirectory()).map((e) => e.name);
  }

  /** Enumerate transcript files inside one mangled project dir. */
  async listTranscripts(projectDirName: string): Promise<string[]> {
    const dir = join(this.projectsDir, projectDirName);
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return [];
    }
    return entries
      .filter((e) => e.isFile() && e.name.endsWith('.jsonl') && UUID_RE.test(e.name.slice(0, -6)))
      .map((e) => join(dir, e.name));
  }

  /**
   * Cheap per-session metadata via bounded head+tail scans.
   * Returns undefined if the file vanished or is unreadable.
   */
  async sessionMeta(transcriptPath: string): Promise<SessionMeta | undefined> {
    let fileStat;
    try {
      fileStat = await stat(transcriptPath);
    } catch {
      return undefined;
    }
    const sessionId = basename(transcriptPath, '.jsonl');

    let headLines: string[];
    let tailLines: string[];
    try {
      headLines = await readHeadLines(transcriptPath, HEAD_SCAN_BYTES);
      tailLines =
        fileStat.size > HEAD_SCAN_BYTES
          ? await readTailLines(transcriptPath, TAIL_SCAN_BYTES)
          : [];
    } catch {
      return undefined;
    }

    const titles: TitleParts = {};
    let cwd = '';
    let gitBranch: string | undefined;
    let model: string | undefined;
    let permissionMode: string | undefined;
    let contextTokens: number | undefined;
    let endedWithAssistant = false;

    const scan = (lines: string[]): void => {
      for (const text of lines) {
        const parsed = parseLine(text);
        if (parsed === null) continue;
        this.absorbMeta(
          parsed,
          titles,
          (v) => (cwd = v),
          (v) => (gitBranch = v),
          (v) => (permissionMode = v),
        );
        if (parsed.kind === 'assistant') {
          const message = parsed.line.message;
          if (typeof message?.model === 'string' && message.model !== '<synthetic>') {
            model = message.model;
          }
          const usage = message?.usage;
          if (usage) {
            const total =
              (usage.input_tokens ?? 0) +
              (usage.cache_read_input_tokens ?? 0) +
              (usage.cache_creation_input_tokens ?? 0) +
              (usage.output_tokens ?? 0);
            if (total > 0) contextTokens = total;
          }
          endedWithAssistant = true;
        } else if (parsed.kind === 'user') {
          endedWithAssistant = false;
        }
      }
    };
    scan(headLines);
    scan(tailLines);

    const title =
      titles.customTitle ??
      titles.aiTitle ??
      titles.summary ??
      titles.firstUserPrompt ??
      sessionId.slice(0, 8);

    const meta: SessionMeta = {
      sessionId,
      transcriptPath,
      cwd,
      title,
      sizeBytes: fileStat.size,
      mtimeMs: fileStat.mtimeMs,
      endedWithAssistant,
    };
    if (gitBranch !== undefined) meta.gitBranch = gitBranch;
    if (model !== undefined) meta.model = model;
    if (permissionMode !== undefined) meta.permissionMode = permissionMode;
    if (contextTokens !== undefined) meta.contextTokens = contextTokens;
    return meta;
  }

  private absorbMeta(
    parsed: ParsedLine,
    titles: TitleParts,
    setCwd: (v: string) => void,
    setBranch: (v: string) => void,
    setPermissionMode: (v: string) => void,
  ): void {
    if (parsed.kind === 'marker') {
      const m = parsed.line;
      if (m.type === 'custom-title' && typeof m.customTitle === 'string') {
        titles.customTitle = m.customTitle; // later markers overwrite: last one wins
      } else if (m.type === 'ai-title' && typeof m.aiTitle === 'string') {
        titles.aiTitle = m.aiTitle;
      } else if (m.type === 'summary' && typeof m.summary === 'string') {
        titles.summary = m.summary;
      } else if (m.type === 'permission-mode' && typeof m.permissionMode === 'string') {
        setPermissionMode(m.permissionMode);
      }
      return;
    }
    if (
      parsed.kind === 'assistant' ||
      parsed.kind === 'user' ||
      parsed.kind === 'attachment' ||
      parsed.kind === 'progress' ||
      parsed.kind === 'system'
    ) {
      if (typeof parsed.line.cwd === 'string' && parsed.line.cwd.length > 0) {
        setCwd(parsed.line.cwd);
      }
      if (typeof parsed.line.gitBranch === 'string' && parsed.line.gitBranch.length > 0) {
        setBranch(parsed.line.gitBranch);
      }
      if (
        typeof parsed.line.permissionMode === 'string' &&
        parsed.line.permissionMode.length > 0
      ) {
        setPermissionMode(parsed.line.permissionMode);
      }
    }
    if (parsed.kind === 'user' && titles.firstUserPrompt === undefined) {
      const content = parsed.line.message?.content;
      if (typeof content === 'string' && !parsed.line.isCompactSummary) {
        const firstLine = content.split('\n', 1)[0] ?? '';
        // Skip injected context wrappers; real prompts rarely start with a tag.
        if (firstLine.length > 0 && !firstLine.startsWith('<')) {
          titles.firstUserPrompt = firstLine.slice(0, 120);
        }
      }
    }
  }

  /**
   * All sessions across every project dir, with real cwds.
   * Sorted by recency (newest first).
   */
  async listAllSessions(): Promise<SessionMeta[]> {
    const dirs = await this.listProjectDirs();
    const metas: SessionMeta[] = [];
    for (const dir of dirs) {
      const transcripts = await this.listTranscripts(dir);
      const results = await Promise.all(transcripts.map((t) => this.sessionMeta(t)));
      for (const meta of results) {
        if (meta !== undefined) metas.push(meta);
      }
    }
    metas.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return metas;
  }

  /** Group sessions into projects by real cwd. */
  groupByProject(sessions: SessionMeta[]): Map<string, ProjectMeta & { sessions: SessionMeta[] }> {
    const projects = new Map<string, ProjectMeta & { sessions: SessionMeta[] }>();
    for (const session of sessions) {
      const rootPath = session.cwd.length > 0 ? session.cwd : '(unknown)';
      let project = projects.get(rootPath);
      if (!project) {
        project = {
          rootPath,
          name: rootPath === '(unknown)' ? rootPath : basename(rootPath),
          sessionCount: 0,
          lastActivityMs: 0,
          sessions: [],
        };
        projects.set(rootPath, project);
      }
      project.sessions.push(session);
      project.sessionCount += 1;
      project.lastActivityMs = Math.max(project.lastActivityMs, session.mtimeMs);
    }
    return projects;
  }

  /**
   * Real-path project index from ~/.claude.json (read-only). Returns an empty
   * map when the file is missing or unreadable.
   */
  async knownProjects(): Promise<Map<string, { lastSessionId?: string }>> {
    const out = new Map<string, { lastSessionId?: string }>();
    let raw: string;
    try {
      raw = await readFile(this.claudeStateFile, 'utf8');
    } catch {
      return out;
    }
    try {
      const state = JSON.parse(raw) as { projects?: Record<string, { lastSessionId?: string }> };
      for (const [path, info] of Object.entries(state.projects ?? {})) {
        const entry: { lastSessionId?: string } = {};
        if (typeof info?.lastSessionId === 'string') entry.lastSessionId = info.lastSessionId;
        out.set(path, entry);
      }
    } catch {
      // Corrupt or mid-write state blob: treat as absent.
    }
    return out;
  }
}
