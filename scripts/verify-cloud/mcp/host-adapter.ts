import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { DEFAULT_DISPLAY, type Deps } from "./core.js";

export const REMOTE_CAPTURE_DIR = "/tmp/verify-capture";
export const REMOTE_COMMAND_TIMEOUT_MS = 30_000;
const FAILURE_PREFIX = "remote command failed";

/** The slice of the E2B sandbox object the adapter uses. */
export interface RemoteSandbox {
  commands: {
    run(
      cmd: string,
      opts: { envs: Record<string, string>; timeoutMs: number },
    ): Promise<{ stdout: string; stderr: string; exitCode: number }>;
  };
  files: {
    read(path: string, opts: { format: "bytes" }): Promise<Uint8Array>;
  };
}

/** Quotes one argument for a POSIX shell so it is always a single literal word. */
export function shellQuote(arg: string): string {
  if (arg.includes("\0")) throw new Error("argument contains a NUL byte");
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

export function buildCommand(file: string, args: string[]): string {
  return [file, ...args].map(shellQuote).join(" ");
}

function failure(cmd: string, e: { exitCode?: number; stdout?: string; stderr?: string; message?: string }): Error {
  const detail = (e.stderr || e.stdout || e.message || "").trim();
  return new Error(`${FAILURE_PREFIX} (exit ${e.exitCode ?? "?"}): ${cmd}${detail ? `\n${detail}` : ""}`);
}

export function makeHostDeps(sandbox: RemoteSandbox, artifactDir: string, display = DEFAULT_DISPLAY): Deps {
  return {
    exec: async (file, args) => {
      const cmd = buildCommand(file, args);
      let r: { stdout: string; stderr: string; exitCode: number };
      try {
        r = await sandbox.commands.run(cmd, { envs: { DISPLAY: display }, timeoutMs: REMOTE_COMMAND_TIMEOUT_MS });
      } catch (e) {
        // The SDK throws CommandExitError (exitCode, stdout, stderr) on non-zero exit.
        throw failure(cmd, e as { message?: string });
      }
      if (r.exitCode !== 0) throw failure(cmd, r);
      return { stdout: Buffer.from(r.stdout) };
    },
    fs: {
      mkdir: async (dir) => void (await mkdir(dir, { recursive: true })),
      readFile,
      list: (dir) => readdir(dir).catch(() => []),
      writeFile: (path, data) => writeFile(path, data),
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    artifactDir,
    display,
    capture: {
      dir: REMOTE_CAPTURE_DIR,
      readFile: async (path) => Buffer.from(await sandbox.files.read(path, { format: "bytes" })),
    },
  };
}
