/**
 * Durable, sole-writer disk substrate for one detached job's output.  This file
 * deliberately does not turn logical offsets into a public cursor or render bytes:
 * those are policy layers built on top of this bounded raw store.
 */
import {
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  unlink,
} from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";

const VERSION = 1;
export const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
export const MAX_CHUNK_BYTES = 64 * 1024;
export const MAX_INDEX_BYTES = 1024 * 1024;
export const MAX_INDEX_ENTRIES = 4096;
const JOURNAL_NAME = "output.journal.json";

export type OutputStream = "stdout" | "stderr";
export interface OutputEntry {
  stream: OutputStream;
  at: string;
  logicalStart: number;
  logicalEnd: number;
  physicalStart: number;
  physicalEnd: number;
  newlines: number;
}
export interface OutputManifest {
  version: 1;
  generation: string;
  logicalEnd: number;
  physicalEnd: number;
  entries: readonly OutputEntry[];
}
export interface OutputFaults {
  /** Test-only boundary after durable stage/journal/rename actions. */
  after?: (
    boundary:
      | "stage"
      | "journal-rename"
      | "journal"
      | "log-rename"
      | "index-rename",
  ) => void | Promise<void>;
}
export interface JobOutputDiskOptions {
  generation?: () => string;
  faults?: OutputFaults;
}
export class JobOutputDiskError extends Error {
  constructor(
    message: string,
    readonly code: "Invalid" | "Unsafe" | "Corrupt" | "TooLarge",
  ) {
    super(message);
    this.name = "JobOutputDiskError";
  }
}

interface DiskIndex {
  version: number;
  kind: "manifest";
  generation: string;
  logicalEnd: number;
  physicalEnd: number;
}
interface Journal {
  version: 1;
  log: { stage: string; hash: string };
  index: { stage: string; hash: string };
}

export function jobOutputDirectory(vsagentDir: string, jobId: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(jobId))
    throw new JobOutputDiskError("Invalid job id.", "Invalid");
  return join(vsagentDir, "jobs", jobId);
}

