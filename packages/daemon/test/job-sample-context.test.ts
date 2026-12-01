import type { DetachedJob } from '@sessionplane/protocol';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { JobSampleContextBuilder, JobSampleContextError, JOB_SAMPLE_BRIDGE_RESERVE_BYTES, JOB_SAMPLE_BRIDGE_RESERVE_LINES, JOB_SAMPLE_MESSAGE_BYTES, JOB_SAMPLE_MESSAGE_LINES } from '../src/job-sample-context.js';
import { JobOutputStore, type OutputProjection, type ReadOutputRequest, type ReadOutputResult } from '../src/job-output-store.js';

const cursor = (offset: number) => `joc1.${Buffer.from(JSON.stringify({ j: 'job', g: 'g', o: offset })).toString('base64url')}`;
const homes: string[] = [];
afterEach(async () => { await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true }))); });
async function temp(prefix: string) { const home = await mkdtemp(join(tmpdir(), prefix)); homes.push(home); return home; }
const job: DetachedJob = { jobId: 'job', kind: 'shell', ownership: 'managed', label: 'build', createdAt: '2026-09-10T00:00:00.000Z', updatedAt: '2026-09-10T00:00:00.000Z', provenance: { createdBy: 'agent', sessionId: 's' }, state: 'running', control: { canStop: true, canOpenTerminal: false }, output: { startCursor: cursor(0), endCursor: cursor(0), retainedBytes: 0, unreadBytes: 0 }, sampling: { mode: 'manual', sampledCursor: cursor(0) } };
const projection = (end: number, reader = 0): OutputProjection => ({ jobId: 'job', start: cursor(0), end: cursor(end), startCursor: cursor(0), endCursor: cursor(end), readerCursor: cursor(reader), unreadBytes: end - reader, retainedBytes: end, removedUnreadBytes: 0, removedUnread: [] });
function fake(pages: ReadOutputResult[], end: number) {
  let index = 0; const requests: ReadOutputRequest[] = [];
  const read = async (request: ReadOutputRequest) => { requests.push(request); return pages[index++]!; };
  return { requests, builder: new JobSampleContextBuilder({ projection: async () => projection(end), readOutput: read, readOutputTail: read }) };
}
function page(start: number, end: number, text: string, more = false, removedUnread: { start: string; end: string }[] = []): ReadOutputResult {
  return { jobId: 'job', start: cursor(start), end: cursor(end), chunks: text ? [{ stream: 'stdout', text, start: cursor(start), end: cursor(end), at: '2026-09-10T01:02:03.000Z' }] : [], hasMore: more, truncated: removedUnread.length > 0, removedUnread };
}

