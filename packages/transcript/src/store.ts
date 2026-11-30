// ClaudeStore: read-only enumeration of projects and sessions from a Claude
// Code home directory (~/.claude by default, overridable for tests and fixtures).

import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

import type { SessionDiffStat } from '@sessionplane/protocol';

import { parseLine, type ParsedLine } from './parser.js';
import { diffStatFilePath, diffStatOfToolResult } from './diff-stat.js';
import { readHead, readTailLines } from './io.js';
import type { RawAssistantLine, RawContentBlock, RawUserLine } from './raw.js';

const HEAD_SCAN_BYTES = 256 * 1024;
const TAIL_SCAN_BYTES = 256 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * errno codes that mean "this path is not there", as opposed to "this path may
 * well be there and the read failed". Only the former is evidence of absence.
 */
const ABSENT_ERROR_CODES = new Set(['ENOENT', 'ENOTDIR']);

/** True when a failed filesystem read proves the path does not exist. */
function provesAbsent(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code !== undefined && ABSENT_ERROR_CODES.has(code);
}

/** A directory listing plus whether the read that produced it actually saw it. */
interface DirScan {
  names: string[];
  /**
   * False when the read failed for any reason other than the directory being
   * absent, so the empty listing means "unknown", not "nothing here".
   */
  observed: boolean;
}

/** One transcript's metadata plus whether the reads behind it actually saw it. */
interface MetaScan {
  meta: SessionMeta | undefined;
  observed: boolean;
}

/** A transcript's scan result, valid while the file's size and mtime still match. */
interface CachedMetaScan {
  sizeBytes: number;
  mtimeMs: number;
  meta: SessionMeta;
}

/**
 * A full store scan. `complete` is false when any directory or transcript read
 * failed for a reason other than the path being absent: an incomplete scan
 * lists fewer sessions than exist, so its omissions are not evidence that the
 * missing sessions were deleted.
 */
export interface StoreScan {
  sessions: SessionMeta[];
  complete: boolean;
}

export interface StoreOptions {
  /** Claude home dir; defaults to ~/.claude. */
  claudeDir?: string;
  /** Path to the CC state blob; defaults to ~/.claude.json (sibling of claudeDir's parent). */
  claudeStateFile?: string;
}

/** The most recent tool the session invoked, as seen by a bounded scan. */
export interface LastToolUse {
  name: string;
  /** Tool-specific subject: a file path, a shell command, a search pattern. */
  target?: string;
  /**
   * Which tool input the target came from. A hand-written 'description' is a
   * whole phrase ("running tests"); a 'command' or 'file_path' is a bare noun
   * that a caller has to introduce with a verb of its own.
   */
  targetField?: string;
}

