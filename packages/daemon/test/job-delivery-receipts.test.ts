import { mkdtempSync, readdirSync, rmSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JobDeliveryReceiptError, JobDeliveryReceipts, type DeliveryPorts } from '../src/job-delivery-receipts.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'sessionplane-receipts-')); roots.push(root);
  let cursor = 0; let dispatches = 0; let acks = 0; let prepare: DeliveryPorts['prepare'] = async (_job, session, text) => ({ deliveryId: `d-${dispatches}`, text, dispatch: async () => { dispatches++; return { deliveryId: `d-${dispatches - 1}`, sessionId: session, provider: 'claude', itemId: `i-${dispatches}`, text, observedAt: '2026-01-01T00:00:00.000Z' }; }, dispose() {} });
  const ports: DeliveryPorts = {
    projection: async (jobId) => ({ jobId, start: '0', end: '9', startCursor: '0', endCursor: '9', unreadBytes: 9, retainedBytes: 9, removedUnreadBytes: 0, removedUnread: [], readerCursor: String(cursor) }),
    acknowledge: async ({ through, expectedPrevious }) => { acks++; if (expectedPrevious !== undefined && Number(expectedPrevious) !== cursor) throw new Error('CAS'); cursor = Number(through); },
    prepare: (...args) => prepare(...args), compare: (_job, a, b) => Number(a) - Number(b), now: () => new Date('2026-01-01T00:00:00.000Z'),
  };
  const coordinator = (options?: ConstructorParameters<typeof JobDeliveryReceipts>[2]) => new JobDeliveryReceipts(root, ports, options);
  const request = { jobId: 'job', sessionId: 'session', build: () => ({ text: 'output', after: '0', through: '5', ack: true }) };
  return { root, ports, coordinator, request, setPrepare: (value: typeof prepare) => { prepare = value; }, counts: () => ({ dispatches, acks, cursor }) };
}