describe('job sample context', () => {
  it.each([
    ['exited', { code: 0 }], ['failed', { code: 7, reason: 'test failure' }],
    ['stopped', { signal: 'SIGTERM', reason: 'requested stop' }],
    ['failed', { reason: 'spawn ENOENT' }],
  ] as const)('includes actual %s outcome even with no unread output', async (state, exit) => {
    const f = fake([page(8, 8, '')], 8);
    const result = await f.builder.build({ job: { ...job, state, exit }, completion: true, instruction: 'Report outcome.', projection: projection(8, 8) });
    expect(result.text).toContain('SessionPlane job completion result');
    expect(result.text).toContain(`state=${state}`);
    expect(result.text).toContain(`[no retained output in the requested range]`);
    if ('code' in exit) expect(result.text).toContain(`exitCode=${exit.code}`);
    if ('signal' in exit) expect(result.text).toContain(`signal=${exit.signal}`);
    if ('reason' in exit) expect(result.text).toContain(`reason=${exit.reason}`);
    expect(result.after).toBe(result.through);
  });

  it('bounds completion reasons and escapes control characters in outcome metadata', async () => {
    const f = fake([page(0, 0, '')], 0);
    const result = await f.builder.build({ job: { ...job, state: 'failed', exit: { reason: 'failure\n' + 'x'.repeat(4096) } }, completion: true, instruction: 'Report outcome.' });
    expect(result.truncation).toBe(true);
    expect(result.text).toContain('reason=failure\\x0A');
    expect(Buffer.byteLength(result.text) + JOB_SAMPLE_BRIDGE_RESERVE_BYTES).toBeLessThanOrEqual(JOB_SAMPLE_MESSAGE_BYTES);
  });

  it('pages forward and retains attributable head and tail with real bounds', async () => {
    const f = fake([page(0, 4, 'head\n', true), page(4, 8, 'tail\n')], 8);
    const result = await f.builder.build({ job, instruction: 'Summarize this output.' });
    expect(result).toMatchObject({ after: cursor(0), through: cursor(8), truncation: false });
    expect(result.text).toContain('origin=createdBy=agent session=s'); expect(result.text).toContain('outputAfter=' + cursor(0)); expect(result.text).toContain('head'); expect(result.text).toContain('tail');
    expect(f.requests).toHaveLength(2); expect(f.requests[0]).toMatchObject({ after: cursor(0), before: cursor(8), maxBytes: 8 * 1024 }); expect(f.requests[1]!.after).toBe(cursor(4));
  });
  it('makes binary and control text safe and states retained gaps and elision', async () => {
    const f = fake([page(0, 3, 'a\u0001b', true), { ...page(3, 9, '\\xFF tail', false, [{ start: cursor(3), end: cursor(6) }]), chunks: [{ stream: 'stdout', text: '\\xFF tail', start: cursor(6), end: cursor(9), at: '2026-09-10T01:02:03.000Z' }] }], 9);
    const result = await f.builder.build({ job, instruction: 'inspect' });
    expect(result.truncation).toBe(true); expect(result.text).toContain('a\\x01b'); expect(result.text).toContain('3 raw output bytes omitted'); expect(result.text).toContain('retained-output gap encountered'); expect(result.text).not.toMatch(/\u0001/);
  });
  it('honors explicit real range and rejects non-progressing or oversized scans', async () => {
    const f = fake([page(4, 8, 'tail')], 12);
    const result = await f.builder.build({ job, instruction: 'inspect', range: { after: cursor(4), before: cursor(8) } });
    expect(result).toMatchObject({ after: cursor(4), through: cursor(8) });
  });
  it('reserves the delivery bridge and refuses an instruction that would be cut', async () => {
    const f = fake([page(0, 1, 'x')], 1);
    const result = await f.builder.build({ job: { ...job, provenance: { createdBy: 'user', sessionId: 's'.repeat(9000) } }, instruction: 'use all output' });
    expect(result.truncation).toBe(true); expect(Buffer.byteLength(result.text) + JOB_SAMPLE_BRIDGE_RESERVE_BYTES).toBeLessThanOrEqual(JOB_SAMPLE_MESSAGE_BYTES); expect(result.text.split('\n').length + JOB_SAMPLE_BRIDGE_RESERVE_LINES).toBeLessThanOrEqual(JOB_SAMPLE_MESSAGE_LINES);
    await expect(f.builder.build({ job, instruction: 'x'.repeat(JOB_SAMPLE_MESSAGE_BYTES) })).rejects.toBeInstanceOf(JobSampleContextError);
  });
  it('sanitizes and flags elided command, cwd, and task attribution', async () => {
    const f = fake([page(0, 1, 'x')], 1);
    const result = await f.builder.build({ job: { ...job, label: 'label\nnext', cwd: `cwd\n${'😀'.repeat(800)}`, command: { executable: 'x', args: [], display: `cmd\u0001${'x'.repeat(2000)}` }, provenance: { createdBy: 'agent', task: { rootSessionId: 'root', taskKey: 'task'.repeat(400) } } }, instruction: 'inspect' });
    expect(result.truncation).toBe(true); expect(result.text).toContain('label\\x0Anext'); expect(result.text).toContain('\\x01'); expect(result.text).not.toMatch(/\u0001/);
  });
  it('keeps real head and tail chunks within the complete delivery limit', async () => {
    const home = await temp('sessionplane-sample-context-'); const output = new JobOutputStore(home); await output.load();
    const nl = String.fromCharCode(10);
    await output.append('job', 'stdout', Buffer.from(`start${nl}${'x'.repeat(180_000)}${nl}end${nl}`));
    const builder = new JobSampleContextBuilder({ projection: (id, target) => output.projection(id, target), readOutput: (request) => output.readOutput(request), readOutputTail: (request) => output.readOutputTail(request) });
    const result = await builder.build({ job, instruction: 'summarize all output' });
    expect(result.text).toContain('start'); expect(result.text).toContain('end'); expect(result.text).toContain('raw output bytes omitted');
    expect(Buffer.byteLength(result.text) + JOB_SAMPLE_BRIDGE_RESERVE_BYTES).toBeLessThanOrEqual(JOB_SAMPLE_MESSAGE_BYTES); expect(result.text.split('\n').length + JOB_SAMPLE_BRIDGE_RESERVE_LINES).toBeLessThanOrEqual(JOB_SAMPLE_MESSAGE_LINES);
  });
  // These integration fixtures write multi-chunk retained output before sampling it.
  it('reads real retained gaps and permits a large logical gap when retained bytes stay bounded', async () => {
    const home = await temp('sessionplane-sample-context-gap-'); const output = new JobOutputStore(home, { maxJobBytes: 64 }); await output.load();
    await output.append('job', 'stdout', Buffer.alloc(1024, 0x61)); await output.append('job', 'stdout', Buffer.from('tail'));
    const real = new JobSampleContextBuilder({ projection: (id, target) => output.projection(id, target), readOutput: (request) => output.readOutput(request), readOutputTail: (request) => output.readOutputTail(request) });
    await expect(real.build({ job, instruction: 'summarize retained output' })).resolves.toMatchObject({ truncation: true });
    const logicalGap = fake([{ ...page(0, 8 * 1024 * 1024 + 1, 't', false, [{ start: cursor(0), end: cursor(8 * 1024 * 1024) }]), chunks: [{ stream: 'stdout', text: 't', start: cursor(8 * 1024 * 1024), end: cursor(8 * 1024 * 1024 + 1), at: '2026-09-10T01:02:03.000Z' }] }], 8 * 1024 * 1024 + 1);
    await expect(logicalGap.builder.build({ job, instruction: 'summarize retained output' })).resolves.toMatchObject({ truncation: true });
  }, 30_000);
  it('samples a dense real log with one head and one tail read inside the complete delivery budget', async () => {
    const home = await temp('sessionplane-sample-context-dense-'); const output = new JobOutputStore(home); await output.load();
    await output.append('job', 'stdout', Buffer.from(`HEAD\n${'middle\n'.repeat(149_000)}TAIL\n`));
    let headCalls = 0; let tailCalls = 0;
    const builder = new JobSampleContextBuilder({ projection: (id, target) => output.projection(id, target), readOutput: async (request) => { headCalls++; return output.readOutput(request); }, readOutputTail: async (request) => { tailCalls++; return output.readOutputTail(request); } });
    const result = await builder.build({ job, instruction: 'summarize output' });
    expect(headCalls).toBe(1); expect(tailCalls).toBe(1); expect(result.text).toContain('HEAD'); expect(result.text).toContain('TAIL');
    expect(Buffer.byteLength(result.text) + JOB_SAMPLE_BRIDGE_RESERVE_BYTES).toBeLessThanOrEqual(JOB_SAMPLE_MESSAGE_BYTES); expect(result.text.split('\n').length + JOB_SAMPLE_BRIDGE_RESERVE_LINES).toBeLessThanOrEqual(JOB_SAMPLE_MESSAGE_LINES);
  }, 30_000);
  it('stops at a pending UTF-8 boundary and reports that actual delivered cursor', async () => {
    const home = await temp('sessionplane-sample-context-utf8-'); const output = new JobOutputStore(home); await output.load();
    await output.append('job', 'stdout', Buffer.from('safe\n')); await output.append('job', 'stdout', Buffer.from([0xf0, 0x9f]));
    const builder = new JobSampleContextBuilder({ projection: (id, target) => output.projection(id, target), readOutput: (request) => output.readOutput(request), readOutputTail: (request) => output.readOutputTail(request) });
    const result = await builder.build({ job, instruction: 'inspect' });
    expect(result.text).toContain('safe'); expect(result.text).toContain(`outputThrough=${result.through}`); expect(result.through).not.toBe((await output.projection('job')).endCursor);
  });
});
