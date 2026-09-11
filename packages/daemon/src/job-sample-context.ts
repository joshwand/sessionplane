import type { DetachedJob, DetachedJobProvenance } from '@vsagent/protocol';
import { cursorDistance, type OutputChunk, type OutputProjection, type ReadOutputRequest, type ReadOutputResult } from './job-output-store.js';

/** The delivery bridge appends two lines containing a UUID marker. */
export const JOB_SAMPLE_MESSAGE_BYTES = 32 * 1024;
export const JOB_SAMPLE_MESSAGE_LINES = 400;
export const JOB_SAMPLE_BRIDGE_RESERVE_BYTES = 64;
export const JOB_SAMPLE_BRIDGE_RESERVE_LINES = 2;
const CONTENT_BYTES = JOB_SAMPLE_MESSAGE_BYTES - JOB_SAMPLE_BRIDGE_RESERVE_BYTES;
const CONTENT_LINES = JOB_SAMPLE_MESSAGE_LINES - JOB_SAMPLE_BRIDGE_RESERVE_LINES;
const PAGE_BYTES = 16 * 1024;
const PAGE_LINES = 1000;
const MAX_SCANNED_BYTES = 8 * 1024 * 1024;

export class JobSampleContextError extends Error {
  constructor(message: string, readonly code: 'InvalidRange' | 'InstructionTooLarge' | 'OutputTooLarge') {
    super(message); this.name = 'JobSampleContextError';
  }
}

/** These ports deliberately mirror the supervisor-aware server methods. */
export interface JobSampleContextPorts {
  projection(jobId: string, targetSessionId?: string): Promise<OutputProjection>;
  readOutput(request: ReadOutputRequest): Promise<ReadOutputResult>;
}
export interface JobSampleContextRange { after?: string; before?: string; }
export interface BuildJobSampleContextRequest {
  job: DetachedJob;
  targetSessionId?: string;
  provenance?: DetachedJobProvenance;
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
    const projection = await this.ports.projection(request.job.jobId, request.targetSessionId);
    const after = request.range?.after ?? projection.readerCursor;
    const requestedThrough = request.range?.before ?? projection.endCursor;
    let requestedBytes: number;
    try { requestedBytes = cursorDistance(request.job.jobId, after, requestedThrough); }
    catch { throw new JobSampleContextError('Sampling range is invalid.', 'InvalidRange'); }
    if (requestedBytes > MAX_SCANNED_BYTES)
      throw new JobSampleContextError('Sampling range exceeds retained-output limit.', 'OutputTooLarge');