/** Serialized operations are enough because the daemon is this store's sole writer. */
export class JobOutputDisk {
  private queue = Promise.resolve();
  private loaded = false;
  private writeBlocked = false;
  private manifest!: OutputManifest;
  private readonly logPath: string;
  private readonly indexPath: string;
  private readonly journalPath: string;
  constructor(
    readonly directory: string,
    private readonly options: JobOutputDiskOptions = {},
  ) {
    this.logPath = join(directory, "output.log");
    this.indexPath = join(directory, "output.index.jsonl");
    this.journalPath = join(directory, JOURNAL_NAME);
  }
  static forJob(
    vsagentDir: string,
    jobId: string,
    options?: JobOutputDiskOptions,
  ) {
    return new JobOutputDisk(jobOutputDirectory(vsagentDir, jobId), options);
  }
  async load(): Promise<OutputManifest> {
    return this.serial(async () => {
      if (this.writeBlocked)
        throw new JobOutputDiskError(
          "Output transaction needs a fresh recovery instance.",
          "Corrupt",
        );
      if (this.loaded) return this.snapshot();
      await this.safeDirectory(true);
      await this.recover();
      this.manifest = await this.readIndex();
      this.loaded = true;
      return this.snapshot();
    });
  }
  snapshot(): OutputManifest {
    this.ready();
    return {
      ...this.manifest,
      entries: this.manifest.entries.map((entry) => ({ ...entry })),
    };
  }
  /** Reads at most `length` bytes from the physical log. It never reads the whole log. */
  async readPhysical(offset: number, length: number): Promise<Buffer> {
    return this.serial(async () => {
      this.ready();
      if (
        !Number.isSafeInteger(offset) ||
        !Number.isSafeInteger(length) ||
        offset < 0 ||
        length < 0 ||
        length > MAX_CHUNK_BYTES
      )
        throw new JobOutputDiskError(
          "Physical read is out of bounds.",
          "Invalid",
        );
      if (offset >= this.manifest.physicalEnd) return Buffer.alloc(0);
      const wanted = Math.min(length, this.manifest.physicalEnd - offset);
      const file = await this.safeOpen(this.logPath, "r");
      try {
        const buffer = Buffer.alloc(wanted);
        for (let at = 0; at < wanted; ) {
          const result = await file.read(buffer, at, wanted - at, offset + at);
          if (!result.bytesRead)
            throw new JobOutputDiskError(
              "Output log ended unexpectedly.",
              "Corrupt",
            );
          at += result.bytesRead;
        }
        return buffer;
      } finally {
        await file.close();
      }
    });
  }
  async append(
    stream: OutputStream,
    bytes: Uint8Array,
    at = new Date().toISOString(),
  ): Promise<OutputManifest> {
    const captured = Buffer.from(bytes);
    return this.serial(async () => {
      this.ready();
      if (
        (stream !== "stdout" && stream !== "stderr") ||
        !validTime(at) ||
        captured.byteLength > MAX_CHUNK_BYTES
      )
        throw new JobOutputDiskError("Invalid output chunk.", "Invalid");
      if (!captured.byteLength) return this.snapshot();
      if (
        this.manifest.logicalEnd >
        Number.MAX_SAFE_INTEGER - captured.byteLength
      )
        throw new JobOutputDiskError(
          "Logical output offset overflow.",
          "TooLarge",
        );
      if (this.manifest.physicalEnd + captured.byteLength > MAX_OUTPUT_BYTES)
        throw new JobOutputDiskError(
          "Output capacity requires caller compaction.",
          "TooLarge",
        );
      const old = this.manifest;
      const entry: OutputEntry = {
        stream,
        at,
        logicalStart: old.logicalEnd,
        logicalEnd: old.logicalEnd + captured.byteLength,
        physicalStart: old.physicalEnd,
        physicalEnd: old.physicalEnd + captured.byteLength,
        newlines: countNewlines(captured),
      };
      await this.replace(
        [...old.entries, entry],
        old.logicalEnd + captured.byteLength,
        async (out) => {
          await this.copyCanonical(out);
          await writeAll(out, captured);
        },
      );
      return this.snapshot();
    });
  }
  /** Atomically advances the logical stream without committing raw retained bytes. */
  async discard(stream: OutputStream, bytes: Uint8Array, at = new Date().toISOString()): Promise<OutputManifest> {
    const captured = Buffer.from(bytes);
    return this.serial(async () => {
      this.ready();
      if ((stream !== 'stdout' && stream !== 'stderr') || !validTime(at) || captured.byteLength > MAX_CHUNK_BYTES) throw new JobOutputDiskError('Invalid output chunk.', 'Invalid');
      if (!captured.byteLength) return this.snapshot();
      if (this.manifest.logicalEnd > Number.MAX_SAFE_INTEGER - captured.byteLength) throw new JobOutputDiskError('Logical output offset overflow.', 'TooLarge');
      if (this.manifest.entries.length || this.manifest.physicalEnd) throw new JobOutputDiskError('Discard requires an empty retained owner.', 'Invalid');
      await this.replace([], this.manifest.logicalEnd + captured.byteLength, async () => {});
      return this.snapshot();
    });
  }
  /** Keep raw logical half-open ranges. Gaps are intentional; logicalEnd never decreases. */
  async rewriteKeepLogicalRanges(
    ranges: readonly { start: number; end: number }[],
  ): Promise<OutputManifest> {
    const captured = ranges.map((range) => ({ ...range }));
    return this.serial(async () => {
      this.ready();
      const normalized = normalizeRanges(captured, this.manifest.logicalEnd);
      const pieces: { old: OutputEntry; start: number; end: number }[] = [];
      for (const entry of this.manifest.entries)
        for (const range of normalized) {
          const start = Math.max(entry.logicalStart, range.start);
          const end = Math.min(entry.logicalEnd, range.end);
          if (start < end) pieces.push({ old: entry, start, end });
        }
      const entries: OutputEntry[] = [];
      let physical = 0;
      if (pieces.length > MAX_INDEX_ENTRIES)
        throw new JobOutputDiskError(
          "Output index has too many entries.",
          "TooLarge",
        );
      await this.replace(entries, this.manifest.logicalEnd, async (out) => {
        for (const piece of pieces) {
          const length = piece.end - piece.start;
          const bytes = await this.readExisting(
            piece.old.physicalStart + piece.start - piece.old.logicalStart,
            length,
          );
          await writeAll(out, bytes);
          entries.push({
            stream: piece.old.stream,
            at: piece.old.at,
            logicalStart: piece.start,
            logicalEnd: piece.end,
            physicalStart: physical,
            physicalEnd: physical + length,
            newlines: countNewlines(bytes),
          });
          physical += length;
        }
      });
      return this.snapshot();
    });
  }
  private async replace(
    entries: OutputEntry[],
    logicalEnd: number,
    writeLog: (out: Awaited<ReturnType<typeof open>>) => Promise<void>,
  ) {
    if (entries.length > MAX_INDEX_ENTRIES)
      throw new JobOutputDiskError(
        "Output index has too many entries.",
        "TooLarge",
      );
    const nonce = randomUUID();
    const logStage = `output.log.stage-${nonce}`;
    const indexStage = `output.index.stage-${nonce}`;
    const logStagePath = join(this.directory, logStage);
    const indexStagePath = join(this.directory, indexStage);
    try {
      const out = await this.safeOpen(logStagePath, "w");
      try {
        await writeLog(out);
        await out.sync();
      } finally {
        await out.close();
      }
      const physicalEnd = entries.length
        ? entries[entries.length - 1]!.physicalEnd
        : 0;
      const index = encodeIndex(
        {
          version: VERSION,
          kind: "manifest",
          generation: this.manifest.generation,
          logicalEnd,
          physicalEnd,
        },
        entries,
      );
      const next = parseIndex(index);
      if (
        next.physicalEnd > MAX_OUTPUT_BYTES ||
        Buffer.byteLength(index) > MAX_INDEX_BYTES
      )
        throw new JobOutputDiskError(
          "Output index exceeds its limit.",
          "TooLarge",
        );
      await this.atomicFile(indexStagePath, index);
      await this.fault("stage");
      const journal: Journal = {
        version: 1,
        log: { stage: logStage, hash: await hashFile(logStagePath) },
        index: { stage: indexStage, hash: sha(index) },
      };
      this.writeBlocked = true;
      await this.atomicFile(this.journalPath, JSON.stringify(journal), () =>
        this.fault("journal-rename"),
      );
      await this.fault("journal");
      await rename(logStagePath, this.logPath);
      await this.fault("log-rename");
      await rename(indexStagePath, this.indexPath);
      await this.fault("index-rename");
      await syncDirectory(this.directory);
      await unlink(this.journalPath);
      await syncDirectory(this.directory);
      this.manifest = next;
      this.writeBlocked = false;
    } catch (error) {
      if (!this.writeBlocked) await removeIfPresent(logStagePath);
      if (!this.writeBlocked) await removeIfPresent(indexStagePath);
      throw error;
    }
  }
  private async recover() {
    let raw: string;
    try {
      raw = await this.readSmall(this.journalPath, MAX_INDEX_BYTES);
    } catch (error: any) {
      if (error?.code === "ENOENT") {
        await this.removeUnreferencedStages();
        return;
      }
      throw error;
    }
    let journal: Journal;
    try {
      journal = parseJournal(raw);
    } catch {
      throw new JobOutputDiskError("Output journal is corrupt.", "Corrupt");
    }
    await this.finishTarget(this.logPath, journal.log);
    await this.finishTarget(this.indexPath, journal.index);
    await syncDirectory(this.directory);
    await unlink(this.journalPath);
    await syncDirectory(this.directory);
    this.writeBlocked = false;
  }
  private async finishTarget(
    target: string,
    wanted: { stage: string; hash: string },
  ) {
    const stage = join(this.directory, wanted.stage);
    if (await matches(target, wanted.hash)) {
      await removeIfPresent(stage);
      return;
    }
    if (!(await matches(stage, wanted.hash)))
      throw new JobOutputDiskError(
        "Output transaction cannot be recovered safely.",
        "Corrupt",
      );
    await rename(stage, target);
  }
  private async readIndex(): Promise<OutputManifest> {
    let contents: string;
    try {
      contents = await this.readSmall(this.indexPath, MAX_INDEX_BYTES);
    } catch (error: any) {
      if (error?.code === "ENOENT") {
        try {
          const existingLog = await this.safeStat(this.logPath);
          if (existingLog.size)
            throw new JobOutputDiskError("Output log has no index.", "Corrupt");
        } catch (logError: any) {
          if (logError?.code !== "ENOENT") throw logError;
        }
        const generation = (this.options.generation ?? randomUUID)();
        if (!/^[A-Za-z0-9-]{8,128}$/.test(generation))
          throw new JobOutputDiskError("Invalid output generation.", "Invalid");
        const empty = encodeIndex(
          {
            version: VERSION,
            kind: "manifest",
            generation,
            logicalEnd: 0,
            physicalEnd: 0,
          },
          [],
        );
        await this.atomicFile(this.logPath, "");
        await this.atomicFile(this.indexPath, empty);
        return parseIndex(empty);
      }
      throw error;
    }
    const parsed = parseIndex(contents);
    const stat = await this.safeStat(this.logPath);
    if (stat.size !== parsed.physicalEnd)
      throw new JobOutputDiskError("Output log and index disagree.", "Corrupt");
    return parsed;
  }
  private async copyCanonical(out: Awaited<ReturnType<typeof open>>) {
    try {
      const source = await this.safeOpen(this.logPath, "r");
      try {
        const buffer = Buffer.alloc(MAX_CHUNK_BYTES);
        let at = 0;
        while (at < this.manifest.physicalEnd) {
          const amount = Math.min(
            buffer.length,
            this.manifest.physicalEnd - at,
          );
          const got = await source.read(buffer, 0, amount, at);
          if (!got.bytesRead)
            throw new JobOutputDiskError(
              "Output log ended unexpectedly.",
              "Corrupt",
            );
          await writeAll(out, buffer.subarray(0, got.bytesRead));
          at += got.bytesRead;
        }
      } finally {
        await source.close();
      }
    } catch (error: any) {
      if (error?.code !== "ENOENT" || this.manifest.physicalEnd) throw error;
    }
  }
  private async readExisting(offset: number, length: number) {
    if (length > MAX_CHUNK_BYTES)
      throw new JobOutputDiskError(
        "Retained slice exceeds chunk limit.",
        "Invalid",
      );
    const file = await this.safeOpen(this.logPath, "r");
    try {
      const buffer = Buffer.alloc(length);
      for (let at = 0; at < length; ) {
        const result = await file.read(buffer, at, length - at, offset + at);
        if (!result.bytesRead)
          throw new JobOutputDiskError(
            "Output log ended unexpectedly.",
            "Corrupt",
          );
        at += result.bytesRead;
      }
      return buffer;
    } finally {
      await file.close();
    }
  }
  private async safeDirectory(create: boolean) {
    await assertSafeAncestors(this.directory);
    if (create) await mkdir(this.directory, { recursive: true });
    const stat = await lstat(this.directory);
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw new JobOutputDiskError("Output directory is unsafe.", "Unsafe");
  }
  private async safeStat(path: string) {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink())
      throw new JobOutputDiskError("Output path is unsafe.", "Unsafe");
    return stat;
  }
  private async safeOpen(path: string, flags: "r" | "w") {
    if (flags === "r") await this.safeStat(path);
    else {
      try {
        await this.safeStat(path);
      } catch (error: any) {
        if (error?.code !== "ENOENT") throw error;
      }
    }
    return open(path, flags);
  }
  private async readSmall(path: string, maximum: number) {
    const stat = await this.safeStat(path);
    if (stat.size > maximum)
      throw new JobOutputDiskError(
        "Output metadata exceeds its limit.",
        "TooLarge",
      );
    return readFile(path, "utf8");
  }
  private async atomicFile(
    path: string,
    value: string,
    afterRename?: () => void | Promise<void>,
  ) {
    const temp = `${path}.tmp-${randomUUID()}`;
    let file: Awaited<ReturnType<typeof open>> | undefined;
    let renamed = false;
    try {
      file = await open(temp, "wx");
      await file.writeFile(value, "utf8");
      await file.sync();
      await file.close();
      file = undefined;
      await rename(temp, path);
      renamed = true;
      await afterRename?.();
      await syncDirectory(this.directory);
    } catch (error) {
      if (!renamed) await removeIfPresent(temp);
      throw error;
    } finally {
      await file?.close();
    }
  }
  private async fault(
    boundary: Parameters<NonNullable<OutputFaults["after"]>>[0],
  ) {
    await this.options.faults?.after?.(boundary);
  }
  private async removeUnreferencedStages() {
    for (const entry of await readdir(this.directory, { withFileTypes: true }))
      if (
        entry.isFile() &&
        !entry.isSymbolicLink() &&
        /^(output\.(?:log|index\.jsonl|journal\.json)(?:\.stage-[A-Za-z0-9-]{8,128})?|output\.index\.stage-[A-Za-z0-9-]{8,128})\.tmp-[A-Za-z0-9-]{8,128}$|^(output\.log|output\.index)\.stage-[A-Za-z0-9-]{8,128}$/.test(
          entry.name,
        )
      )
        await unlink(join(this.directory, entry.name));
  }
  private serial<T>(work: () => Promise<T>) {
    const result = this.queue.then(work, work);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
  private ready() {
    if (!this.loaded)
      throw new JobOutputDiskError("Output store is not loaded.", "Invalid");
    if (this.writeBlocked)
      throw new JobOutputDiskError(
        "Output transaction needs recovery before writing.",
        "Corrupt",
      );
  }
}