export interface SessionMeta {
  sessionId: string;
  transcriptPath: string;
  /** Real cwd from record envelopes ('' when the transcript had no full records). */
  cwd: string;
  /**
   * The cwd the session was launched from: the first recorded cwd whose
   * mangled form names the transcript's project directory. Claude Code finds a
   * transcript for resume through that directory, so this is the cwd a resume
   * can always fall back to when the last recorded cwd has been deleted.
   */
  launchCwd?: string;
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
  /**
   * Exact number of human-initiated turns — typed prompts and slash-command
   * invocations alike — and only for transcripts the head read reached the end
   * of. Larger transcripts leave this absent rather than reporting a count that
   * omits the unscanned middle; on this machine that is roughly two transcripts
   * in five, so a consumer asking "did this session get more than a prompt or
   * two" has to handle the absent case rather than treat it as zero.
   */
  turnCount?: number;
  /**
   * Number of assistant responses, on the same exact-or-absent terms. A
   * session driven entirely through slash commands scores few human turns and
   * can still be substantial work, so triviality needs both counts.
   */
  assistantTurnCount?: number;
  /**
   * Exact edit footprint, on the same terms as turnCount: present only when
   * the head scan read the transcript in full, absent otherwise. Because the
   * scan saw every record, a `{0, 0, 0}` here is a proof that the session
   * edited nothing, not an admission that we did not look — which is the
   * guarantee SessionDiffStat's protocol comment makes. Larger transcripts
   * leave it absent and are costed separately by the daemon's incremental
   * index.
   */
  diffStat?: SessionDiffStat;
  /** Last tool invocation seen by the scan; the end of the file is always scanned. */
  lastToolUse?: LastToolUse;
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

/**
 * Input fields naming a tool call's subject, most specific first. Bash and
 * Task carry a human-written description alongside the raw command or prompt;
 * that reads better than the command line, so it wins where present.
 */
const TOOL_TARGET_KEYS = [
  'file_path',
  'notebook_path',
  'description',
  'pattern',
  'query',
  'url',
  'command',
  'path',
  'subagent_type',
] as const;

/** Longest target string kept; callers render this inside a one-line subtitle. */
const TOOL_TARGET_MAX_LENGTH = 120;

/**
 * The record CC writes when someone runs a slash command. It carries the
 * command and its arguments — `<command-name>/project-b</command-name>` with
 * `<command-args>contacto hightouch</command-args>` — which for a
 * command-driven session is the only trace of what the person asked for.
 * Nobody typed the angle brackets, but a person typed the instruction inside
 * them, so this counts as a turn where its machine-written companions below
 * do not.
 */
const SLASH_COMMAND_PREFIX = '<command-name>';

/**
 * Wrappers CC writes as user records without anyone typing them. A slash
 * command alone produces three records: the caveat, the command echo counted
 * above, and the captured stdout. Matched as a prefix so a typed prompt that
 * later embeds one of these tags still counts.
 */
const INJECTED_RECORD_PREFIXES = [
  '<command-message>',
  '<command-args>',
  '<local-command-caveat>',
  '<local-command-stdout>',
  '<local-command-stderr>',
  '<bash-input>',
  '<bash-stdout>',
  '<bash-stderr>',
  '<task-notification>',
  '<system-reminder>',
  '<user-prompt-submit-hook>',
] as const;

/**
 * Text CC substitutes for the prompt when the person cancels instead of
 * typing. Pressing escape is not a turn.
 */
const INTERRUPT_MARKERS = [
  '[Request interrupted by user]',
  '[Request interrupted by user for tool use]',
] as const;

/** True when this text is something a person typed rather than something CC injected. */
function isTypedText(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return false;
  if (trimmed.startsWith(SLASH_COMMAND_PREFIX)) return true;
  if (INTERRUPT_MARKERS.some((marker) => trimmed === marker)) return false;
  return !INJECTED_RECORD_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

/**
 * A user record counts as a turn when the person drove it: a typed prompt, or
 * a slash command they invoked. Tool results ride in user records too;
 * subagent (sidechain) records belong to the subagent's conversation, not this
 * one's turn count; and CC injects a pile of its own user records — the
 * command caveat, command stdout, hook feedback, interrupt markers — that no
 * one asked for. Only what survives all of that is a turn, so a session with
 * one prompt counts one and a session of nothing but /clear counts one too.
 *
 * A pasted screenshot with nothing typed alongside it is a turn as well. Such
 * a record carries an image block and no text block at all — CC writes it that
 * way, and so does this build's send path, because the API refuses the empty
 * text block a "prose plus attachments" shape would otherwise produce.
 */
function isUserTurn(line: RawUserLine): boolean {
  if (line.isSidechain === true || line.isCompactSummary === true || line.isMeta === true) {
    return false;
  }
  const content = line.message?.content;
  if (typeof content === 'string') return isTypedText(content);
  if (!Array.isArray(content)) return false;
  return content.some(
    (block) =>
      (block.type === 'text' && typeof block.text === 'string' && isTypedText(block.text)) ||
      block.type === 'image' ||
      block.type === 'document',
  );
}

/**
 * The API response an assistant record belongs to. One response arrives as
 * several records — thinking, then text, then each tool call — all sharing the
 * message id, so counting records would report a number that tracks tool use
 * rather than how much the assistant said. Records with no id fall back to
 * their own uuid and count once each.
 */
function assistantResponseId(line: RawAssistantLine): string | undefined {
  if (line.isSidechain === true || line.isApiErrorMessage === true) return undefined;
  const message = line.message;
  if (message?.model === '<synthetic>') return undefined;
  if (typeof message?.id === 'string' && message.id.length > 0) return message.id;
  return typeof line.uuid === 'string' ? line.uuid : undefined;
}

function toolTarget(input: unknown): { field: string; value: string } | undefined {
  if (typeof input !== 'object' || input === null) return undefined;
  const record = input as Record<string, unknown>;
  for (const key of TOOL_TARGET_KEYS) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) {
      const firstLine = value.split('\n', 1)[0] ?? '';
      if (firstLine.length === 0) continue;
      return { field: key, value: firstLine.slice(0, TOOL_TARGET_MAX_LENGTH) };
    }
  }
  return undefined;
}

