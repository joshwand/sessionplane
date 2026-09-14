// Durable coordinator for expiry. This deliberately owns neither processes nor
// receipts: runtime wiring supplies those effects through narrow proof ports.
import { constants } from 'node:fs';
import { lstat, mkdir, open, opendir, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { JobRegistry, type RetirementIntent } from './job-registry.js';
import type { OutputGrant } from './job-output-budget.js';

const MAX_JOURNALS = 32;
const MAX_BYTES = 8 * 1024;
type Phase = 'prepared' | 'owner-retired' | 'quarantined' | 'cleaned' | 'released';
export type RetirementResource = Readonly<{ identity: string; grant: OutputGrant }>;
type Journal = { version: 1; jobId: string; intent: RetirementIntent; resource: RetirementResource; phase: Phase };

export interface JobRetirementPorts {
  /** Resolves only durable, validated owner identity and exact current grant. */
  resource(jobId: string): Promise<RetirementResource | undefined>;
  /** Reads the ledger after an uncertain release; absence proves it committed. */
  currentGrant(ownerId: string): Promise<OutputGrant | undefined>;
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
  private readonly notes: string[] = [];
  private readonly scannedJournalIds = new Set<string>();
  constructor(private readonly root: string, private readonly registry: JobRegistry, private readonly ports: JobRetirementPorts) {}

  runOne(): Promise<boolean> { return this.serial(async () => {
    const journals = await this.journals(); const attempted = new Set(this.scannedJournalIds);
    for (const journal of journals) { try { await this.resume(journal); return true; } catch (error) { this.note(`Deferred ${journal.jobId}: ${String(error)}`); } }
    // Registry intents can survive a crash before this coordinator's journal.
    const pending = this.registry.retirementIntents().find((intent) => !attempted.has(intent.jobId));
    if (pending) { await this.startOrResume(pending); return true; }
    for (const job of this.registry.list().jobs) {
      if (attempted.has(job.jobId) || !isTerminal(job.state) || !job.finishedAt) continue;
      let intent: RetirementIntent | undefined;
      try { intent = await this.registry.beginRetirement(job.jobId); }
      catch { /* Not old enough or otherwise ineligible: healthy jobs remain readable. */ }
      if (intent) { await this.startOrResume(intent); return true; }
    }
    return false;
  }); }
  get diagnostics(): readonly string[] { return [...this.notes]; }

  private async startOrResume(intent: RetirementIntent): Promise<void> {
    const resource = await this.ports.resource(intent.jobId);
    if (!resource) throw new Error(`Retirement resource for ${intent.jobId} is unavailable.`);
    await this.resume({ version: 1, jobId: intent.jobId, intent, resource, phase: 'prepared' });
  }
  private async resume(journal: Journal): Promise<void> {
    validate(journal); if (journal.phase !== 'released') this.assertRegistryIntent(journal);
    if (journal.phase === 'prepared') {
      await this.save(journal); // durable gate before any owner operation
      await this.registry.reserveExternalRetirement(journal.jobId);
      await this.ports.quiesce(journal.jobId);
      await this.assertCurrentGrant(journal.resource, journal.jobId);
      const proof = await this.ports.retireOwner(journal.jobId, journal.resource);
      if (proof.kind !== 'retired') throw new Error('Owner retirement was not proven.');
      journal.phase = 'owner-retired'; await this.save(journal);
    }
    else if (journal.phase !== 'released') await this.ports.quiesce(journal.jobId);
    if (journal.phase === 'owner-retired') {
      const removed = await this.registry.completeRetirement(journal.intent, { kind: 'owner-retired', verifiedAt: new Date().toISOString() });
      if (removed.quarantinePath !== this.quarantinePath(journal.intent)) throw new Error('Registry returned an unexpected quarantine path.');
      journal.phase = 'quarantined'; await this.save(journal);
    }
    if (journal.phase === 'quarantined') {
      await this.ports.invalidate(journal.jobId); await this.ports.retireReceipts(journal.jobId);
      await this.ports.deleteQuarantine(this.quarantinePath(journal.intent));
      journal.phase = 'cleaned'; await this.save(journal);
    }
    if (journal.phase === 'cleaned') { const current = await this.ports.currentGrant(journal.resource.grant.ownerId); if (current !== undefined) { assertExactGrant(current, journal.resource, journal.jobId); await this.ports.release(journal.resource); } journal.phase = 'released'; await this.save(journal); }
    if (journal.phase === 'released') { try { await this.registry.finishRetirementCleanup(journal.jobId); } catch (error: any) { if (error?.code !== 'JobRegistryNotFound') throw error; } await this.remove(journal.jobId); await this.registry.releaseExternalRetirement(journal.jobId); }
  }
  private directory(): string { return join(this.root, 'job-retirement-service'); }
  private path(jobId: string): string { if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(jobId)) throw new Error('Invalid retirement job id.'); return join(this.directory(), `${jobId}.json`); }
  private quarantinePath(intent: RetirementIntent): string { if (!validIntent(intent)) throw new Error('Invalid registry retirement intent.'); return join(this.root, 'job-quarantine', intent.quarantineName); }
  private async journals(): Promise<Journal[]> {
    const directory = this.directory(); let dir: Awaited<ReturnType<typeof opendir>> | undefined;
    try { this.scannedJournalIds.clear(); const info = await lstat(directory); if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('unsafe retirement service directory'); dir = await opendir(directory); let count = 0;
      const result: Journal[] = [];
      for await (const entry of dir) { if (++count > MAX_JOURNALS + 32) throw new Error('retirement service journal exceeds bound'); try { if (await this.isCrashTemp(directory, entry)) continue; } catch (error) { this.note(`Ignored unsafe temporary ${entry.name}: ${String(error)}`); continue; } if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.endsWith('.json')) { this.note(`Ignored unsafe journal entry ${entry.name}.`); continue; } const id = entry.name.slice(0, -5); if (/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id)) this.scannedJournalIds.add(id); try { const journal = await this.read(join(directory, entry.name)); this.scannedJournalIds.add(journal.jobId); if (entry.name !== `${journal.jobId}.json`) throw new Error('journal filename mismatch'); result.push(journal); if (result.length > MAX_JOURNALS) throw new Error('retirement service journal capacity'); } catch (error) { this.note(`Ignored invalid journal ${entry.name}: ${String(error)}`); } }
      return result;
    } catch (error: any) { if (error?.code === 'ENOENT') return []; throw error; }
    finally { await dir?.close().catch(() => undefined); }
  }
  private async read(path: string): Promise<Journal> { const info = await lstat(path); if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_BYTES) throw new Error('invalid retirement service journal'); const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW); try { const value: unknown = JSON.parse(await file.readFile({ encoding: 'utf8' })); return validate(value); } finally { await file.close(); } }
  private async isCrashTemp(directory: string, entry: import('node:fs').Dirent): Promise<boolean> { if (!new RegExp(`^[A-Za-z0-9][A-Za-z0-9_-]{0,127}\\.json\\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.tmp$`).test(entry.name)) return false; const info = await lstat(join(directory, entry.name)); if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_BYTES) throw new Error('unsafe retirement service temporary'); return true; }
  private async save(journal: Journal): Promise<void> { const path = this.path(journal.jobId); const directory = dirname(path); await mkdir(directory, { recursive: true, mode: 0o700 }); const info = await lstat(directory); if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('unsafe retirement service directory'); try { const existing = await lstat(path); if (!existing.isFile() || existing.isSymbolicLink() || existing.size > MAX_BYTES) throw new Error('unsafe retirement service journal'); } catch (error: any) { if (error?.code !== 'ENOENT') throw error; await this.assertJournalCapacity(directory); } const contents = JSON.stringify(validate(journal)); if (Buffer.byteLength(contents) > MAX_BYTES) throw new Error('retirement service journal too large'); const temp = `${path}.${randomUUID()}.tmp`; let file: Awaited<ReturnType<typeof open>> | undefined; try { file = await open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600); await file.writeFile(contents); await file.sync(); await file.close(); file = undefined; await rename(temp, path); await sync(directory); } catch (error) { await file?.close().catch(() => undefined); await unlink(temp).catch(() => undefined); throw error; } }
  private async assertJournalCapacity(directory: string): Promise<void> { const dir = await opendir(directory); try { let count = 0; for await (const entry of dir) { if (await this.isCrashTemp(directory, entry)) continue; if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.endsWith('.json')) throw new Error('unsafe retirement service journal'); if (++count > MAX_JOURNALS) throw new Error('retirement service journal exceeds bound'); } if (count >= MAX_JOURNALS) throw new Error('retirement service journal capacity reached'); } finally { await dir.close().catch(() => undefined); } }
  private async remove(jobId: string): Promise<void> { try { await unlink(this.path(jobId)); } catch (error: any) { if (error?.code !== 'ENOENT') throw error; } await sync(this.directory()); }
  private serial<T>(work: () => Promise<T>): Promise<T> { const result = this.queue.then(work, work); this.queue = result.then(() => undefined, () => undefined); return result; }
  private async assertCurrentGrant(resource: RetirementResource, jobId?: string): Promise<void> { const current = await this.ports.currentGrant(resource.grant.ownerId); if (current === undefined) throw new Error('Retirement grant is absent before owner proof.'); assertExactGrant(current, resource, jobId ?? resource.grant.ownerId.slice(4)); }
  private assertRegistryIntent(journal: Journal): void { const current = this.registry.retirementIntents().find((intent) => intent.jobId === journal.jobId); if (!current || !sameIntent(current, journal.intent)) throw new Error('Registry retirement intent does not match coordinator journal.'); }
  private note(message: string): void { if (this.notes.length < 128) this.notes.push(message); }
}
function isTerminal(state: string): boolean { return state === 'exited' || state === 'failed' || state === 'stopped' || state === 'lost'; }
function validate(value: unknown): Journal { const j = value as Journal; if (!j || typeof j !== 'object' || 'quarantinePath' in j || j.version !== 1 || typeof j.jobId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(j.jobId) || !validIntent(j.intent) || j.intent.jobId !== j.jobId || !j.resource || typeof j.resource.identity !== 'string' || j.resource.identity.length < 1 || j.resource.identity.length > 512 || !['prepared', 'owner-retired', 'quarantined', 'cleaned', 'released'].includes(j.phase)) throw new Error('invalid retirement service journal'); assertExactGrant(j.resource.grant, j.resource, j.jobId); return j; }
function validIntent(intent: unknown): intent is RetirementIntent { const value = intent as RetirementIntent; return !!value && typeof value.jobId === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value.jobId) && (value.revision === undefined || /^\d+$/.test(value.revision)) && typeof value.binding === 'string' && /^[a-f0-9]{64}$/.test(value.binding) && typeof value.quarantineName === 'string' && new RegExp(`^${value.jobId}-[A-Za-z0-9_-]{1,220}$`).test(value.quarantineName) && typeof value.createdAt === 'string' && value.createdAt.length > 0 && value.createdAt.length <= 128; }
function sameIntent(current: RetirementIntent, journal: RetirementIntent): boolean { return current.jobId === journal.jobId && current.binding === journal.binding && current.quarantineName === journal.quarantineName && current.createdAt === journal.createdAt && (journal.revision === undefined || journal.revision === current.revision); }
function assertExactGrant(grant: OutputGrant, resource: RetirementResource, jobId: string): void { const expected = resource.grant; const ownerId = `job:${createHash('sha256').update(jobId).digest('hex')}`; if (grant.ownerId !== ownerId || expected.ownerId !== ownerId || grant.identity !== resource.identity || expected.identity !== resource.identity || !Number.isSafeInteger(grant.bytes) || grant.bytes < 0 || grant.bytes > 8 * 1024 * 1024 || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(grant.token) || !Number.isSafeInteger(grant.generation) || grant.generation < 1 || grant.token !== expected.token || grant.generation !== expected.generation || grant.bytes !== expected.bytes) throw new Error('Retirement grant is stale or invalid.'); }
async function sync(path: string): Promise<void> { const dir = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW); try { await dir.sync(); } finally { await dir.close(); } }
