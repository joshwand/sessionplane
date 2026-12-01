import type { DetachedJob, DetachedJobProvenance } from '@sessionplane/protocol';
import { cursorDistance, type OutputChunk, type OutputProjection, type ReadOutputRequest, type ReadOutputResult } from './job-output-store.js';

/** The delivery bridge appends two lines containing a UUID marker. */
export const JOB_SAMPLE_MESSAGE_BYTES = 32 * 1024;
export const JOB_SAMPLE_MESSAGE_LINES = 400;
export const JOB_SAMPLE_BRIDGE_RESERVE_BYTES = 64;
export const JOB_SAMPLE_BRIDGE_RESERVE_LINES = 2;
const CONTENT_BYTES = JOB_SAMPLE_MESSAGE_BYTES - JOB_SAMPLE_BRIDGE_RESERVE_BYTES;
const CONTENT_LINES = JOB_SAMPLE_MESSAGE_LINES - JOB_SAMPLE_BRIDGE_RESERVE_LINES;

export class JobSampleContextError extends Error {
  constructor(message: string, readonly code: 'InvalidRange' | 'InstructionTooLarge' | 'OutputTooLarge') {
    super(message); this.name = 'JobSampleContextError';
  }
}

/** These ports deliberately mirror the supervisor-aware server methods. */
export interface JobSampleContextPorts {
  projection(jobId: string, targetSessionId?: string): Promise<OutputProjection>;
  readOutput(request: ReadOutputRequest): Promise<ReadOutputResult>;
  readOutputTail(request: ReadOutputRequest): Promise<ReadOutputResult>;
}
export interface JobSampleContextRange { after?: string; before?: string; }
export interface BuildJobSampleContextRequest {
  job: DetachedJob;
  /** Include verified process outcome for the one creation-time completion result. */
  completion?: boolean;
  targetSessionId?: string;
  provenance?: DetachedJobProvenance;
  /** Coordinator snapshot captured under its reader fence; avoids a second projection race. */
  projection?: OutputProjection;
  instruction: string;
  range?: JobSampleContextRange;
}
export interface JobSampleContextResult {
  /** The complete pre-bridge text. Callers can append the visible delivery marker. */
  text: string;
  /** Real output cursor at the first byte represented by this delivery. */
  after: string;
  /** Real output cursor through the delivery range; safe only with the caller's receipt fence. */
  through: string;
  /** True when retained bytes, output rendering, or metadata were elided. */
  truncation: boolean;
}
type Segment = { text: string; start: string; end: string; at: string; rawBytes: number };

/**
 * Creates a bounded, attributable message from a forward-only output endpoint.
 * It scans at most the daemon's retained-output ceiling and keeps only a fixed
 * head plus rolling tail.  Omitted raw bytes are reported using real cursors.
 */
export class JobSampleContextBuilder {
  constructor(private readonly ports: JobSampleContextPorts) {}

  async build(request: BuildJobSampleContextRequest): Promise<JobSampleContextResult> {
    if (!request.instruction || typeof request.instruction !== 'string')
      throw new JobSampleContextError('Sampling instruction is required.', 'InstructionTooLarge');
    const projection = request.projection ?? await this.ports.projection(request.job.jobId, request.targetSessionId);
    const after = request.range?.after ?? projection.readerCursor;
    const requestedThrough = request.range?.before ?? projection.endCursor;
    let requestedBytes: number;
    try { requestedBytes = cursorDistance(request.job.jobId, after, requestedThrough); }
    catch { throw new JobSampleContextError('Sampling range is invalid.', 'InvalidRange'); }

    let { text: metadata, truncated: metadataTruncated } = this.metadata(request.job, request.provenance ?? request.job.provenance, after, requestedThrough, request.completion);
    const instruction = `Instruction:\n${request.instruction}\n\nOutput:`;
    let fallback = `[output elided: ${requestedBytes} raw bytes]`;
    if (!fits(`${metadata}\n\n${instruction}\n${fallback}`, CONTENT_BYTES, CONTENT_LINES))
      throw new JobSampleContextError('Sampling instruction does not fit the delivered-message budget.', 'InstructionTooLarge');
    const headRead = await this.ports.readOutput({ jobId: request.job.jobId, after, before: requestedThrough, maxBytes: 8 * 1024, maxLines: 80 });
    if (headRead.start !== after) throw new JobSampleContextError('Output endpoint returned an invalid head cursor.', 'InvalidRange');
    const tailRead = headRead.end === requestedThrough ? undefined : await this.ports.readOutputTail({ jobId: request.job.jobId, after: headRead.end, before: requestedThrough, maxBytes: 8 * 1024, maxLines: 80 });
    if (tailRead !== undefined) { try { distance(request.job.jobId, headRead.end, tailRead.start); } catch { throw new JobSampleContextError('Output endpoint returned an invalid tail cursor.', 'InvalidRange'); } }
    const head = headRead.chunks.map((chunk) => segment(request.job.jobId, chunk));
    const tail = (tailRead?.chunks ?? []).map((chunk) => segment(request.job.jobId, chunk));
    const through = tailRead?.end ?? headRead.end;
    requestedBytes = distance(request.job.jobId, after, through);
    fallback = `[output elided: ${requestedBytes} raw bytes]`;
    ({ text: metadata, truncated: metadataTruncated } = this.metadata(request.job, request.provenance ?? request.job.provenance, after, through, request.completion));
    const shown = [...head, ...tail];
    const shownRaw = shown.reduce((sum, item) => sum + item.rawBytes, 0);
    const omitted = Math.max(0, requestedBytes - shownRaw);
    const body = render(head, tail, omitted, Boolean(headRead.truncated || tailRead?.truncated || headRead.removedUnread.length || tailRead?.removedUnread.length));
    let text = `${metadata}\n\n${instruction}\n${body}`;
    // Segment budgeting is deliberately conservative, but preserve the public
    // cap if unusually long cursor/timestamp headers consume the margin.
    let fallbackUsed = false;
    if (!fits(text, CONTENT_BYTES, CONTENT_LINES)) {
      text = `${metadata}\n\n${instruction}\n${fallback}`;
      fallbackUsed = true;
    }
    return { text, after, through, truncation: fallbackUsed || metadataTruncated || omitted > 0 || headRead.truncated || Boolean(tailRead?.truncated) };
  }

