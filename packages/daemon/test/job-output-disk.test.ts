import { mkdir, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp } from "node:fs/promises";
import { describe, expect, it } from "vitest";

import {
  JobOutputDisk,
  JobOutputDiskError,
  MAX_CHUNK_BYTES,
} from "../src/job-output-disk.js";

async function home() {
  return mkdtemp(join(tmpdir(), "sessionplane-output-"));
}
async function store(
  dir?: string,
  faults?: ConstructorParameters<typeof JobOutputDisk>[1]["faults"],
) {
  const directory = dir ?? (await home());
  const disk = new JobOutputDisk(directory, {
    generation: () => "11111111-1111-1111-1111-111111111111",
    faults,
  });
  await disk.load();
  return { directory, disk };
}

describe("JobOutputDisk", () => {
  it("persists an immutable generation, monotonic logical end, ordered frames, and terminal-readable bytes", async () => {
    const { directory, disk } = await store();
    await disk.append(
      "stdout",
      Buffer.from("first\n"),
      "2026-01-01T00:00:00.000Z",
    );
    await disk.append(
      "stderr",
      Buffer.from("error"),
      "2026-01-01T00:00:01.000Z",
    );
    const before = disk.snapshot();
    expect(before).toMatchObject({
      generation: "11111111-1111-1111-1111-111111111111",
      logicalEnd: 11,
      physicalEnd: 11,
    });
    expect(before.entries).toMatchObject([
      {
        stream: "stdout",
        logicalStart: 0,
        logicalEnd: 6,
        physicalStart: 0,
        physicalEnd: 6,
        newlines: 1,
      },
      {
        stream: "stderr",
        logicalStart: 6,
        logicalEnd: 11,
        physicalStart: 6,
        physicalEnd: 11,
        newlines: 0,
      },
    ]);
    await disk.rewriteKeepLogicalRanges([
      { start: 0, end: 2 },
      { start: 8, end: 11 },
    ]);
    expect(disk.snapshot()).toMatchObject({ logicalEnd: 11, physicalEnd: 5 });
    expect(await readFile(join(directory, "output.log"), "utf8")).toBe("firor");
    const restarted = new JobOutputDisk(directory);
    await restarted.load();
    expect(restarted.snapshot()).toMatchObject({
      generation: before.generation,
      logicalEnd: 11,
      physicalEnd: 5,
    });
  });

  for (const boundary of [
    "stage",
    "journal-rename",
    "journal",
    "log-rename",
    "index-rename",
  ] as const)
    it(`recovers a transaction interrupted after ${boundary}`, async () => {
      const directory = await home();
      let crash = false;
      const first = new JobOutputDisk(directory, {
        generation: () => "11111111-1111-1111-1111-111111111111",
        faults: {
          after: async (at) => {
            if (crash && at === boundary) throw new Error("simulated crash");
          },
        },
      });
      await first.load();
      crash = true;
      await expect(
        first.append("stdout", Buffer.from("hello")),
      ).rejects.toThrow("simulated crash");
      if (boundary !== "stage")
        await expect(
          first.append("stderr", Buffer.from("must-not-overwrite")),
        ).rejects.toMatchObject({ code: "Corrupt" });
      const restarted = new JobOutputDisk(directory);
      await restarted.load();
      // A fault before journalling leaves the old pair. Faults after it complete the desired pair.
      expect(restarted.snapshot().physicalEnd).toBe(
        boundary === "stage" ? 0 : 5,
      );
      if (boundary !== "stage")
        expect(await restarted.readPhysical(0, 5)).toEqual(
          Buffer.from("hello"),
        );
      if (boundary === "stage")
        expect(
          (await readdir(directory)).some((name) => name.includes(".stage-")),
        ).toBe(false);
    });

  for (const boundary of ["journal", "log-rename", "index-rename"] as const)
    it(`recovers compaction interrupted after ${boundary}`, async () => {
      const directory = await home();
      let crash = false;
      const first = new JobOutputDisk(directory, {
        generation: () => "11111111-1111-1111-1111-111111111111",
        faults: {
          after: async (at) => {
            if (crash && at === boundary) throw new Error("simulated crash");
          },
        },
      });
      await first.load();
      await first.append("stdout", Buffer.from("abcdef"));
      crash = true;
      await expect(
        first.rewriteKeepLogicalRanges([
          { start: 0, end: 2 },
          { start: 4, end: 6 },
        ]),
      ).rejects.toThrow("simulated crash");
      const restarted = new JobOutputDisk(directory);
      await restarted.load();
      expect(restarted.snapshot()).toMatchObject({
        logicalEnd: 6,
        physicalEnd: 4,
      });
      expect(await restarted.readPhysical(0, 4)).toEqual(Buffer.from("abef"));
    });

  it("rejects torn or oversized indexes and unsafe storage paths without following symlinks", async () => {
    const directory = await home();
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "output.log"), "x");
    await writeFile(join(directory, "output.index.jsonl"), '{"version":1}\n');
    await expect(new JobOutputDisk(directory).load()).rejects.toMatchObject({
      code: "Corrupt",
    });
    const orphan = await home();
    await writeFile(join(orphan, "output.log"), "orphan");
    await expect(new JobOutputDisk(orphan).load()).rejects.toMatchObject({
      code: "Corrupt",
    });
    expect(await readFile(join(orphan, "output.log"), "utf8")).toBe("orphan");
    const unsafe = await home();
    await symlink(directory, join(unsafe, "output.log"));
    await expect(new JobOutputDisk(unsafe).load()).rejects.toMatchObject({
      code: "Unsafe",
    });
  });

  it("performs bounded physical slices and rejects oversized append/slice requests", async () => {
    const { disk } = await store();
    const bytes = Buffer.alloc(MAX_CHUNK_BYTES, 65);
    await disk.append("stdout", bytes);
    expect((await disk.readPhysical(9, 12)).length).toBe(12);
    await expect(
      disk.readPhysical(0, MAX_CHUNK_BYTES + 1),
    ).rejects.toBeInstanceOf(JobOutputDiskError);
    await expect(
      disk.append("stdout", Buffer.alloc(MAX_CHUNK_BYTES + 1)),
    ).rejects.toBeInstanceOf(JobOutputDiskError);
  });

  it("captures mutable append input before queued work begins", async () => {
    const { disk } = await store();
    const input = Buffer.from("safe");
    const append = disk.append("stdout", input);
    input.fill(120);
    await append;
    expect(await disk.readPhysical(0, 4)).toEqual(Buffer.from("safe"));
  });

  it("keeps generation and logical end when retention removes every byte", async () => {
    const { disk } = await store();
    await disk.append("stdout", Buffer.from("done"));
    const before = disk.snapshot();
    await disk.rewriteKeepLogicalRanges([]);
    expect(disk.snapshot()).toMatchObject({
      generation: before.generation,
      logicalEnd: 4,
      physicalEnd: 0,
      entries: [],
    });
  });

  it("removes only abandoned output stage and atomic-write temporary files on restart", async () => {
    const directory = await home();
    await writeFile(join(directory, "output.log.stage-11111111"), "staged");
    await writeFile(
      join(directory, "output.index.stage-11111111.tmp-22222222"),
      "temp",
    );
    await writeFile(
      join(directory, "output.journal.json.tmp-33333333"),
      "temp",
    );
    await writeFile(join(directory, "unrelated.tmp-44444444"), "keep");
    const disk = new JobOutputDisk(directory, {
      generation: () => "11111111-1111-1111-1111-111111111111",
    });
    await disk.load();
    expect(await readdir(directory)).not.toContain("output.log.stage-11111111");
    expect(await readdir(directory)).not.toContain(
      "output.index.stage-11111111.tmp-22222222",
    );
    expect(await readdir(directory)).not.toContain(
      "output.journal.json.tmp-33333333",
    );
    expect(
      await readFile(join(directory, "unrelated.tmp-44444444"), "utf8"),
    ).toBe("keep");
  });

  it("rejects forged or unknown journal records", async () => {
    const directory = await home();
    await writeFile(
      join(directory, "output.journal.json"),
      JSON.stringify({ version: 2 }),
    );
    await expect(new JobOutputDisk(directory).load()).rejects.toMatchObject({
      code: "Corrupt",
    });
    const forged = await home();
    await writeFile(
      join(forged, "output.journal.json"),
      JSON.stringify({
        version: 1,
        log: { stage: "../outside", hash: "a".repeat(64) },
        index: { stage: "output.index.stage-11111111", hash: "a".repeat(64) },
      }),
    );
    await expect(new JobOutputDisk(forged).load()).rejects.toMatchObject({
      code: "Corrupt",
    });
  });
});
