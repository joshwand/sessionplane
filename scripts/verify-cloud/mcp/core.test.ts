import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ComputerUse,
  fitSize,
  lastStepNumber,
  parseGeometry,
  sanitizeLabel,
  schemas,
  stepFileName,
  toDisplayPoint,
  type Deps,
} from "./core.js";

function harness(geometry = "1600 900\n", existing: string[] = []) {
  const calls: Array<[string, string[]]> = [];
  const deps: Deps = {
    exec: async (file, args) => {
      calls.push([file, args]);
      return { stdout: Buffer.from(file === "xdotool" && args[0] === "getdisplaygeometry" ? geometry : "") };
    },
    fs: {
      mkdir: async () => {},
      readFile: async () => Buffer.from("PNGDATA"),
      list: async () => existing,
    },
    sleep: async () => {},
    artifactDir: "/art",
  };
  return { cu: new ComputerUse(deps), calls };
}
const xdo = (calls: Array<[string, string[]]>) => calls.filter(([f]) => f === "xdotool").map(([, a]) => a);

describe("fitSize", () => {
  it("keeps small displays unchanged", () => {
    expect(fitSize({ width: 800, height: 600 })).toEqual({ width: 800, height: 600 });
  });
  it("limits total pixels", () => {
    const s = fitSize({ width: 1600, height: 900 });
    expect(s.width * s.height).toBeLessThanOrEqual(1_150_000);
    expect(s.width).toBeLessThanOrEqual(1568);
  });
  it("limits the long edge", () => {
    const s = fitSize({ width: 3840, height: 400 });
    expect(Math.max(s.width, s.height)).toBeLessThanOrEqual(1568);
  });
});

describe("toDisplayPoint", () => {
  const scale = { display: { width: 1600, height: 900 }, image: fitSize({ width: 1600, height: 900 }) };
  it("maps corners and clamps", () => {
    expect(toDisplayPoint(scale, 0, 0)).toEqual({ x: 0, y: 0 });
    expect(toDisplayPoint(scale, scale.image.width - 1, scale.image.height - 1)).toEqual({ x: 1599, y: 899 });
    expect(toDisplayPoint(scale, 99999, 99999)).toEqual({ x: 1599, y: 899 });
  });
  it("scales the middle back up", () => {
    const p = toDisplayPoint(scale, scale.image.width / 2, scale.image.height / 2);
    expect(Math.abs(p.x - 800)).toBeLessThanOrEqual(1);
    expect(Math.abs(p.y - 450)).toBeLessThanOrEqual(1);
  });
  it("is identity when not downscaled", () => {
    const id = { display: { width: 800, height: 600 }, image: { width: 800, height: 600 } };
    expect(toDisplayPoint(id, 123, 456)).toEqual({ x: 123, y: 456 });
  });
});

describe("labels and step numbering", () => {
  it("sanitises labels", () => {
    expect(sanitizeLabel("../../etc/Passwd; rm -rf /")).toBe("etc-passwd-rm-rf");
    expect(sanitizeLabel(undefined)).toBe("shot");
    expect(sanitizeLabel("***")).toBe("shot");
    expect(sanitizeLabel("a".repeat(200)).length).toBe(48);
  });
  it("names files with zero-padded steps", () => {
    expect(stepFileName(7, "Open Palette")).toBe("007-open-palette.png");
  });
  it("finds the last step, ignoring model images", () => {
    expect(lastStepNumber(["001-a.png", "004-b.png", "009-c.png.model.png", "notes.txt"])).toBe(4);
  });
  it("increments per screenshot and resumes after existing files", async () => {
    const { cu } = harness("1600 900\n", ["002-x.png"]);
    const a = await cu.screenshot({ label: "First" });
    const b = await cu.screenshot({});
    expect(a.content[1]).toMatchObject({ text: expect.stringContaining("/art/003-first.png") });
    expect(b.content[1]).toMatchObject({ text: expect.stringContaining("/art/004-shot.png") });
    expect(a.content[0]).toMatchObject({ type: "image", mimeType: "image/png" });
  });
});

describe("tools", () => {
  it("requires a screenshot before pointer actions", async () => {
    const { cu } = harness();
    await expect(cu.click({ x: 1, y: 1, button: "left", double: false })).rejects.toThrow(/screenshot first/);
  });
  it("maps click coordinates using the latest screenshot", async () => {
    const { cu, calls } = harness();
    await cu.screenshot({});
    calls.length = 0;
    await cu.click({ x: 715, y: 402, button: "right", double: true });
    const [move, click] = xdo(calls);
    expect(move[0]).toBe("mousemove");
    expect(Math.abs(Number(move[1]) - 800)).toBeLessThanOrEqual(2);
    expect(click).toEqual(["click", "--repeat", "2", "--delay", "80", "3"]);
  });
  it("types and presses keys with argument arrays", async () => {
    const { cu, calls } = harness();
    await cu.type({ text: "hi; $(rm -rf /)" });
    await cu.key({ keys: "ctrl+shift+p Return" });
    expect(xdo(calls)).toEqual([
      ["type", "--delay", "12", "--", "hi; $(rm -rf /)"],
      ["key", "--", "ctrl+shift+p", "Return"],
    ]);
  });
  it("scrolls with wheel buttons", async () => {
    const { cu, calls } = harness();
    await cu.screenshot({});
    calls.length = 0;
    await cu.scroll({ x: 10, y: 10, direction: "down", amount: 4 });
    expect(xdo(calls)[1]).toEqual(["click", "--repeat", "4", "--delay", "30", "5"]);
  });
  it("waits via injected sleep", async () => {
    const slept: number[] = [];
    const { cu } = harness();
    (cu as unknown as { deps: Deps }).deps.sleep = async (ms) => void slept.push(ms);
    await cu.wait({ ms: 250 });
    expect(slept).toEqual([250]);
  });
});

describe("argument validation", () => {
  const s = (k: keyof typeof schemas) => z.object(schemas[k]);
  it("applies defaults", () => {
    expect(s("click").parse({ x: 1, y: 2 })).toEqual({ x: 1, y: 2, button: "left", double: false });
    expect(s("scroll").parse({ x: 1, y: 2, direction: "up" }).amount).toBe(3);
  });
  it("rejects bad input", () => {
    expect(() => s("click").parse({ x: -1, y: 2 })).toThrow();
    expect(() => s("click").parse({ x: 1.5, y: 2 })).toThrow();
    expect(() => s("click").parse({ x: 1, y: 2, button: "side" })).toThrow();
    expect(() => s("key").parse({ keys: "ctrl+a; rm" })).toThrow();
    expect(() => s("key").parse({ keys: "-- --version" })).toThrow();
    expect(() => s("type").parse({ text: "" })).toThrow();
    expect(() => s("wait").parse({ ms: 31_000 })).toThrow();
    expect(() => s("scroll").parse({ x: 1, y: 1, direction: "sideways" })).toThrow();
  });
  it("parses geometry", () => {
    expect(parseGeometry("1600 900\n")).toEqual({ width: 1600, height: 900 });
    expect(() => parseGeometry("x")).toThrow();
  });
});