function encodeIndex(header: DiskIndex, entries: readonly OutputEntry[]) {
  return `${JSON.stringify(header)}\n${entries.map((entry) => JSON.stringify(entry)).join("\n")}${entries.length ? "\n" : ""}`;
}
function parseIndex(value: string): OutputManifest {
  const lines = value.split("\n");
  if (lines.pop() !== "")
    throw new JobOutputDiskError("Output index has a torn tail.", "Corrupt");
  if (!lines.length || lines.length - 1 > MAX_INDEX_ENTRIES)
    throw new JobOutputDiskError("Output index is invalid.", "Corrupt");
  let header: DiskIndex;
  try {
    header = JSON.parse(lines[0]!);
  } catch {
    throw new JobOutputDiskError("Output index header is invalid.", "Corrupt");
  }
  if (
    !header ||
    typeof header !== "object" ||
    header.version !== VERSION ||
    header.kind !== "manifest" ||
    !/^[A-Za-z0-9-]{8,128}$/.test(header.generation) ||
    !Number.isSafeInteger(header.logicalEnd) ||
    !Number.isSafeInteger(header.physicalEnd) ||
    header.logicalEnd < 0 ||
    header.physicalEnd < 0 ||
    header.physicalEnd > MAX_OUTPUT_BYTES
  )
    throw new JobOutputDiskError("Output index schema is invalid.", "Corrupt");
  let physical = 0;
  let previousLogical = -1;
  const entries: OutputEntry[] = lines.slice(1).map((line) => {
    let entry: OutputEntry;
    try {
      entry = JSON.parse(line);
    } catch {
      throw new JobOutputDiskError("Output index entry is invalid.", "Corrupt");
    }
    if (
      !validEntry(entry) ||
      entry.physicalStart !== physical ||
      entry.logicalStart < previousLogical ||
      entry.logicalEnd > header.logicalEnd
    )
      throw new JobOutputDiskError(
        "Output index boundaries are invalid.",
        "Corrupt",
      );
    physical = entry.physicalEnd;
    previousLogical = entry.logicalEnd;
    return entry;
  });
  if (physical !== header.physicalEnd)
    throw new JobOutputDiskError(
      "Output index physical end is invalid.",
      "Corrupt",
    );
  return {
    version: 1,
    generation: header.generation,
    logicalEnd: header.logicalEnd,
    physicalEnd: header.physicalEnd,
    entries,
  };
}
function validEntry(v: any): v is OutputEntry {
  return (
    v &&
    (v.stream === "stdout" || v.stream === "stderr") &&
    validTime(v.at) &&
    [
      "logicalStart",
      "logicalEnd",
      "physicalStart",
      "physicalEnd",
      "newlines",
    ].every((key) => Number.isSafeInteger(v[key]) && v[key] >= 0) &&
    v.logicalStart < v.logicalEnd &&
    v.physicalStart < v.physicalEnd &&
    v.logicalEnd - v.logicalStart === v.physicalEnd - v.physicalStart &&
    v.logicalEnd - v.logicalStart <= MAX_CHUNK_BYTES &&
    v.newlines <= v.logicalEnd - v.logicalStart
  );
}
function parseJournal(raw: string): Journal {
  const j = JSON.parse(raw) as Journal;
  const good = (x: any, prefix: string) =>
    x &&
    typeof x.hash === "string" &&
    /^[a-f0-9]{64}$/.test(x.hash) &&
    typeof x.stage === "string" &&
    new RegExp(`^${prefix}\\.stage-[A-Za-z0-9-]{8,128}$`).test(x.stage);
  if (
    !j ||
    j.version !== 1 ||
    !good(j.log, "output\\.log") ||
    !good(j.index, "output\\.index") ||
    Object.keys(j).length !== 3
  )
    throw new Error("bad journal");
  return j;
}
function normalizeRanges(
  ranges: readonly { start: number; end: number }[],
  end: number,
) {
  const sorted = ranges
    .map((range) => ({ ...range }))
    .sort((a, b) => a.start - b.start);
  const result: { start: number; end: number }[] = [];
  for (const range of sorted) {
    if (
      !Number.isSafeInteger(range.start) ||
      !Number.isSafeInteger(range.end) ||
      range.start < 0 ||
      range.end > end ||
      range.start >= range.end
    )
      throw new JobOutputDiskError("Invalid retained range.", "Invalid");
    const prior = result[result.length - 1];
    if (prior && range.start <= prior.end)
      prior.end = Math.max(prior.end, range.end);
    else result.push(range);
  }
  return result;
}
async function matches(path: string, hash: string) {
  try {
    return (await hashFile(path)) === hash;
  } catch (error: any) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}
