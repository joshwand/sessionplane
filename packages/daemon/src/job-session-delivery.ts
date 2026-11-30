import { randomUUID } from 'node:crypto';
import type { ChatItem } from '@sessionplane/protocol';
import type { Runner } from './runners/runner.js';

export type JobMessageReceipt = { deliveryId: string; sessionId: string; provider: 'claude' | 'codex'; itemId: string; text: string; observedAt: string };
export class JobSessionDeliveryError extends Error {
  constructor(message: string, readonly code: 'Refused' | 'Ambiguous', readonly dispatched: boolean) { super(message); this.name = 'JobSessionDeliveryError'; }
}
export interface JobMessageFeedLease {
  /** IDs present when this lease was acquired; a replay of one is not receipt evidence. */
  knownItemIds: ReadonlySet<string>;
  subscribe(events: { onAppend(item: ChatItem): void; onReplace(item: ChatItem): void }): () => void;
  release(): void;
}
export interface JobMessageTarget {
  sessionId: string;
  provider: 'claude' | 'codex';
  runner(): Runner | undefined;
  switching(): boolean;
  acquireFeed(): Promise<JobMessageFeedLease>;
  now?: () => Date;
  timeoutMs?: number;
}

export interface JobMessagePrepareOptions {
  signal?: AbortSignal;
}

/**
 * The boundary before durable job-delivery coordination: success means the
 * provider's authoritative feed, not Runner.send(), contains this exact turn.
 */
export class JobSessionDelivery {
  constructor(private readonly target: JobMessageTarget) {}

  async prepare(text: string, options: JobMessagePrepareOptions = {}): Promise<PreparedJobMessage> {
    if (typeof text !== 'string' || !text) throw new JobSessionDeliveryError('Job message text is required.', 'Refused', false);
    if (options.signal?.aborted) throw new JobSessionDeliveryError('Job message preparation was cancelled.', 'Refused', false);
    this.readyRunner();
    const deliveryId = randomUUID();
    const visibleText = `${text}\n\n[sessionplane-delivery:${deliveryId}]`;
    let lease: JobMessageFeedLease;
    const acquiring = Promise.resolve().then(() => this.target.acquireFeed());
    let clearAcquireWait: (() => void) | undefined;
    try {
      const timeout = new Promise<never>((_resolve, reject) => {
        const timer = setTimeout(() => reject(new JobSessionDeliveryError('Target session feed was not ready in time.', 'Refused', false)), this.target.timeoutMs ?? 10_000);
        clearAcquireWait = () => clearTimeout(timer);
      });
      const aborted = new Promise<never>((_resolve, reject) => {
        if (options.signal === undefined) return;
        const onAbort = () => reject(new JobSessionDeliveryError('Job message preparation was cancelled.', 'Refused', false));
        options.signal.addEventListener('abort', onAbort, { once: true });
        const prior = clearAcquireWait;
        clearAcquireWait = () => { prior?.(); options.signal?.removeEventListener('abort', onAbort); };
      });
      lease = await Promise.race([acquiring, timeout, aborted]);
      if (options.signal?.aborted) {
        throw new JobSessionDeliveryError('Job message preparation was cancelled.', 'Refused', false);
      }
    }
    catch (error) {
      void acquiring.then((lateLease) => lateLease.release(), () => undefined);
      if (error instanceof JobSessionDeliveryError) throw error;
      throw new JobSessionDeliveryError('Target session feed is unavailable.', 'Refused', false);
    } finally { clearAcquireWait?.(); }
    let unsubscribe: (() => void) | undefined;
    try {
      const runner = this.readyRunner();
      let resolve!: (receipt: JobMessageReceipt) => void;
      let armed = false;
      const observed = new Promise<JobMessageReceipt>((done) => { resolve = done; });
      unsubscribe = lease.subscribe({
        onAppend: (item) => { if (armed && !lease.knownItemIds.has(item.id) && item.kind === 'user' && item.text === visibleText) resolve(this.receipt(deliveryId, item)); },
        onReplace: (item) => { if (armed && !lease.knownItemIds.has(item.id) && item.kind === 'user' && item.text === visibleText) resolve(this.receipt(deliveryId, item)); },
      });
      return new PreparedJobMessage(this.target, runner, visibleText, deliveryId, observed, () => { armed = true; }, () => { unsubscribe?.(); lease.release(); }, this.target.timeoutMs ?? 10_000, options.signal);
    } catch (error) {
      unsubscribe?.(); lease.release(); throw error;
    }
  }

