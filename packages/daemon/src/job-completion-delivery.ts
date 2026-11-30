import type { DetachedJob, DetachedJobCompletion } from '@sessionplane/protocol';
import type { CompletionDeliveryOutcome } from './job-delivery-receipts.js';

export interface JobCompletionPorts {
  jobs(): DetachedJob[];
  get(jobId: string): DetachedJob | undefined;
  unavailableReason(sessionId: string): string | undefined;
  outcome(jobId: string, sessionId: string, completionId: string): Promise<CompletionDeliveryOutcome | undefined>;
  deliver(job: DetachedJob, sessionId: string, completionId: string): Promise<unknown>;
  update(jobId: string, completion: DetachedJobCompletion): Promise<void>;
}

/** Rechecks retained jobs on lifecycle/availability events; receipts own send identity. */
export class JobCompletionDelivery {
  private requested = false;
  private running: Promise<void> | undefined;
  private closed = false;
  private readonly retiring = new Set<string>();
  constructor(private readonly ports: JobCompletionPorts) {}

  request(): void {
    if (this.closed) return;
    this.requested = true;
    this.running ??= Promise.resolve().then(async () => {
      while (this.requested && !this.closed) {
        this.requested = false;
        for (const job of this.ports.jobs()) {
          if (this.closed) break;
          if (!this.eligible(job)) continue;
          await this.attempt(job).catch(() => undefined);
        }
      }
    }).finally(() => {
      this.running = undefined;
      // An availability event may arrive after the final pass resolves but
      // before this cleanup microtask. Preserve that request as another pass.
      if (this.requested && !this.closed) this.request();
    });
  }

  async drain(): Promise<void> { while (this.running !== undefined) await this.running; }
  async quiesceJob(jobId: string): Promise<void> { this.retiring.add(jobId); await this.running; }
  dispose(): void { this.closed = true; this.requested = false; }

  private eligible(job: DetachedJob): boolean {
    return !this.retiring.has(job.jobId) && job.ownership === 'managed' && job.completion !== undefined
      && job.completion.state !== 'delivered' && !!job.provenance.sessionId
      && (job.state === 'exited' || job.state === 'failed' || job.state === 'stopped');
  }

  private async attempt(snapshot: DetachedJob): Promise<void> {
    const jobId = snapshot.jobId;
    const sessionId = snapshot.provenance.sessionId!;
    // A retained job has one immutable origin and one completion, including zero-byte results.
    const completionId = jobId;
    const publishOutcome = async (): Promise<boolean> => {
      const outcome = await this.ports.outcome(jobId, sessionId, completionId);
      if (outcome === undefined) return false;
      await this.update(jobId, outcome.outcome === 'confirmed'
        ? { state: 'delivered', ...(outcome.evidence === undefined ? {} : { deliveredAt: outcome.evidence.observedAt }) }
        : { state: 'failed', reason: 'The result may have been sent but was not confirmed. It will not be sent again automatically.' });
      return true;
    };
    if (await publishOutcome()) return;
    if (this.closed || this.retiring.has(jobId)) return;
    const current = this.ports.get(jobId);
    if (current === undefined || !this.eligible(current)) return;
    const unavailable = this.ports.unavailableReason(sessionId);
    if (unavailable !== undefined) { await this.update(jobId, { state: 'pending', reason: unavailable }); return; }
    try {
      await this.ports.deliver(current, sessionId, completionId);
      if (!await publishOutcome()) await this.update(jobId, { state: 'pending', reason: 'Result delivery is awaiting confirmation.' });
    } catch {
      if (this.closed || this.retiring.has(jobId)) return;
      if (!await publishOutcome()) await this.update(jobId, { state: 'pending', reason: this.ports.unavailableReason(sessionId) ?? 'Result delivery is unavailable. It will be retried when the session becomes available.' });
    }
  }

  private async update(jobId: string, completion: DetachedJobCompletion): Promise<void> {
    if (!this.closed && !this.retiring.has(jobId)) await this.ports.update(jobId, completion);
  }
}
