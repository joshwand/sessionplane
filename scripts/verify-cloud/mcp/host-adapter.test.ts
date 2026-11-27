import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ComputerUse } from "./core.js";
import { REMOTE_CAPTURE_DIR, buildCommand, makeHostDeps, shellQuote, type RemoteSandbox } from "./host-adapter.js";

const HOSTILE = [
  "plain",
  "it's",
  `say "hi"`,
  "$(touch /tmp/pwned)",
  "`touch /tmp/pwned`",
  "a;b && c || d | e > f",
  "line1\nline2",
  "back\\slash $HOME ${HOME} *?[a]",
  "'; rm -rf / #",
  "",
  "  spaces  ",
  "-n",
  "ünïcode 日本",
];

/** Runs the quoted command through a real POSIX shell and returns the argv the program saw. */
function roundTrip(args: string[]): string[] {
  const out = execFileSync("sh", ["-c", buildCommand("printf", ["%s\\0", ...args])]).toString();
  return out.split("\0").slice(0, -1);
}

describe("shellQuote", () => {
  it("round-trips hostile strings through a real shell as single literal words", () => {
    expect(roundTrip(HOSTILE)).toEqual(HOSTILE);
  });
  it("rejects NUL bytes", () => {
    expect(() => shellQuote("a\0b")).toThrow(/NUL/);
  });
  it("quotes the program name too", () => {
    expect(buildCommand("xdotool", ["type", "--", "a b"])).toBe("'xdotool' 'type' '--' 'a b'");
  });
});

interface Run {
  cmd: string;
  opts: { envs: Record<string, string>; timeoutMs: number };
}

function fakeSandbox(
  opts: { exitCode?: number; throws?: unknown; files?: Record<string, Uint8Array>; stdout?: (cmd: string) => string } = {},
) {
  const runs: Run[] = [];
  const reads: string[] = [];
  const sandbox: RemoteSandbox = {
    commands: {
      run: async (cmd, o) => {
        runs.push({ cmd, opts: o });
        if (opts.throws) throw opts.throws;
        return { stdout: opts.stdout?.(cmd) ?? "", stderr: "boom", exitCode: opts.exitCode ?? 0 };
      },
    },
    files: {
      read: async (path) => {
        reads.push(path);
        const f = opts.files?.[path];
        if (!f) throw new Error(`no such file ${path}`);
        return f;
      },
    },
  };
  return { sandbox, runs, reads };
}

describe("exec mapping", () => {
  it("runs the quoted command with DISPLAY set and returns stdout bytes", async () => {
    const { sandbox, runs } = fakeSandbox({ stdout: () => "1600 900\n" });
    const deps = makeHostDeps(sandbox, "/art");
    const r = await deps.exec("xdotool", ["key", "--", "ctrl+a"]);
    expect(r.stdout.toString()).toBe("1600 900\n");
    expect(runs).toHaveLength(1);
    expect(runs[0].cmd).toBe("'xdotool' 'key' '--' 'ctrl+a'");
    expect(runs[0].opts.envs).toEqual({ DISPLAY: ":0" });
  });
  it("passes a custom display", async () => {
    const { sandbox, runs } = fakeSandbox();
    await makeHostDeps(sandbox, "/art", ":1").exec("true", []);
    expect(runs[0].opts.envs.DISPLAY).toBe(":1");
  });
  it("turns a non-zero exit result into an error carrying stderr", async () => {
    const { sandbox } = fakeSandbox({ exitCode: 3 });
    await expect(makeHostDeps(sandbox, "/art").exec("false", [])).rejects.toThrow(/exit 3.*boom/s);
  });
  it("turns an SDK-thrown exit error into an error", async () => {
    const err = Object.assign(new Error("exit status 1"), { exitCode: 1, stderr: "bad display" });
    const { sandbox } = fakeSandbox({ throws: err });
    await expect(makeHostDeps(sandbox, "/art").exec("xdotool", ["click", "1"])).rejects.toThrow(/exit 1.*bad display/s);
  });
});

describe("screenshot read-back", () => {
  it("captures in the sandbox and saves both PNGs to the host artifact dir", async () => {
    const dir = await mkdtemp(join(tmpdir(), "host-adapter-"));
    const full = new Uint8Array([1, 2, 3, 4]);
    const scaled = new Uint8Array([9, 8, 7]);
    const { sandbox, runs, reads } = fakeSandbox({
      stdout: (cmd) => (cmd.includes("getdisplaygeometry") ? "1600 900\n" : ""),
      files: {
        [`${REMOTE_CAPTURE_DIR}/001-before.png`]: full,
        [`${REMOTE_CAPTURE_DIR}/001-before.png.model.png`]: scaled,
      },
    });
    const cu = new ComputerUse(makeHostDeps(sandbox, dir));
    const res = await cu.screenshot({ label: "before" });

    expect([...reads].sort()).toEqual([
      `${REMOTE_CAPTURE_DIR}/001-before.png`,
      `${REMOTE_CAPTURE_DIR}/001-before.png.model.png`,
    ]);
    expect([...(await readFile(join(dir, "001-before.png")))]).toEqual([...full]);
    expect([...(await readFile(join(dir, "001-before.png.model.png")))]).toEqual([...scaled]);
    expect((await readdir(dir)).sort()).toEqual(["001-before.png", "001-before.png.model.png"]);
    expect(res.content[0]).toMatchObject({ type: "image", data: Buffer.from(scaled).toString("base64") });
    expect(JSON.stringify(res.content[1])).toContain(join(dir, "001-before.png"));
    const ffmpeg = runs.filter((r) => r.cmd.startsWith("'ffmpeg'"));
    expect(ffmpeg).toHaveLength(2);
    expect(ffmpeg[0].cmd).toContain(`'${REMOTE_CAPTURE_DIR}/001-before.png'`);
    expect(runs.some((r) => r.cmd === `'mkdir' '-p' '${REMOTE_CAPTURE_DIR}'`)).toBe(true);
  });
});
