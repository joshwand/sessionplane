// Durable coordinator for expiry. This deliberately owns neither processes nor
// receipts: runtime wiring supplies those effects through narrow proof ports.
import { constants } from 'node:fs';
import { lstat, mkdir, open, opendir, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { JobRegistry, type RetirementIntent } from './job-registry.js';
import type { OutputGrant } from './job-output-budget.js';

const MAX_JOURNALS = 32;
const MAX_BYTES = 8 * 1024;
type Phase = 'prepared' | 'owner-retired' | 'quarantined' | 'cleaned' | 'released';
export type RetirementResource = Readonly<{ identity: string; grant: OutputGrant }>;
type Journal = { version: 1; jobId: string; intent: RetirementIntent; resource: RetirementResource; phase: Phase; quarantinePath?: string };

export interface JobRetirementPorts {
  /** Resolves only durable, validated owner identity and exact current grant. */
  resource(jobId: string): Promise<RetirementResource | undefined>;
  /** Gates delivery, reads and capture, then waits for their in-flight work. */
  quiesce(jobId: string): Promise<void>;
  /** Managed paths drain authenticated writers; observed paths only stop polling. */
  retireOwner(jobId: string, resource: RetirementResource): Promise<{ kind: 'retired' }>;
  invalidate(jobId: string): Promise<void>;
  retireReceipts(jobId: string): Promise<void>;
  deleteQuarantine(path: string): Promise<void>;
  release(resource: RetirementResource): Promise<void>;
}

/** One explicit bounded maintenance step. Callers choose scheduling and admission. */
export class JobRetirementService {
  private queue = Promise.resolve();
  constructor(private readonly root: string, private readonly registry: JobRegistry, private readonly ports: JobRetirementPorts) {}

  runOne(): Promise<boolean> { return this.serial(async () => {
    const journal = await this.firstJournal();
    if (journal) { await this.resume(journal); return true; }
    // Registry intents can survive a crash before this coordinator's journal.
    const pending = this.registry.retirementIntents()[0];
    if (pending) { await this.startOrResume(pending); return true; }
    for (const job of this.registry.list().jobs) {
      if (!isTerminal(job.state) || !job.finishedAt) continue;
      let intent: RetirementIntent | undefined;
      try { intent = await this.registry.beginRetirement(job.jobId); }
      catch { /* Not old enough or otherwise ineligible: healthy jobs remain readable. */ }
      if (intent) { await this.startOrResume(intent); return true; }
    }
    return false;
  }); }

  private async startOrResume(intent: RetirementIntent): Promise<void> {
    const resource = await this.ports.resource(intent.jobId);
    if (!resource) throw new Error(`Retirement resource for ${intent.jobId} is unavailable.`);
    await this.resume({ version: 1, jobId: intent.jobId, intent, resource, phase: 'prepared' });
  }
  private async resume(journal: Journal): Promise<void> {
    if (journal.phase === 'prepared') {
      await this.save(journal); // durable gate before any owner operation
      await this.ports.quiesce(journal.jobId);
      const proof = await this.ports.retireOwner(journal.jobId, journal.resource);
      if (proof.kind !== 'retired') throw new Error('Owner retirement was not proven.');
      journal.phase = 'owner-retired'; await this.save(journal);
    }
    if (journal.phase === 'owner-retired') {
      const removed = await this.registry.completeRetirement(journal.intent, { kind: 'owner-retired', verifiedAt: new Date().toISOString() });
      journal.phase = 'quarantined'; journal.quarantinePath = removed.quarantinePath; await this.save(journal);
    }
    if (journal.phase === 'quarantined') {
      if (!journal.quarantinePath) throw new Error('Quarantine path is missing.');
      await this.ports.invalidate(journal.jobId); await this.ports.retireReceipts(journal.jobId);
      await this.ports.deleteQuarantine(journal.quarantinePath);
      journal.phase = 'cleaned'; await this.save(journal);
    }
    if (journal.phase === 'cleaned') { await this.ports.release(journal.resource); journal.phase = 'released'; await this.save(journal); }
    if (journal.phase === 'released') { await this.registry.finishRetirementCleanup(journal.jobId); await this.remove(journal.jobId); }
  }
  private directory(): string { return join(this.root, 'job-retirement-service'); }
  private path(jobId: string): string { if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(jobId)) throw new Error('Invalid retirement job id.'); return join(this.directory(), `${jobId}.json`); }
  private async firstJournal(): Promise<Journal | undefined> {
    const directory = this.directory(); let dir: Awaited<ReturnType<typeof opendir>> | undefined;
    try { const info = await lstat(directory); if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('unsafe retirement service directory'); dir = await opendir(directory); let count = 0;
      let first: Journal | undefined;
      for await (const entry of dir) { if (++count > MAX_JOURNALS) throw new Error('retirement service journal exceeds bound'); if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.endsWith('.json')) throw new Error('unsafe retirement service journal'); first ??= await this.read(join(directory, entry.name)); }
      return first;
    } catch (error: any) { if (error?.code === 'ENOENT') return undefined; throw error; }
    finally { await dir?.close().catch(() => undefined); }
  }
  private async read(path: string): Promise<Journal> { const info = await lstat(path); if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_BYTES) throw new Error('invalid retirement service journal'); const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW); try { const value: unknown = JSON.parse(await file.readFile({ encoding: 'utf8' })); return validate(value); } finally { await file.close(); } }
  private async save(journal: Journal): Promise<void> { const path = this.path(journal.jobId); const directory = dirname(path); await mkdir(directory, { recursive: true, mode: 0o700 }); const info = await lstat(directory); if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('unsafe retirement service directory'); try { const existing = await lstat(path); if (!existing.isFile() || existing.isSymbolicLink() || existing.size > MAX_BYTES) throw new Error('unsafe retirement service journal'); } catch (error: any) { if (error?.code !== 'ENOENT') throw error; await this.assertJournalCapacity(directory); } const contents = JSON.stringify(validate(journal)); if (Buffer.byteLength(contents) > MAX_BYTES) throw new Error('retirement service journal too large'); const temp = `${path}.${randomUUID()}.tmp`; let file: Awaited<ReturnType<typeof open>> | undefined; try { file = await open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600); await file.writeFile(contents); await file.sync(); await file.close(); file = undefined; await rename(temp, path); await sync(directory); } catch (error) { await file?.close().catch(() => undefined); await unlink(temp).catch(() => undefined); throw error; } }
  private async assertJournalCapacity(directory: string): Promise<void> { const dir = await opendir(directory); try { let count = 0; for await (const entry of dir) { if (++count > MAX_JOURNALS) throw new Error('retirement service journal exceeds bound'); if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.endsWith('.json')) throw new Error('unsafe retirement service journal'); } if (count >= MAX_JOURNALS) throw new Error('retirement service journal capacity reached'); } finally { await dir.close().catch(() => undefined); } }
  private async remove(jobId: string): Promise<void> { try { await unlink(this.path(jobId)); } catch (error: any) { if (error?.code !== 'ENOENT') throw error; } await sync(this.directory()); }
  private serial<T>(work: () => Promise<T>): Promise<T> { const result = this.queue.then(work, work); this.queue = result.then(() => undefined, () => undefined); return result; }
}
function isTerminal(state: string): boolean { return state === 'exited' || state === 'failed' || state === 'stopped' || state === 'lost'; }
function validate(value: unknown): Journal { const j = value as Journal; if (!j || typeof j !== 'object' || j.version !== 1 || typeof j.jobId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(j.jobId) || !j.intent || j.intent.jobId !== j.jobId || !j.resource || typeof j.resource.identity !== 'string' || j.resource.identity.length < 1 || j.resource.identity.length > 512 || !j.resource.grant || j.resource.grant.identity !== j.resource.identity || !['prepared', 'owner-retired', 'quarantined', 'cleaned', 'released'].includes(j.phase) || (j.quarantinePath !== undefined && (typeof j.quarantinePath !== 'string' || !j.quarantinePath))) throw new Error('invalid retirement service journal'); return j; }
async function sync(path: string): Promise<void> { const dir = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW); try { await dir.sync(); } finally { await dir.close(); } }
