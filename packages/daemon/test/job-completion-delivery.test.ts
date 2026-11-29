import { describe, expect, it, vi } from 'vitest';
import type { DetachedJob } from '@sessionplane/protocol';
import { JobCompletionDelivery, type JobCompletionPorts } from '../src/job-completion-delivery.js';
import type { CompletionDeliveryOutcome } from '../src/job-delivery-receipts.js';

function fixture(states: DetachedJob['state'][] = ['exited']) {
  const jobs = states.map((state, i) => ({ jobId: `job-${i}`, ownership: 'managed', state, provenance: { sessionId: 'origin' }, completion: { state: 'pending' } }) as DetachedJob);
  const outcomes = new Map<string, CompletionDeliveryOutcome>();
  let unavailable: string | undefined;
  const ports: JobCompletionPorts = {
    jobs: () => jobs, get: (id) => jobs.find(j => j.jobId === id),
    unavailableReason: () => unavailable,
    outcome: async id => outcomes.get(id),
    deliver: vi.fn(async (job, _session, completionId) => { outcomes.set(job.jobId, { completionId, deliveryId: 'delivery', through: 'g0:0', outcome: 'confirmed', evidence: { itemId: 'visible', observedAt: '2026-09-17T00:00:00Z', provider: 'claude' } }); }),
    update: vi.fn(async (id, completion) => { jobs.find(j => j.jobId === id)!.completion = completion; }),
  };
  const coordinator = new JobCompletionDelivery(ports);
  return { jobs, outcomes, ports, coordinator, availability: (reason?: string) => { unavailable = reason; } };
}

describe('creation-time completion delivery', () => {
  it('delivers verified exit/failure/stop but never unknown, lost, live or legacy work', async () => {
    const f = fixture(['exited', 'failed', 'stopped', 'unknown', 'lost', 'running', 'exited', 'exited']);
    delete f.jobs[6]!.completion; f.jobs[7]!.ownership = 'observed';
    f.coordinator.request(); await f.coordinator.drain();
    expect(f.ports.deliver).toHaveBeenCalledTimes(3);
    expect(f.jobs.slice(0, 3).map(j => j.completion?.state)).toEqual(['delivered', 'delivered', 'delivered']);
    expect(vi.mocked(f.ports.deliver).mock.calls.map(call => call[1])).toEqual(['origin', 'origin', 'origin']);
  });

  it('waits for unattached and busy targets, then sends on an availability event', async () => {
    const f = fixture(); f.availability('Waiting for attachment');
    f.coordinator.request(); await f.coordinator.drain();
    expect(f.jobs[0]!.completion).toEqual({ state: 'pending', reason: 'Waiting for attachment' });
    f.availability('Waiting for idle'); f.coordinator.request(); await f.coordinator.drain();
    expect(f.ports.deliver).not.toHaveBeenCalled();
    f.availability(); f.coordinator.request(); await f.coordinator.drain();
    expect(f.ports.deliver).toHaveBeenCalledTimes(1);
    f.coordinator.request(); await f.coordinator.drain();
    expect(f.ports.deliver).toHaveBeenCalledTimes(1);
  });

  it('repairs confirmed and uncertain projections after recovery without dispatch', async () => {
    const f = fixture(['exited', 'exited']);
    f.outcomes.set('job-0', { completionId: 'job-0', deliveryId: 'old', through: 'g0:0', outcome: 'confirmed' });
    f.outcomes.set('job-1', { completionId: 'job-1', deliveryId: 'old', through: 'g0:0', outcome: 'uncertain' });
    f.availability('Not attached'); f.coordinator.request(); await f.coordinator.drain();
    expect(f.jobs[0]!.completion?.state).toBe('delivered');
    expect(f.jobs[1]!.completion).toMatchObject({ state: 'failed', reason: expect.stringContaining('will not be sent again') });
    f.coordinator.request(); await f.coordinator.drain();
    expect(f.ports.deliver).not.toHaveBeenCalled();
  });

  it('leaves a pre-dispatch refusal pending and retries on a later event', async () => {
    const f = fixture(); vi.mocked(f.ports.deliver).mockRejectedValueOnce(new Error('manual admission conflict'));
    f.coordinator.request(); await f.coordinator.drain();
    expect(f.jobs[0]!.completion?.state).toBe('pending');
    f.coordinator.request(); await f.coordinator.drain();
    expect(f.jobs[0]!.completion?.state).toBe('delivered');
  });

  it('records an uncertain send as failure and never retries it', async () => {
    const f = fixture(); vi.mocked(f.ports.deliver).mockImplementation(async job => {
      f.outcomes.set(job.jobId, { completionId: job.jobId, deliveryId: 'maybe', through: 'g0:0', outcome: 'uncertain' });
      throw new Error('provider timeout');
    });
    f.coordinator.request(); await f.coordinator.drain();
    f.coordinator.request(); await f.coordinator.drain();
    expect(f.ports.deliver).toHaveBeenCalledTimes(1);
    expect(f.jobs[0]!.completion?.state).toBe('failed');
  });

  it('coalesces reentrant events and delivers the next job after the target becomes idle', async () => {
    const f = fixture(['exited', 'exited']); const deliver = f.ports.deliver;
    f.ports.deliver = vi.fn(async (...args) => { f.coordinator.request(); f.availability('Busy'); return deliver(...args); });
    f.coordinator.request(); await f.coordinator.drain();
    expect(f.ports.deliver).toHaveBeenCalledTimes(1);
    f.availability(); f.coordinator.request(); await f.coordinator.drain();
    expect(f.ports.deliver).toHaveBeenCalledTimes(2);
  });

  it('fences retirement and shutdown while outcome I/O is in flight', async () => {
    const f = fixture(); let release!: () => void;
    f.ports.outcome = async () => { await new Promise<void>(resolve => { release = resolve; }); return undefined; };
    f.coordinator.request(); await Promise.resolve();
    const retiring = f.coordinator.quiesceJob('job-0'); release(); await retiring;
    expect(f.ports.deliver).not.toHaveBeenCalled();
    const g = fixture(); g.coordinator.dispose(); g.coordinator.request(); await g.coordinator.drain();
    expect(g.ports.deliver).not.toHaveBeenCalled();
  });

  it('preserves an event between an empty pass and its cleanup microtask', async () => {
    const f = fixture(['running']);
    f.coordinator.request();
    await Promise.resolve().then(() => { f.jobs[0]!.state = 'exited'; f.coordinator.request(); });
    await f.coordinator.drain();
    expect(f.ports.deliver).toHaveBeenCalledTimes(1);
  });
});