  private readyRunner(): Runner {
    const runner = this.target.runner();
    if (runner === undefined || runner.status !== 'idle' || this.target.switching())
      throw new JobSessionDeliveryError('Target session is not attached and idle.', 'Refused', false);
    return runner;
  }
  private receipt(deliveryId: string, item: Extract<ChatItem, { kind: 'user' }>): JobMessageReceipt {
    return { deliveryId, sessionId: this.target.sessionId, provider: this.target.provider, itemId: item.id, text: item.text, observedAt: (this.target.now ?? (() => new Date()))().toISOString() };
  }
}

export class PreparedJobMessage {
  private closed = false;
  private started = false;
  private failure: JobSessionDeliveryError | undefined;
  private timeout: ReturnType<typeof setTimeout> | undefined;
  private waitReject: ((error: JobSessionDeliveryError) => void) | undefined;
  private readonly onAbort = () => this.expire('Job message observation was cancelled.');
  constructor(private readonly target: JobMessageTarget, private readonly runner: Runner, readonly text: string, readonly deliveryId: string, private readonly observed: Promise<JobMessageReceipt>, private readonly arm: () => void, private readonly close: () => void, timeoutMs: number, private readonly signal?: AbortSignal) {
    this.timeout = setTimeout(() => this.expire('Job message was not dispatched or observed in time.'), timeoutMs);
    signal?.addEventListener('abort', this.onAbort, { once: true });
  }
  async dispatch(signal?: AbortSignal): Promise<JobMessageReceipt> {
    if (this.failure !== undefined) throw this.failure;
    if (this.closed || this.started) throw new JobSessionDeliveryError('Prepared job message is closed.', 'Refused', false);
    if (signal?.aborted) { this.dispose(); throw new JobSessionDeliveryError('Job message dispatch was cancelled before sending.', 'Refused', false); }
    if (this.target.runner() !== this.runner || this.runner.status !== 'idle' || this.target.switching()) { this.dispose(); throw new JobSessionDeliveryError('Target session changed before sending.', 'Refused', false); }
    this.started = true;
    this.arm();
    try { this.runner.send(this.text); }
    catch { this.finish(); throw new JobSessionDeliveryError('Job message may have been sent but was not confirmed.', 'Ambiguous', true); }
    let removeDispatchAbort: (() => void) | undefined;
    try {
      if (this.failure !== undefined) throw this.failure;
      if (signal?.aborted) throw new JobSessionDeliveryError('Job message was sent but observation was cancelled.', 'Ambiguous', true);
      const abortedAfterSend = new Promise<never>((_resolve, reject) => {
        if (signal === undefined) return;
        const onAbort = () => reject(new JobSessionDeliveryError('Job message was sent but observation was cancelled.', 'Ambiguous', true));
        signal.addEventListener('abort', onAbort, { once: true });
        removeDispatchAbort = () => signal.removeEventListener('abort', onAbort);
      });
      return await Promise.race([
        this.observed,
        new Promise<never>((_resolve, reject) => { this.waitReject = reject; }),
        abortedAfterSend,
      ]);
    } finally { removeDispatchAbort?.(); this.finish(); }
  }
  private expire(message: string): void {
    if (this.closed) return;
    this.failure = new JobSessionDeliveryError(message, this.started ? 'Ambiguous' : 'Refused', this.started);
    this.waitReject?.(this.failure);
    this.dispose();
  }
  dispose(): void {
    if (this.closed) return;
    this.failure ??= new JobSessionDeliveryError(
      this.started ? 'Job message was sent but observation was cancelled.' : 'Prepared job message was cancelled.',
      this.started ? 'Ambiguous' : 'Refused',
      this.started,
    );
    this.waitReject?.(this.failure);
    this.finish();
  }
  private finish(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.timeout !== undefined) clearTimeout(this.timeout);
    this.signal?.removeEventListener('abort', this.onAbort);
    this.close();
  }
}
