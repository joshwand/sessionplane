import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { JobOutputBudget, JobOutputBudgetError, MAX_AGGREGATE_OUTPUT_GRANT_BYTES, MAX_OWNER_OUTPUT_GRANT_BYTES } from '../src/job-output-budget.js';

const roots: string[] = [];
function root() { const value = mkdtempSync(join(tmpdir(), 'sessionplane-output-budget-')); roots.push(value); return value; }
const owner = (index: number) => ({ ownerId: `owner-${index}`, identity: `pid:${index}:start` });
afterEach(() => { for (const value of roots.splice(0)) rmSync(value, { recursive: true, force: true }); });

describe('durable aggregate output budget', () => {
  // These capacity checks intentionally exercise one fsync-backed durable write
  // per reservation; the timeout is an integration bound for constrained CI.
  it('admits exactly the final aggregate slot under concurrent reservations', async () => {
    const ledger = new JobOutputBudget(root());
    const grants = await Promise.all(Array.from({ length: 16 }, (_, index) => ledger.reserve(owner(index))));
    expect(grants).toHaveLength(16);
    await expect(ledger.reserve(owner(17))).rejects.toMatchObject({ code: 'CapacityExceeded' });
    await expect(ledger.snapshot()).resolves.toMatchObject({ reservedBytes: MAX_AGGREGATE_OUTPUT_GRANT_BYTES, availableBytes: 0 });
  }, 15_000);

  it('survives restart and makes a matching legacy identity idempotent', async () => {
    const directory = root(); const first = new JobOutputBudget(directory);
    const grant = await first.reserve(owner(1));
    const restarted = new JobOutputBudget(directory);
    await expect(restarted.reconcileLegacy({ ...owner(1), bytes: MAX_OWNER_OUTPUT_GRANT_BYTES })).resolves.toEqual(grant);
    await expect(restarted.reserve(owner(1))).resolves.toEqual(grant);
    await expect(restarted.reserve({ ownerId: 'owner-1', identity: 'pid:other' })).rejects.toMatchObject({ code: 'Conflict' });
  });

  it('captures mutable admission, proof, and release arguments before serial work', async () => {
    const ledger = new JobOutputBudget(root()); await ledger.reserve(owner(9));
    const admission = { ...owner(1), bytes: MAX_OWNER_OUTPUT_GRANT_BYTES };
    const admissionPromise = ledger.reserve(admission); admission.bytes = 0; admission.identity = 'changed';
    const grant = await admissionPromise;
    expect(await ledger.get('owner-1')).toEqual(grant);
    const shrink = { grant: { ...grant }, bytes: 1024, proof: { durableCapBytes: 1024, retainedBytes: 0 } };
    const shrunkPromise = ledger.shrink(shrink); shrink.bytes = 0; shrink.proof.durableCapBytes = 0; shrink.grant.token = 'foreign';
    const shrunk = await shrunkPromise;
    expect(shrunk.bytes).toBe(1024);
    const release: { grant: typeof shrunk; proof: { kind: 'retired' | 'positively-absent' } } = { grant: { ...shrunk }, proof: { kind: 'retired' } };
    const released = ledger.release(release); release.grant.token = 'foreign'; release.proof.kind = 'positively-absent';
    await released; await expect(ledger.get('owner-1')).resolves.toBeUndefined();
  });

  it('requires current owner token, identity, and durable-cap proof to shrink or release', async () => {
    const ledger = new JobOutputBudget(root()); const grant = await ledger.reserve(owner(1));
    await expect(ledger.shrink({ grant, bytes: 1024, proof: { durableCapBytes: 2048, retainedBytes: 1 } })).rejects.toMatchObject({ code: 'Conflict' });
    const shrunk = await ledger.shrink({ grant, bytes: 2048, proof: { durableCapBytes: 2048, retainedBytes: 1024 } });
    await expect(ledger.release({ grant, proof: { kind: 'retired' } })).rejects.toMatchObject({ code: 'Conflict' });
    await expect(ledger.release({ grant: { ...shrunk, identity: 'foreign' }, proof: { kind: 'retired' } })).rejects.toMatchObject({ code: 'Conflict' });
    await ledger.release({ grant: shrunk, proof: { kind: 'positively-absent' } });
    await expect(ledger.get('owner-1')).resolves.toBeUndefined();
  });

  it('fails closed for corrupt, newer, oversized, and symlinked ledger storage', async () => {
    const directory = root(); const ledger = new JobOutputBudget(directory); await ledger.reserve(owner(1));
    const path = join(directory, 'job-output-budget.json');
    writeFileSync(path, '{bad'); await expect(new JobOutputBudget(directory).snapshot()).rejects.toMatchObject({ code: 'Unavailable' });
    writeFileSync(path, JSON.stringify({ version: 2 })); await expect(new JobOutputBudget(directory).snapshot()).rejects.toMatchObject({ code: 'Unavailable' });
    writeFileSync(path, 'x'.repeat(64 * 1024 + 1)); await expect(new JobOutputBudget(directory).snapshot()).rejects.toMatchObject({ code: 'Unavailable' });
    rmSync(path); symlinkSync('/dev/null', path); await expect(new JobOutputBudget(directory).snapshot()).rejects.toMatchObject({ code: 'Unavailable' });
  });

  it('bounds zero-byte grant count', async () => {
    const ledger = new JobOutputBudget(root());
    await Promise.all(Array.from({ length: 128 }, (_, index) => ledger.reserve({ ...owner(index), bytes: 0 })));
    await expect(ledger.reserve({ ...owner(129), bytes: 0 })).rejects.toMatchObject({ code: 'CapacityExceeded' });
  }, 15_000);

  it('rejects inherited lookup names', () => {
    const ledger = new JobOutputBudget(root());
    expect(() => ledger.get('constructor')).toThrow(JobOutputBudgetError);
  });

  it('bounds serialized multibyte identities', async () => {
    const directory = root(); const unicode = 'é'.repeat(512); const large = new JobOutputBudget(directory);
    let rejected = false;
    for (let index = 0; index < 128; index++) {
      try { await large.reserve({ ownerId: `wide-${index}`, identity: unicode, bytes: 0 }); }
      catch (error) { expect(error).toMatchObject({ code: 'Unavailable' }); rejected = true; break; }
    }
    expect(rejected).toBe(true);
    await expect(new JobOutputBudget(directory).snapshot()).resolves.toBeDefined();
  }, 15_000);

  it('does not expose an uncommitted grant when durable writes fail', async () => {
    const directory = root(); let fail = true;
    const ledger = new JobOutputBudget(directory, { faults: { beforeSave: () => { if (fail) throw new Error('disk'); } } });
    await expect(ledger.reserve(owner(1))).rejects.toBeInstanceOf(JobOutputBudgetError);
    fail = false;
    const committed = await ledger.reserve(owner(1));
    const before = readFileSync(join(directory, 'job-output-budget.json'), 'utf8');
    fail = true;
    await expect(ledger.shrink({ grant: committed, bytes: 1024, proof: { durableCapBytes: 1024, retainedBytes: 0 } })).rejects.toMatchObject({ code: 'Unavailable' });
    expect(readFileSync(join(directory, 'job-output-budget.json'), 'utf8')).toBe(before);
    await expect(new JobOutputBudget(directory).get('owner-1')).resolves.toEqual(committed);
    await expect(ledger.release({ grant: committed, proof: { kind: 'retired' } })).rejects.toMatchObject({ code: 'Unavailable' });
    await expect(new JobOutputBudget(directory).get('owner-1')).resolves.toEqual(committed);
  });

  it.each(['afterRename', 'beforeDirSync'] as const)('recovers conservatively after a %s failure', async (point) => {
    const directory = root(); let fail = true;
    const options = { faults: { [point]: () => { if (fail) throw new Error('crash window'); } } };
    const reserve = new JobOutputBudget(directory, options);
    await expect(reserve.reserve(owner(1))).rejects.toMatchObject({ code: 'Unavailable' });
    const restarted = new JobOutputBudget(directory);
    const grant = await restarted.reserve(owner(1));
    fail = true;
    const shrinking = new JobOutputBudget(directory, options);
    await expect(shrinking.shrink({ grant, bytes: 1024, proof: { durableCapBytes: 1024, retainedBytes: 0 } })).rejects.toMatchObject({ code: 'Unavailable' });
    const shrunk = await new JobOutputBudget(directory).get('owner-1');
    expect(shrunk?.bytes).toBe(1024);
    fail = true;
    await expect(shrinking.release({ grant: shrunk!, proof: { kind: 'retired' } })).rejects.toMatchObject({ code: 'Unavailable' });
    await expect(new JobOutputBudget(directory).get('owner-1')).resolves.toBeUndefined();
  });
});