/** The last tool_use block of an assistant record, if it made any tool calls. */
function lastToolUseIn(line: RawAssistantLine): LastToolUse | undefined {
  const content = line.message?.content;
  if (!Array.isArray(content)) return undefined;
  let found: RawContentBlock | undefined;
  for (const block of content) {
    if (block.type === 'tool_use' && typeof block.name === 'string') found = block;
  }
  if (found === undefined) return undefined;
  const tool: LastToolUse = { name: found.name as string };
  const target = toolTarget(found.input);
  if (target !== undefined) {
    tool.target = target.value;
    tool.targetField = target.field;
  }
  return tool;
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
  /**
   * Successful transcript scans by path. An entry is reused only while the
   * file's stat size and mtimeMs are unchanged, so an unchanged transcript
   * costs one stat per scan. Failed reads are never stored.
   */
  private readonly metaCache = new Map<string, CachedMetaScan>();

  constructor(options: StoreOptions = {}) {
    this.claudeDir = options.claudeDir ?? join(homedir(), '.claude');
    this.claudeStateFile = options.claudeStateFile ?? join(homedir(), '.claude.json');
  }

  get projectsDir(): string {
    return join(this.claudeDir, 'projects');
  }

  /** List mangled project directory names that contain at least one transcript. */
  async listProjectDirs(): Promise<string[]> {
    return (await this.scanProjectDirs()).names;
  }

  /** listProjectDirs, keeping whether the read of the projects dir succeeded. */
  private async scanProjectDirs(): Promise<DirScan> {
    let entries;
    try {
      entries = await readdir(this.projectsDir, { withFileTypes: true });
    } catch (error) {
      return { names: [], observed: provesAbsent(error) };
    }
    return { names: entries.filter((e) => e.isDirectory()).map((e) => e.name), observed: true };
  }

  /** Enumerate transcript files inside one mangled project dir. */
  async listTranscripts(projectDirName: string): Promise<string[]> {
    return (await this.scanTranscripts(projectDirName)).names;
  }

  /** listTranscripts, keeping whether the read of the project dir succeeded. */
  private async scanTranscripts(projectDirName: string): Promise<DirScan> {
    const dir = join(this.projectsDir, projectDirName);
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      return { names: [], observed: provesAbsent(error) };
    }
    const names = entries
      .filter((e) => e.isFile() && e.name.endsWith('.jsonl') && UUID_RE.test(e.name.slice(0, -6)))
      .map((e) => join(dir, e.name));
    return { names, observed: true };
  }

  /**
   * Cheap per-session metadata via bounded head+tail scans.
   * Returns undefined if the file vanished or is unreadable.
   */
  async sessionMeta(transcriptPath: string): Promise<SessionMeta | undefined> {
    return (await this.scanSessionMeta(transcriptPath)).meta;
  }

  /** sessionMeta, keeping whether the reads behind it succeeded. */
  private async scanSessionMeta(transcriptPath: string): Promise<MetaScan> {
    let fileStat;
    try {
      fileStat = await stat(transcriptPath);
    } catch (error) {
      return { meta: undefined, observed: provesAbsent(error) };
    }
    const cached = this.metaCache.get(transcriptPath);
    if (
      cached !== undefined &&
      cached.sizeBytes === fileStat.size &&
      cached.mtimeMs === fileStat.mtimeMs
    ) {
      return { meta: { ...cached.meta }, observed: true };
    }
    const sessionId = basename(transcriptPath, '.jsonl');

    let headLines: string[];
    let tailLines: string[];
    // Whether the head read reached the end of the file, as that read saw it.
    // The stat above is a separate observation: a transcript just under the
    // window can cross it in between, and trusting the stat would publish
    // counts taken from a prefix as though they covered the whole file.
    let readWholeFile: boolean;
    try {
      const head = await readHead(transcriptPath, HEAD_SCAN_BYTES);
      headLines = head.lines;
      readWholeFile = head.complete;
      tailLines = readWholeFile ? [] : await readTailLines(transcriptPath, TAIL_SCAN_BYTES);
    } catch (error) {
      return { meta: undefined, observed: provesAbsent(error) };
    }

    const titles: TitleParts = {};
    let cwd = '';
    let launchCwd: string | undefined;
    const projectDirName = basename(dirname(transcriptPath));
    let gitBranch: string | undefined;
    let model: string | undefined;
    let permissionMode: string | undefined;
    let contextTokens: number | undefined;
    let endedWithAssistant = false;
    let userTurns = 0;
    const assistantResponses = new Set<string>();
    let lastToolUse: LastToolUse | undefined;
    let addedLines = 0;
    let removedLines = 0;
    const editedFiles = new Set<string>();

    const scan = (lines: string[]): void => {
      for (const text of lines) {
        const parsed = parseLine(text);
        if (parsed === null) continue;
        this.absorbMeta(
          parsed,
          titles,
          (v) => {
            cwd = v;
            if (launchCwd === undefined && mangleProjectPath(v) === projectDirName) launchCwd = v;
          },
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
          const tool = lastToolUseIn(parsed.line);
          if (tool !== undefined) lastToolUse = tool;
          const responseId = assistantResponseId(parsed.line);
          if (responseId !== undefined) assistantResponses.add(responseId);
          endedWithAssistant = true;
        } else if (parsed.kind === 'user') {
          if (isUserTurn(parsed.line)) userTurns += 1;
          const edit = diffStatOfToolResult(parsed.line.toolUseResult);
          if (edit !== undefined) {
            addedLines += edit.added;
            removedLines += edit.removed;
            const filePath = diffStatFilePath(parsed.line.toolUseResult);
            if (filePath !== undefined) editedFiles.add(filePath);
          }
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
    if (launchCwd !== undefined) meta.launchCwd = launchCwd;
    if (gitBranch !== undefined) meta.gitBranch = gitBranch;
    if (model !== undefined) meta.model = model;
    if (permissionMode !== undefined) meta.permissionMode = permissionMode;
    if (contextTokens !== undefined) meta.contextTokens = contextTokens;
    // Only a read that reached the end of the file yields a real count; a
    // head+tail scan of a bigger file cannot see the turns in between.
    if (readWholeFile) {
      meta.turnCount = userTurns;
      meta.assistantTurnCount = assistantResponses.size;
      meta.diffStat = { added: addedLines, removed: removedLines, files: editedFiles.size };
    }
    if (lastToolUse !== undefined) meta.lastToolUse = lastToolUse;
    this.metaCache.set(transcriptPath, {
      sizeBytes: fileStat.size,
      mtimeMs: fileStat.mtimeMs,
      meta,
    });
    return { meta: { ...meta }, observed: true };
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
    return (await this.scanAllSessions()).sessions;
  }

  /**
   * listAllSessions, keeping whether every read behind it succeeded. Callers
   * that read absence as deletion need that bit: a scan that could not read a
   * directory lists fewer sessions than exist, and the shortfall says nothing
   * about whether those sessions are still on disk.
   */
  async scanAllSessions(): Promise<StoreScan> {
    const projects = await this.scanProjectDirs();
    let complete = projects.observed;
    const metas: SessionMeta[] = [];
    const listedPaths = new Set<string>();
    const listedDirs = new Set<string>();
    for (const dir of projects.names) {
      const transcripts = await this.scanTranscripts(dir);
      if (!transcripts.observed) complete = false;
      else listedDirs.add(join(this.projectsDir, dir));
      for (const name of transcripts.names) listedPaths.add(name);
      const results = await Promise.all(transcripts.names.map((t) => this.scanSessionMeta(t)));
      for (const result of results) {
        if (!result.observed) complete = false;
        if (result.meta !== undefined) metas.push(result.meta);
      }
    }
    this.evictUnlisted(projects, listedDirs, listedPaths);
    metas.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return { sessions: metas, complete };
  }

  /**
   * Drop cached scans for transcripts a successful listing did not show: those
   * in a successfully listed project dir that no longer holds them, and those
   * under a project dir that the successfully listed projects dir no longer has.
   * Paths in a dir whose listing failed are kept, since the failure proves
   * nothing about them.
   */
  private evictUnlisted(
    projects: DirScan,
    listedDirs: Set<string>,
    listedPaths: Set<string>,
  ): void {
    const projectDirPaths = new Set(projects.names.map((name) => join(this.projectsDir, name)));
    for (const path of this.metaCache.keys()) {
      if (listedPaths.has(path)) continue;
      const dir = dirname(path);
      const dirGone = projects.observed && !projectDirPaths.has(dir);
      if (dirGone || listedDirs.has(dir)) this.metaCache.delete(path);
    }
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