    const { text: metadata, truncated: metadataTruncated } = this.metadata(request.job, request.provenance ?? request.job.provenance, after, requestedThrough);
    const instruction = `Instruction:\n${request.instruction}\n\nOutput:`;
    if (!fits(`${metadata}\n\n${instruction}\n[output elided]`, CONTENT_BYTES, CONTENT_LINES))
      throw new JobSampleContextError('Sampling instruction does not fit the delivered-message budget.', 'InstructionTooLarge');
    const head: Segment[] = []; const tail: Segment[] = [];
    let headBytes = 0; let tailBytes = 0; let scannedBytes = 0; let removedBytes = 0;
    let truncated = false; let cursor = after; let through = after; let pages = 0;
    // Keep half the usable message for each side; output headers are accounted
    // for when rendering, so this conservative split never needs unbounded text.
    const segmentBudget = Math.floor((CONTENT_BYTES - Buffer.byteLength(metadata) - Buffer.byteLength(instruction)) / 2);
    while (cursor !== requestedThrough) {
      if (++pages > 512 || scannedBytes >= MAX_SCANNED_BYTES)
        throw new JobSampleContextError('Sampling output changed or exceeded the bounded scan.', 'OutputTooLarge');
      const page = await this.ports.readOutput({ jobId: request.job.jobId, after: cursor, before: requestedThrough, maxBytes: PAGE_BYTES, maxLines: PAGE_LINES });
      if (page.start !== cursor || page.end === cursor)
        throw new JobSampleContextError('Output endpoint did not advance a valid sampling cursor.', 'InvalidRange');
      const advanced = distance(request.job.jobId, cursor, page.end);
      scannedBytes += advanced; through = page.end; cursor = page.end;
      for (const gap of page.removedUnread) removedBytes += distance(request.job.jobId, gap.start, gap.end);
      if (page.truncated || page.removedUnread.length) truncated = true;
      for (const chunk of page.chunks) {
        const segment = { text: safeText(chunk.text), start: chunk.start, end: chunk.end, at: safeTime(chunk.at), rawBytes: distance(request.job.jobId, chunk.start, chunk.end) };
        if (headBytes + renderedBytes(segment) <= segmentBudget) { head.push(segment); headBytes += renderedBytes(segment); }
        else {
          tail.push(segment); tailBytes += renderedBytes(segment);
          while (tailBytes > segmentBudget && tail.length) tailBytes -= renderedBytes(tail.shift()!);
        }
      }
      if (!page.hasMore) break;
    }
    if (through !== requestedThrough) throw new JobSampleContextError('Output endpoint stopped before the requested cursor.', 'InvalidRange');
    const shown = [...head, ...tail];
    const shownRaw = shown.reduce((sum, item) => sum + item.rawBytes, 0);
    const omitted = Math.max(0, requestedBytes - shownRaw);
    const body = render(head, tail, omitted, removedBytes);
    let text = `${metadata}\n\n${instruction}\n${body}`;
    // Segment budgeting is deliberately conservative, but preserve the public
    // cap if unusually long cursor/timestamp headers consume the margin.
    if (!fits(text, CONTENT_BYTES, CONTENT_LINES)) {
      text = `${metadata}\n\n${instruction}\n[output elided: ${requestedBytes} raw bytes]`;
      truncated = true;
    }
    return { text, after, through, truncation: metadataTruncated || truncated || omitted > 0 };
  }

  private metadata(job: DetachedJob, provenance: DetachedJobProvenance, after: string, through: string): { text: string; truncated: boolean } {
    const rawOrigin = `createdBy=${provenance.createdBy}${provenance.sessionId ? ` session=${provenance.sessionId}` : ''}${provenance.turnId ? ` turn=${provenance.turnId}` : ''}${provenance.provider ? ` provider=${provenance.provider}` : ''}`;
    const origin = compact(rawOrigin, 1024);
    const label = compact(job.label, 512);
    return { truncated: origin !== rawOrigin || label !== job.label, text: [
      'VSAgent job output sample',
      `job=${label} id=${job.jobId} state=${job.state} ownership=${job.ownership}`,
      `origin=${origin}`,
      `capturedAt=${new Date().toISOString()} outputAfter=${after} outputThrough=${through}`,
    ].join('\n') };
  }
}

function distance(jobId: string, start: string, end: string): number {
  try { return cursorDistance(jobId, start, end); }
  catch { throw new JobSampleContextError('Output endpoint returned an invalid cursor.', 'InvalidRange'); }
}
function safeText(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, (c) => `\\x${c.codePointAt(0)!.toString(16).padStart(2, '0').toUpperCase()}`);
}
function safeTime(value: string): string { return Number.isNaN(Date.parse(value)) ? 'unknown-time' : value; }
function compact(value: string, max: number): string {
  const bytes = Buffer.byteLength(value); if (bytes <= max) return value;
  let end = value.length; while (end && Buffer.byteLength(value.slice(0, end) + `… [${bytes - Buffer.byteLength(value.slice(0, end))} bytes omitted]`) > max) end--;
  return `${value.slice(0, end)}… [${bytes - Buffer.byteLength(value.slice(0, end))} bytes omitted]`;
}
function renderedBytes(segment: Segment): number { return Buffer.byteLength(`[${segment.at} ${segment.start}..${segment.end}]\n${segment.text}\n`); }
function render(head: Segment[], tail: Segment[], omitted: number, removed: number): string {
  const lines = head.map(renderSegment);
  if (omitted) lines.push(`[${omitted} raw output bytes omitted between retained head and tail]`);
  if (removed) lines.push(`[${removed} raw output bytes were no longer retained]`);
  lines.push(...tail.map(renderSegment));
  return lines.length ? lines.join('\n') : '[no retained output in the requested range]';
}
function renderSegment(segment: Segment): string { return `[output at ${segment.at}; ${segment.start}..${segment.end}]\n${segment.text}`; }
function fits(value: string, bytes: number, lines: number): boolean { return Buffer.byteLength(value) <= bytes && value.split('\n').length <= lines; }
