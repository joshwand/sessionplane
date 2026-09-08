import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { JobRegistry, JobRegistryError, jobRecordPath } from '../src/job-registry.js';

async function home() { return mkdtemp(join(tmpdir(), 'vsagent-job-registry-')); }
async function store(dir?: string, options: ConstructorParameters<typeof JobRegistry>[1] = {}) { const root = dir ?? await home(); const registry = new JobRegistry(root, { daemonBuild: 'test-build', ...options }); await registry.load(); return { dir: root, registry }; }
const input = (extra: Record<string, unknown> = {}) => ({ jobId: 'job-one', kind: 'shell' as const, ownership: 'managed' as const, label: 'Compile', provenance: { createdBy: 'user' as const, sessionId: 'root' }, ...extra });

describe('JobRegistry', () => {
  it('persists immutable creation provenance, lifecycle revisions, and isolated snapshots', async () => {
    let now = 0; const { dir, registry } = await store(undefined, { now: () => new Date(++now * 1_000) });
    const created = await registry.create(input()); const snapshot = registry.list();
    const changed = await registry.recordLifecycle(created.jobId, { state: 'running' });
    expect(snapshot.jobs[0]!.state).toBe('starting');
    expect(snapshot.snapshotRevision).toBe('1'); expect(registry.list().snapshotRevision).toBe('2');
    expect(changed.state).toBe('running');
    const raw = JSON.parse(await readFile(jobRecordPath(dir, created.jobId), 'utf8'));
    expect(raw.creation).toEqual({ daemonBuild: 'test-build', schemaVersion: 1 });
    expect(raw.job.revision).toBe('2'); expect(raw.job.provenance.sessionId).toBe('root');
  });

  it('validates exact canonical nested-task provenance, then retains it after reload without provider reads', async () => {
    const ref = { rootSessionId: 'root', taskKey: 'canonical' };
    const { dir, registry } = await store(undefined, { provenanceValidator: { hasTask: (root, task) => root === ref.rootSessionId && task.taskKey === ref.taskKey } });
    await expect(registry.create(input({ provenance: { createdBy: 'agent', sessionId: 'root', task: ref } }))).resolves.toMatchObject({ provenance: { task: ref } });
    const restarted = new JobRegistry(dir, { provenanceValidator: { hasTask: () => false } }); await restarted.load();
    expect(restarted.get('job-one')?.provenance.task).toEqual(ref);
    await expect(registry.create(input({ jobId: 'bad', provenance: { createdBy: 'agent', sessionId: 'different', task: ref } }))).rejects.toMatchObject({ code: 'JobRegistryProvenanceInvalid' });
  });

  it('captures create input before an awaited provenance validator can observe caller mutation', async () => {
    let release!: () => void; const gate = new Promise<void>((resolve) => { release = resolve; });
    const { registry } = await store(undefined, { provenanceValidator: { hasTask: async () => { await gate; return true; } } });
    const request = input({ provenance: { createdBy: 'agent', sessionId: 'root', task: { rootSessionId: 'root', taskKey: 'task' } } });
    const pending = registry.create(request); request.label = 'mutated'; release();
    await expect(pending).resolves.toMatchObject({ label: 'Compile' });
  });

  it('does not publish failed metadata writes and permanently consumes their prepared revision', async () => {
    const dir = await home(); let fail = true;
    const registry = new JobRegistry(dir, { persist: async (path, contents) => { if (fail) throw new Error('disk full'); await writeFile(path, contents); } }); await registry.load();
    await expect(registry.create(input())).rejects.toThrow('disk full'); expect(registry.list().jobs).toEqual([]);
    fail = false; const next = await registry.create(input({ jobId: 'job-two' }));
    expect(JSON.parse(await readFile(jobRecordPath(dir, 'job-two'), 'utf8')).job.revision).toBe('2'); expect(next.jobId).toBe('job-two');
  });

  it('keeps a post-rename audit failure canonical and recovers its missing commit on reload', async () => {
    const dir = await home(); let appends = 0;
    const registry = new JobRegistry(dir, { appendAudit: async (path, line) => { appends++; if (appends === 2) throw new Error('interrupted audit'); await writeFile(path, line, { flag: 'a' }); } }); await registry.load();
    await expect(registry.create(input())).resolves.toMatchObject({ jobId: 'job-one' });
    expect(JSON.parse(await readFile(jobRecordPath(dir, 'job-one'), 'utf8')).job.revision).toBe('1');
    await expect(registry.create(input({ jobId: 'job-two' }))).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
    const restarted = new JobRegistry(dir); await restarted.load();
    expect(restarted.get('job-one')).toMatchObject({ state: 'unknown', control: { canStop: false } });
    expect((await readFile(join(dir, 'jobs', 'job-one', 'events.jsonl'), 'utf8')).match(/"type":"commit"/g)).toHaveLength(1);
  });

  it('retains an orphan prepare and a torn final audit tail without allowing writes', async () => {
    const { dir, registry } = await store();
    await registry.create(input()); const audit = join(dir, 'jobs', 'job-one', 'events.jsonl');
    await writeFile(audit, `${await readFile(audit, 'utf8')}\n{"version":1`, 'utf8');
    const restarted = new JobRegistry(dir); await restarted.load();
    expect(restarted.get('job-one')?.jobId).toBe('job-one');
    await expect(restarted.create(input({ jobId: 'job-two' }))).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
  });

  it('rejects newer schema and unsafe entries without mutating records or exposing unknown secret fields', async () => {
    const { dir, registry } = await store(); await registry.create(input()); const path = jobRecordPath(dir, 'job-one'); const before = JSON.parse(await readFile(path, 'utf8')); before.version = 2; before.job.env = { TOKEN: 'secret' }; await writeFile(path, JSON.stringify(before));
    const tooNew = new JobRegistry(dir); await expect(tooNew.load()).rejects.toMatchObject({ code: 'JobRegistrySchemaTooNew' });
    await expect(tooNew.create(input({ jobId: 'job-two' }))).rejects.toBeInstanceOf(JobRegistryError);
    expect((await readFile(path, 'utf8')).includes('secret')).toBe(true);
    const safeDir = await home(); await mkdir(join(safeDir, 'jobs'), { recursive: true }); await symlink('/tmp', join(safeDir, 'jobs', 'escape')); const safe = new JobRegistry(safeDir); await safe.load(); expect(safe.list().jobs).toEqual([]);
  });

  it('treats a lifecycle/audit mismatch and root symlink as recovery-required without writes', async () => {
    const { dir, registry } = await store(); await registry.create(input()); const path = jobRecordPath(dir, 'job-one'); const changed = JSON.parse(await readFile(path, 'utf8')); changed.job.state = 'running'; await writeFile(path, JSON.stringify(changed));
    const mismatched = new JobRegistry(dir); await mismatched.load(); await expect(mismatched.create(input({ jobId: 'job-two' }))).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
    const linkedHome = await home(); await symlink('/tmp', join(linkedHome, 'jobs')); const linked = new JobRegistry(linkedHome); await expect(linked.load()).rejects.toMatchObject({ code: 'JobRegistryInvalid' }); await expect(linked.create(input())).rejects.toMatchObject({ code: 'JobRegistryNotLoaded' });
  });

  it('rejects a newer schema before requiring old-record fields', async () => {
    const dir = await home(); await mkdir(join(dir, 'jobs', 'job-one'), { recursive: true }); const path = jobRecordPath(dir, 'job-one'); await writeFile(path, JSON.stringify({ version: 2, unrecognized: true }));
    const registry = new JobRegistry(dir); await expect(registry.load()).rejects.toMatchObject({ code: 'JobRegistrySchemaTooNew' }); expect(await readFile(path, 'utf8')).toContain('unrecognized');
  });
});