  private metadata(job: DetachedJob, provenance: DetachedJobProvenance, after: string, through: string, completion = false): { text: string; truncated: boolean } {
    const rawOrigin = safeMetadata(`createdBy=${provenance.createdBy}${provenance.sessionId ? ` session=${provenance.sessionId}` : ''}${provenance.turnId ? ` turn=${provenance.turnId}` : ''}${provenance.provider ? ` provider=${provenance.provider}` : ''}`);
    const origin = compact(rawOrigin, 1024);
    const safeLabel = safeMetadata(job.label); const label = compact(safeLabel, 512);
    const task = safeMetadata(provenance.task ? `${provenance.task.rootSessionId}/${provenance.task.taskKey}` : 'unavailable');
    const command = safeMetadata(job.command?.display ?? 'unavailable'); const cwd = safeMetadata(job.cwd ?? 'unavailable');
    const compactTask = compact(task, 512); const compactCommand = compact(command, 1024); const compactCwd = compact(cwd, 1024);
    const reason = safeMetadata(job.exit?.reason ?? 'unavailable'); const compactReason = compact(reason, 1024);
    return { truncated: origin !== rawOrigin || label !== safeLabel || compactTask !== task || compactCommand !== command || compactCwd !== cwd || (completion && reason !== compactReason), text: [
      completion ? 'SessionPlane job completion result' : 'SessionPlane job output sample',
      `job=${label} id=${job.jobId} state=${job.state} ownership=${job.ownership}`,
      ...(completion ? [`exitCode=${job.exit?.code ?? 'unavailable'} signal=${safeMetadata(job.exit?.signal ?? 'none')} reason=${compactReason}`] : []),
      `origin=${origin} task=${compactTask}`,
      `command=${compactCommand} cwd=${compactCwd}`,
      `capturedAt=${new Date().toISOString()} outputAfter=${after} outputThrough=${through}`,
    ].join('\n') };
  }
}

function distance(jobId: string, start: string, end: string): number {
  try { return cursorDistance(jobId, start, end); }
  catch { throw new JobSampleContextError('Output endpoint returned an invalid cursor.', 'InvalidRange'); }
}
function segment(jobId: string, chunk: OutputChunk): Segment { return { text: safeText(chunk.text), start: chunk.start, end: chunk.end, at: safeTime(chunk.at), rawBytes: distance(jobId, chunk.start, chunk.end) }; }
function safeText(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, (c) => `\\x${c.codePointAt(0)!.toString(16).padStart(2, '0').toUpperCase()}`);
}
function safeTime(value: string): string { return Number.isNaN(Date.parse(value)) ? 'unknown-time' : value; }
function compact(value: string, max: number): string {
  const bytes = Buffer.byteLength(value); if (bytes <= max) return value;
  let kept = ''; for (const char of value) { const next = kept + char; if (Buffer.byteLength(next) + 32 > max) break; kept = next; }
  return `${kept}… [metadata bytes omitted]`;
}
function safeMetadata(value: string): string { return value.replace(/[\u0000-\u001F\u007F]/g, (c) => `\\x${c.codePointAt(0)!.toString(16).padStart(2, '0').toUpperCase()}`); }
function render(head: Segment[], tail: Segment[], omitted: number, hasRetainedGap: boolean): string {
  const lines = head.map(renderSegment);
  if (omitted) lines.push(`[${omitted} raw output bytes omitted from this excerpt]`);
  if (hasRetainedGap) lines.push('[retained-output gap encountered]');
  lines.push(...tail.map(renderSegment));
  return lines.length ? lines.join('\n') : '[no retained output in the requested range]';
}
function renderSegment(segment: Segment): string { return `[output at ${segment.at}; ${segment.start}..${segment.end}]\n${segment.text}`; }
function fits(value: string, bytes: number, lines: number): boolean { return Buffer.byteLength(value) <= bytes && value.split('\n').length <= lines; }