async function removeIfPresent(path: string) {
  try {
    await unlink(path);
  } catch (error: any) {
    if (error?.code !== "ENOENT") throw error;
  }
}
async function hashFile(path: string) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_OUTPUT_BYTES)
    throw new JobOutputDiskError(
      "Output transaction path is unsafe.",
      "Unsafe",
    );
  const file = await open(path, "r");
  const hash = createHash("sha256");
  try {
    const buffer = Buffer.alloc(MAX_CHUNK_BYTES);
    for (let at = 0; at < stat.size; ) {
      const result = await file.read(
        buffer,
        0,
        Math.min(buffer.length, stat.size - at),
        at,
      );
      if (!result.bytesRead)
        throw new JobOutputDiskError(
          "Transaction file ended unexpectedly.",
          "Corrupt",
        );
      hash.update(buffer.subarray(0, result.bytesRead));
      at += result.bytesRead;
    }
  } finally {
    await file.close();
  }
  return hash.digest("hex");
}
function sha(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
function validTime(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 128 &&
    !Number.isNaN(Date.parse(value))
  );
}
function countNewlines(bytes: Uint8Array) {
  let n = 0;
  for (const byte of bytes) if (byte === 10) n++;
  return n;
}
async function writeAll(
  file: Awaited<ReturnType<typeof open>>,
  bytes: Uint8Array,
) {
  for (let at = 0; at < bytes.byteLength; ) {
    const result = await file.write(bytes, at, bytes.byteLength - at, null);
    if (!result.bytesWritten)
      throw new JobOutputDiskError("Output write made no progress.", "Corrupt");
    at += result.bytesWritten;
  }
}
async function assertSafeAncestors(path: string) {
  let current = resolve(path);
  for (;;) {
    try {
      const stat = await lstat(current); // macOS exposes /tmp and /var as OS-owned compatibility links; job subpaths are still checked.
      if (stat.isSymbolicLink() && current !== "/tmp" && current !== "/var")
        throw new JobOutputDiskError("Output parent path is unsafe.", "Unsafe");
    } catch (error: any) {
      if (error?.code !== "ENOENT") throw error;
    }
    const parent = resolve(current, "..");
    if (parent === current) return;
    current = parent;
  }
}
async function syncDirectory(directory: string) {
  const file = await open(directory, "r");
  try {
    await file.sync();
  } finally {
    await file.close();
  }
}