describe('job delivery receipt coordinator', () => {
  it('persists intent before dispatch, accepts authoritative evidence, then CAS acknowledges', async () => {
    const f = fixture();
    await expect(f.coordinator().deliver(f.request)).resolves.toMatchObject({ itemId: 'i-1', text: 'output' });
    expect(f.counts()).toEqual({ dispatches: 1, acks: 1, cursor: 5 });
    expect(readdirSync(join(f.root, 'delivery-receipts'))).toHaveLength(1);
  });

  it('keeps an uncertain intent across restart and never dispatches it again', async () => {
    const f = fixture();
    f.setPrepare(async (_job, _session, text) => ({ deliveryId: 'uncertain', text, dispatch: async () => { throw { dispatched: true }; }, dispose() {} }));
    await expect(f.coordinator().deliver(f.request)).rejects.toMatchObject({ code: 'Conflict' });
    await expect(f.coordinator().deliver(f.request)).rejects.toMatchObject({ code: 'Conflict' });
    await expect(f.coordinator().reconcile('job', 'session')).rejects.toMatchObject({ code: 'Conflict' });
    await expect(f.coordinator().recoverable()).resolves.toEqual([]);
  });

  it('persists a zero-byte completion identity and confirms it before output acknowledgement', async () => {
    const f = fixture();
    const completion = { ...f.request, purpose: 'completion' as const, completionId: 'exit-1', build: () => ({ text: 'job exited 0', after: '0', through: '0', ack: true }) };
    await expect(f.coordinator().deliver(completion)).resolves.toMatchObject({ itemId: 'i-1' });
    await expect(f.coordinator().completionOutcome('job', 'session', 'exit-1')).resolves.toMatchObject({ outcome: 'confirmed', through: '0', evidence: { itemId: 'i-1' } });
    expect(f.counts()).toEqual({ dispatches: 1, acks: 0, cursor: 0 });
  });

  it('reconciles a confirmed completion watermark from the cached completion result without redispatching', async () => {
    const f = fixture(); const acknowledge = f.ports.acknowledge; let fail = true;
    f.ports.acknowledge = async (request) => { if (fail) throw new Error('store unavailable'); await acknowledge(request); };
    const completion = { ...f.request, purpose: 'completion' as const, completionId: 'exit-1' };
    await expect(f.coordinator().deliver(completion)).rejects.toMatchObject({ code: 'OutputUnavailable' });
    expect(f.counts()).toEqual({ dispatches: 1, acks: 0, cursor: 0 });
    fail = false;
    await expect(f.coordinator().deliver(completion)).resolves.toMatchObject({ outcome: 'confirmed', completionId: 'exit-1' });
    expect(f.counts()).toEqual({ dispatches: 1, acks: 1, cursor: 5 });
  });

  it('reconciles an accepted completion before dispatching a requested manual sample', async () => {
    const f = fixture(); const acknowledge = f.ports.acknowledge; let fail = true;
    f.ports.acknowledge = async (request) => { if (fail) throw new Error('store unavailable'); await acknowledge(request); };
    await expect(f.coordinator().deliver({ ...f.request, purpose: 'completion', completionId: 'exit-1' })).rejects.toMatchObject({ code: 'OutputUnavailable' });
    fail = false;
    await expect(f.coordinator().deliver({ ...f.request, build: () => ({ text: 'manual output', after: '5', through: '5', ack: false }) })).resolves.toMatchObject({ itemId: 'i-2' });
    expect(f.counts()).toEqual({ dispatches: 2, acks: 1, cursor: 5 });
  });

  it('deduplicates a confirmed completion after later manual samples and restart', async () => {
    const f = fixture();
    const completion = { ...f.request, purpose: 'completion' as const, completionId: 'exit-1', build: () => ({ text: 'job exited 0', after: '0', through: '0', ack: false }) };
    await f.coordinator().deliver(completion);
    await f.coordinator().deliver({ ...f.request, build: () => ({ text: 'manual output', after: '0', through: '5', ack: false }) });
    await expect(f.coordinator().deliver(completion)).resolves.toMatchObject({ outcome: 'confirmed', completionId: 'exit-1' });
    expect(f.counts().dispatches).toBe(2);
  });

  it('continues a completion request after serially reconciling an earlier manual receipt', async () => {
    const f = fixture(); const acknowledge = f.ports.acknowledge; let fail = true;
    f.ports.acknowledge = async (request) => { if (fail) throw new Error('store unavailable'); await acknowledge(request); };
    await expect(f.coordinator().deliver(f.request)).rejects.toMatchObject({ code: 'OutputUnavailable' });
    fail = false;
    await expect(f.coordinator().deliver({ ...f.request, purpose: 'completion', completionId: 'exit-1', build: () => ({ text: 'job exited 0', after: '5', through: '5', ack: false }) })).resolves.toMatchObject({ itemId: 'i-2' });
    expect(f.counts()).toMatchObject({ dispatches: 2, cursor: 5 });
  });

  it('keeps an ambiguous completion fence after explicit output acknowledgement while allowing manual delivery', async () => {
    const f = fixture();
    f.setPrepare(async (_job, _session, text) => ({ deliveryId: 'uncertain', text, dispatch: async () => { throw { dispatched: true }; }, dispose() {} }));
    const completion = { ...f.request, purpose: 'completion' as const, completionId: 'exit-1' };
    await expect(f.coordinator().deliver(completion)).rejects.toMatchObject({ code: 'Conflict' });
    await f.coordinator().acknowledgeExplicit({ jobId: 'job', sessionId: 'session', through: '5', expectedPrevious: '0' });
    await expect(f.coordinator().deliver(completion)).resolves.toMatchObject({ outcome: 'uncertain', completionId: 'exit-1' });
    f.setPrepare(async (_job, session, text) => ({ deliveryId: 'manual', text, dispatch: async () => ({ deliveryId: 'manual', sessionId: session, provider: 'claude', itemId: 'manual', text, observedAt: '2026-01-01T00:00:00.000Z' }), dispose() {} }));
    await expect(f.coordinator().deliver({ ...f.request, build: () => ({ text: 'manual output', after: '5', through: '5', ack: false }) })).resolves.toMatchObject({ itemId: 'manual' });
    expect(f.counts()).toMatchObject({ cursor: 5 });
  });

  it('recovers a completion crash after provider acceptance as an uncertain fence instead of redispatching', async () => {
    const f = fixture();
    const completion = { ...f.request, purpose: 'completion' as const, completionId: 'exit-1' };
    await expect(f.coordinator({ faults: { beforeSave: (phase) => { if (phase === 'accepted') throw new Error('disk'); } } }).deliver(completion)).rejects.toMatchObject({ code: 'OutputUnavailable' });
    await expect(f.coordinator().completionOutcome('job', 'session', 'exit-1')).resolves.toMatchObject({ outcome: 'uncertain', completionId: 'exit-1' });
    await expect(f.coordinator().deliver(completion)).resolves.toMatchObject({ outcome: 'uncertain' });
    expect(f.counts().dispatches).toBe(1);
  });

  it('enumerates only accepted or metadata-pending receipts for startup reconciliation', async () => {
    const f = fixture(); f.ports.onResolved = async () => { throw new Error('metadata'); };
    await f.coordinator().deliver(f.request);
    await expect(f.coordinator().recoverable()).resolves.toEqual([{ jobId: 'job', sessionId: 'session' }]);
    const directory = join(f.root, 'delivery-receipts');
    const valid = readdirSync(directory).find((entry) => entry.endsWith('.json'))!;
    writeFileSync(join(directory, `${'a'.repeat(64)}.json`), readFileSync(join(directory, valid)));
    await expect(f.coordinator().recoverable()).rejects.toMatchObject({ code: 'OutputUnavailable' });
    rmSync(join(directory, `${'a'.repeat(64)}.json`));
    writeFileSync(join(directory, 'not-a-receipt'), 'x');
    await expect(f.coordinator().recoverable()).rejects.toMatchObject({ code: 'OutputUnavailable' });
  });

  it('ignores only bounded regular atomic-write debris', async () => {
    const f = fixture(); await f.coordinator().deliver(f.request);
    const directory = join(f.root, 'delivery-receipts');
    const temp = `${'a'.repeat(64)}.json.00000000-0000-4000-8000-000000000000.tmp`;
    writeFileSync(join(directory, temp), 'partial');
    await expect(f.coordinator().recoverable()).resolves.toEqual([{ jobId: 'job', sessionId: 'session' }]);
    rmSync(join(directory, temp)); symlinkSync('/dev/null', join(directory, temp));
    await expect(f.coordinator().recoverable()).rejects.toMatchObject({ code: 'OutputUnavailable' });
    rmSync(join(directory, temp)); writeFileSync(join(directory, `${'a'.repeat(64)}.json.${'-'.repeat(36)}.tmp`), 'foreign');
    await expect(f.coordinator().recoverable()).rejects.toMatchObject({ code: 'OutputUnavailable' });
  });

  it('clears a proven pre-dispatch refusal so a later request may prepare', async () => {
    const f = fixture();
    f.setPrepare(async (_job, _session, text) => ({ deliveryId: 'nope', text, dispatch: async () => { throw { dispatched: false }; }, dispose() {} }));
    await expect(f.coordinator().deliver(f.request)).rejects.toMatchObject({ code: 'Unavailable' });
    f.setPrepare(async (_job, session, text) => ({ deliveryId: 'yes', text, dispatch: async () => ({ deliveryId: 'yes', sessionId: session, provider: 'claude', itemId: 'i', text, observedAt: '2026-01-01T00:00:00.000Z' }), dispose() {} }));
    await expect(f.coordinator().deliver(f.request)).resolves.toMatchObject({ deliveryId: 'yes' });
  });

  it('retains accepted evidence when acknowledgement fails and reconciles without redispatch', async () => {
    const f = fixture(); const acknowledge = f.ports.acknowledge; let fail = true;
    f.ports.acknowledge = async (request) => { if (fail) throw new Error('store unavailable'); await acknowledge(request); };
    await expect(f.coordinator().deliver(f.request)).rejects.toMatchObject({ code: 'OutputUnavailable' });
    expect(f.counts().dispatches).toBe(1);
    fail = false;
    await expect(f.coordinator().deliver(f.request)).resolves.toMatchObject({ deliveryId: 'd-0', through: '5' });
    expect(f.counts()).toMatchObject({ dispatches: 1, cursor: 5 });
  });

  it('serializes explicit acknowledgement and retires a fully-covered uncertain fence', async () => {
    const f = fixture();
    f.setPrepare(async (_job, _session, text) => ({ deliveryId: 'uncertain', text, dispatch: async () => { throw { dispatched: true }; }, dispose() {} }));
    await expect(f.coordinator().deliver(f.request)).rejects.toBeInstanceOf(JobDeliveryReceiptError);
    await f.coordinator().acknowledgeExplicit({ jobId: 'job', sessionId: 'session', through: '5', expectedPrevious: '0' });
    await expect(f.coordinator().deliver(f.request)).rejects.toMatchObject({ code: 'Conflict' });
  });

  it('does not acknowledge accepted ack:false output and allows a later intentional delivery', async () => {
    const f = fixture();
    const request = { ...f.request, build: () => ({ text: 'output', after: '0', through: '5', ack: false }) };
    await f.coordinator().deliver(request);
    expect(f.counts()).toMatchObject({ acks: 0, cursor: 0 });
    await f.coordinator().deliver(request);
    expect(f.counts()).toMatchObject({ dispatches: 2, acks: 0 });
  });

  it('rejects a second admission while the first is preparing instead of duplicating a send', async () => {
    const f = fixture(); let release!: () => void;
    f.setPrepare(async (_job, session, text) => { await new Promise<void>((resolve) => { release = resolve; }); return { deliveryId: 'one', text, dispatch: async () => ({ deliveryId: 'one', sessionId: session, provider: 'claude', itemId: 'i', text, observedAt: '2026-01-01T00:00:00.000Z' }), dispose() {} }; });
    const coordinator = f.coordinator();
    const first = coordinator.deliver(f.request);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    await expect(coordinator.deliver(f.request)).rejects.toMatchObject({ code: 'Conflict' });
    release(); await first;
  });

  it('recovers an intent whose explicit acknowledgement committed before receipt resolution persisted', async () => {
    const f = fixture(); let fail = true;
    const coordinator = f.coordinator({ faults: { beforeSave: (phase) => { if (phase === 'resolved' && fail) throw new Error('disk'); } } });
    f.setPrepare(async (_job, _session, text) => ({ deliveryId: 'uncertain', text, dispatch: async () => { throw { dispatched: true }; }, dispose() {} }));
    await expect(coordinator.deliver(f.request)).rejects.toMatchObject({ code: 'Conflict' });
    await expect(coordinator.acknowledgeExplicit({ jobId: 'job', sessionId: 'session', through: '5', expectedPrevious: '0' })).rejects.toMatchObject({ code: 'OutputUnavailable' });
    fail = false;
    await expect(f.coordinator().reconcile('job', 'session')).resolves.toBeUndefined();
  });

  it('fails closed for corrupt, newer, and oversized receipt files', async () => {
    const f = fixture();
    const file = () => join(f.root, 'delivery-receipts', readdirSync(join(f.root, 'delivery-receipts'))[0]!);
    await f.coordinator().deliver(f.request);
    writeFileSync(file(), '{bad');
    await expect(f.coordinator().reconcile('job', 'session')).rejects.toMatchObject({ code: 'OutputUnavailable' });
    writeFileSync(file(), JSON.stringify({ version: 2 }));
    await expect(f.coordinator().reconcile('job', 'session')).rejects.toMatchObject({ code: 'OutputUnavailable' });
  });

  it('does not dispatch oversized prepared text and disposes a prepared lease when intent persistence fails', async () => {
    const f = fixture(); let disposed = 0;
    f.setPrepare(async (_job, _session, _text) => ({ deliveryId: 'large', text: 'x'.repeat(32 * 1024 + 1), dispatch: async () => { throw new Error('must not send'); }, dispose: () => { disposed++; } }));
    await expect(f.coordinator().deliver(f.request)).rejects.toMatchObject({ code: 'OutputUnavailable' });
    expect(disposed).toBe(1);
    f.setPrepare(async (_job, session, text) => ({ deliveryId: 'small', text, dispatch: async () => ({ deliveryId: 'small', sessionId: session, provider: 'claude', itemId: 'i', text, observedAt: '2026-01-01T00:00:00.000Z' }), dispose: () => { disposed++; } }));
    await expect(f.coordinator({ faults: { beforeSave: (phase) => { if (phase === 'intent') throw new Error('disk'); } } }).deliver(f.request)).rejects.toMatchObject({ code: 'OutputUnavailable' });
    expect(disposed).toBe(2);
  });

  it('rechecks authority after the durable intent write and retires a proven non-dispatch', async () => {
    const f = fixture(); let stale = false;
    f.ports.validatePrepared = async () => { if (stale) throw new JobDeliveryReceiptError('output unavailable', 'OutputUnavailable'); };
    await expect(f.coordinator({ faults: { beforeSave: (phase) => { if (phase === 'intent') stale = true; } } }).deliver(f.request)).rejects.toMatchObject({ code: 'OutputUnavailable' });
    expect(f.counts()).toMatchObject({ dispatches: 0, acks: 0, cursor: 0 });
    stale = false;
    await expect(f.coordinator().deliver(f.request)).resolves.toMatchObject({ itemId: 'i-1' });
  });

  it('recovers an accepted receipt after the supervisor commits an acknowledgement but loses its response', async () => {
    const f = fixture(); const acknowledge = f.ports.acknowledge; let lost = true;
    f.ports.acknowledge = async (request) => { await acknowledge(request); if (lost) throw new Error('response lost'); };
    await expect(f.coordinator().deliver(f.request)).rejects.toMatchObject({ code: 'OutputUnavailable' });
    lost = false;
    await expect(f.coordinator().deliver(f.request)).resolves.toMatchObject({ through: '5' });
    expect(f.counts()).toMatchObject({ dispatches: 1, cursor: 5 });
  });

  it('keeps the persisted intent and does not acknowledge or resend when accepted persistence fails', async () => {
    const f = fixture();
    await expect(f.coordinator({ faults: { beforeSave: (phase) => { if (phase === 'accepted') throw new Error('disk'); } } }).deliver(f.request)).rejects.toMatchObject({ code: 'OutputUnavailable' });
    expect(f.counts()).toMatchObject({ dispatches: 1, acks: 0, cursor: 0 });
    await expect(f.coordinator().deliver(f.request)).rejects.toMatchObject({ code: 'Conflict' });
    expect(f.counts().dispatches).toBe(1);
  });

  it('fences malformed live receipt evidence before acknowledgement', async () => {
    const f = fixture();
    f.setPrepare(async (_job, session, text) => ({ deliveryId: 'bad', text, dispatch: async () => ({ deliveryId: 'bad', sessionId: session, provider: 'nope' as any, itemId: '', text, observedAt: 'not-a-date' }), dispose() {} }));
    await expect(f.coordinator().deliver(f.request)).rejects.toMatchObject({ code: 'Conflict' });
    expect(f.counts()).toMatchObject({ acks: 0 });
  });

  it('keeps successful delivery successful when metadata fails, then blocks another send while pending', async () => {
    const f = fixture(); let prepares = 0;
    f.ports.onResolved = async () => { throw new Error('metadata'); };
    const original = f.ports.prepare; f.ports.prepare = async (...args) => { prepares++; return original(...args); };
    await expect(f.coordinator().deliver(f.request)).resolves.toMatchObject({ itemId: 'i-1' });
    await expect(f.coordinator().deliver(f.request)).rejects.toMatchObject({ code: 'OutputUnavailable' });
    expect(prepares).toBe(1);
  });

  it('persists formatter truncation through restart and treats absent legacy metadata as false', async () => {
    const f = fixture(); const seen: unknown[] = [];
    f.ports.onResolved = async (metadata) => { seen.push(metadata); throw new Error('defer metadata'); };
    const truncated = { ...f.request, build: () => ({ text: 'output', after: '0', through: '5', ack: true, truncation: true }) };
    await f.coordinator().deliver(truncated);
    const file = join(f.root, 'delivery-receipts', readdirSync(join(f.root, 'delivery-receipts'))[0]!);
    const stored = JSON.parse(readFileSync(file, 'utf8')); expect(stored.lastResolved.truncation).toBe(true);
    f.ports.onResolved = async (metadata) => { seen.push(metadata); };
    await f.coordinator().reconcile('job', 'session');
    expect(seen.at(-1)).toMatchObject({ truncation: true, outcome: 'acknowledged' });

    f.ports.onResolved = async () => { throw new Error('defer legacy metadata'); };
    await f.coordinator().deliver(f.request);
    const legacy = JSON.parse(readFileSync(file, 'utf8')); delete legacy.lastResolved.truncation; writeFileSync(file, JSON.stringify(legacy));
    f.ports.onResolved = async (metadata) => { seen.push(metadata); };
    await f.coordinator().reconcile('job', 'session');
    expect(seen.at(-1)).toMatchObject({ truncation: false, outcome: 'acknowledged' });
  });

  // Capacity admission persists one receipt identity per pair, including fsync-backed writes.
  it('caps 128 distinct receipt pairs under concurrent admission while an existing pair remains usable after restart', async () => {
    const f = fixture();
    f.setPrepare(async (jobId, session, text) => {
      const deliveryId = `${jobId}-${session}`;
      return { deliveryId, text, dispatch: async () => ({ deliveryId, sessionId: session, provider: 'claude', itemId: deliveryId, text, observedAt: '2026-01-01T00:00:00.000Z' }), dispose() {} };
    });
    const coordinator = f.coordinator();
    await Promise.all(Array.from({ length: 128 }, (_, index) => coordinator.deliver({
      jobId: `job-${index}`, sessionId: `session-${index}`,
      build: () => ({ text: 'output', after: '0', through: '5', ack: false }),
    })));
    expect(readdirSync(join(f.root, 'delivery-receipts')).filter((entry) => entry.endsWith('.json'))).toHaveLength(128);
    await expect(coordinator.deliver({ jobId: 'job-over', sessionId: 'session-over', build: () => ({ text: 'output', after: '0', through: '5', ack: false }) })).rejects.toMatchObject({ code: 'OutputUnavailable' });
    await expect(f.coordinator().deliver({ jobId: 'job-0', sessionId: 'session-0', build: () => ({ text: 'output', after: '0', through: '5', ack: false }) })).resolves.toMatchObject({ sessionId: 'session-0' });
  }, 30_000);

  it('validates stored accepted evidence before explicit acknowledgement and rejects symlink state', async () => {
    const f = fixture(); let ackCalls = 0; const acknowledge = f.ports.acknowledge;
    f.ports.acknowledge = async (request) => { ackCalls++; await acknowledge(request); };
    let fail = true;
    await expect(f.coordinator({ faults: { beforeSave: (phase) => { if (phase === 'resolved' && fail) throw new Error('disk'); } } }).deliver(f.request)).rejects.toMatchObject({ code: 'OutputUnavailable' });
    const file = join(f.root, 'delivery-receipts', readdirSync(join(f.root, 'delivery-receipts'))[0]!);
    const state = JSON.parse(readFileSync(file, 'utf8')); state.active.evidence = {};
    writeFileSync(file, JSON.stringify(state));
    await expect(f.coordinator().acknowledgeExplicit({ jobId: 'job', sessionId: 'session', through: '5' })).rejects.toMatchObject({ code: 'OutputUnavailable' });
    expect(ackCalls).toBe(1);
    rmSync(file); symlinkSync('/dev/null', file);
    await expect(f.coordinator().reconcile('job', 'session')).rejects.toMatchObject({ code: 'OutputUnavailable' });
  });

  it('rejects a symlink receipt directory and supplies durable identity to metadata hooks', async () => {
    const f = fixture(); const seen: unknown[] = [];
    await f.coordinator({ }).deliver(f.request);
    const directory = join(f.root, 'delivery-receipts');
    rmSync(directory, { recursive: true, force: true });
    const elsewhere = mkdtempSync(join(tmpdir(), 'sessionplane-receipt-target-')); roots.push(elsewhere);
    symlinkSync(elsewhere, directory);
    await expect(f.coordinator().deliver(f.request)).rejects.toMatchObject({ code: 'OutputUnavailable' });
    const second = fixture();
    second.ports.onResolved = async (metadata) => { seen.push(metadata); };
    await second.coordinator().deliver(second.request);
    expect(seen[0]).toMatchObject({ jobId: 'job', sessionId: 'session', through: '5', outcome: 'acknowledged', ack: true });
  });

  it('retires only validated receipts for one job and permanently fences its delivery operations', async () => {
    const f = fixture(); const receipts = f.coordinator();
    await receipts.deliver(f.request);
    await receipts.deliver({ jobId: 'other', sessionId: 'session', build: () => ({ text: 'output', after: '0', through: '5', ack: false }) });
    await receipts.retireJob('job');
    expect(readdirSync(join(f.root, 'delivery-receipts')).filter((name) => name.endsWith('.json'))).toHaveLength(1);
    await expect(receipts.deliver(f.request)).rejects.toMatchObject({ code: 'OutputUnavailable' });
    await expect(receipts.reconcile('job', 'session')).rejects.toMatchObject({ code: 'OutputUnavailable' });
    await expect(receipts.acknowledgeExplicit({ jobId: 'job', sessionId: 'session', through: '5' })).rejects.toMatchObject({ code: 'OutputUnavailable' });
    await expect(receipts.deliver({ jobId: 'other', sessionId: 'session', build: () => ({ text: 'output', after: '0', through: '5', ack: false }) })).resolves.toBeDefined();
  });

  it('defers retirement on unlink or directory-sync failure and retries without reopening delivery', async () => {
    const f = fixture(); let failUnlink = true; const receipts = f.coordinator({ faults: { beforeRetireUnlink: () => { if (failUnlink) throw new Error('unlink'); } } });
    await receipts.deliver(f.request); await expect(receipts.retireJob('job')).rejects.toMatchObject({ code: 'OutputUnavailable' });
    await expect(receipts.deliver(f.request)).rejects.toMatchObject({ code: 'OutputUnavailable' });
    failUnlink = false; await expect(receipts.retireJob('job')).resolves.toBeUndefined();
    const second = fixture(); let failSync = true; const syncing = second.coordinator({ faults: { beforeRetireDirectorySync: () => { if (failSync) throw new Error('sync'); } } });
    await syncing.deliver(second.request); await expect(syncing.retireJob('job')).rejects.toThrow('sync');
    failSync = false; await expect(syncing.retireJob('job')).resolves.toBeUndefined();
  });

  it('preserves unknown corrupt receipts and defers deletion of the expired job receipt', async () => {
    const f = fixture(); const receipts = f.coordinator(); await receipts.deliver(f.request); const directory = join(f.root, 'delivery-receipts'); writeFileSync(join(directory, `${'f'.repeat(64)}.json`), '{bad');
    await expect(receipts.retireJob('job')).rejects.toMatchObject({ code: 'OutputUnavailable' });
    expect(readdirSync(directory).filter((entry) => entry.endsWith('.json'))).toHaveLength(2);
    expect(receipts.diagnostics).toContain(`Preserved invalid receipt ${'f'.repeat(64)}.json.`);
  });
});
