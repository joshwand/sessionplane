import { z } from "zod";

export const MAX_LONG_EDGE_PX = 1568;
export const MAX_TOTAL_PIXELS = 1_150_000;
export const MAX_WAIT_MS = 30_000;
export const MAX_SCROLL_AMOUNT = 50;
export const MAX_TYPE_CHARS = 4_000;
export const TYPE_DELAY_MS = 12;
export const MAX_LABEL_CHARS = 48;
export const DEFAULT_LABEL = "shot";
export const STEP_DIGITS = 3;
export const MODEL_IMAGE_SUFFIX = ".model.png";
export const DEFAULT_DISPLAY = ":0";

export interface Size {
  width: number;
  height: number;
}

export interface ScreenshotScale {
  display: Size;
  image: Size;
}

export interface CommandResult {
  stdout: Buffer;
}

/** Runs a program with an argument array (never a shell string). */
export type Exec = (file: string, args: string[]) => Promise<CommandResult>;

export interface FileStore {
  mkdir(dir: string): Promise<void>;
  readFile(path: string): Promise<Buffer>;
  /** Lists file names in dir, or [] when it does not exist. */
  list(dir: string): Promise<string[]>;
  /** Required only when captures are taken somewhere other than artifactDir. */
  writeFile?(path: string, data: Buffer): Promise<void>;
}

/** Where screenshots are captured when that is not the artifact filesystem (e.g. a remote sandbox). */
export interface RemoteCapture {
  /** Directory on the capture machine that ffmpeg writes into. */
  dir: string;
  readFile(path: string): Promise<Buffer>;
}

export interface Deps {
  exec: Exec;
  fs: FileStore;
  sleep: (ms: number) => Promise<void>;
  artifactDir: string;
  display?: string;
  capture?: RemoteCapture;
}

export type ToolContent =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: "image/png" };

export interface ToolResult {
  content: ToolContent[];
  isError?: boolean;
}

const coord = z.number().int().min(0).max(100_000);
const KEY_PATTERN = /^[A-Za-z0-9_+]+( [A-Za-z0-9_+]+)*$/;

export const schemas = {
  screenshot: { label: z.string().max(200).optional() },
  click: {
    x: coord,
    y: coord,
    button: z.enum(["left", "right", "middle"]).default("left"),
    double: z.boolean().default(false),
  },
  type: { text: z.string().min(1).max(MAX_TYPE_CHARS) },
  key: { keys: z.string().min(1).max(200).regex(KEY_PATTERN, "xdotool key syntax, e.g. ctrl+shift+p") },
  scroll: {
    x: coord,
    y: coord,
    direction: z.enum(["up", "down", "left", "right"]),
    amount: z.number().int().min(1).max(MAX_SCROLL_AMOUNT).default(3),
  },
  move: { x: coord, y: coord },
  wait: { ms: z.number().int().min(0).max(MAX_WAIT_MS) },
};

export function sanitizeLabel(label: string | undefined): string {
  const cleaned = (label ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_LABEL_CHARS)
    .replace(/-+$/g, "");
  return cleaned || DEFAULT_LABEL;
}

export function stepFileName(step: number, label: string | undefined): string {
  return `${String(step).padStart(STEP_DIGITS, "0")}-${sanitizeLabel(label)}.png`;
}

/** Highest NNN among existing `NNN-*.png` names, or 0. */
export function lastStepNumber(names: string[]): number {
  let max = 0;
  for (const n of names) {
    const m = /^(\d+)-.*\.png$/.exec(n);
    if (m && !n.endsWith(MODEL_IMAGE_SUFFIX)) max = Math.max(max, Number(m[1]));
  }
  return max;
}

export function fitSize(display: Size): Size {
  const longEdge = Math.max(display.width, display.height);
  const factor = Math.min(
    1,
    MAX_LONG_EDGE_PX / longEdge,
    Math.sqrt(MAX_TOTAL_PIXELS / (display.width * display.height)),
  );
  return {
    width: Math.max(1, Math.floor(display.width * factor)),
    height: Math.max(1, Math.floor(display.height * factor)),
  };
}

/** Maps a pixel-centre point in screenshot space to display pixels, clamped to the display. */
export function toDisplayPoint(scale: ScreenshotScale, x: number, y: number): { x: number; y: number } {
  const px = Math.round(((x + 0.5) * scale.display.width) / scale.image.width - 0.5);
  const py = Math.round(((y + 0.5) * scale.display.height) / scale.image.height - 0.5);
  return {
    x: Math.min(scale.display.width - 1, Math.max(0, px)),
    y: Math.min(scale.display.height - 1, Math.max(0, py)),
  };
}

export function parseGeometry(out: string): Size {
  const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(out);
  if (!m) throw new Error(`unexpected display geometry: ${JSON.stringify(out)}`);
  return { width: Number(m[1]), height: Number(m[2]) };
}

const SCROLL_BUTTON = { up: "4", down: "5", left: "6", right: "7" } as const;
const CLICK_BUTTON = { left: "1", middle: "2", right: "3" } as const;

type Args<K extends keyof typeof schemas> = z.infer<z.ZodObject<(typeof schemas)[K]>>;

export class ComputerUse {
  private step = 0;
  private stepInit: Promise<void> | undefined;
  private scale: ScreenshotScale | undefined;

  constructor(private readonly deps: Deps) {}

  private xdo(args: string[]) {
    return this.deps.exec("xdotool", args);
  }

  private initSteps(): Promise<void> {
    this.stepInit ??= (async () => {
      await this.deps.fs.mkdir(this.deps.artifactDir);
      this.step = lastStepNumber(await this.deps.fs.list(this.deps.artifactDir));
    })();
    return this.stepInit;
  }

  private requireScale(): ScreenshotScale {
    if (!this.scale) throw new Error("take a screenshot first; coordinates are relative to the latest screenshot");
    return this.scale;
  }

  private ok(text: string): ToolResult {
    return { content: [{ type: "text", text }] };
  }

  async screenshot({ label }: Args<"screenshot">): Promise<ToolResult> {
    await this.initSteps();
    const geometry = parseGeometry((await this.xdo(["getdisplaygeometry"])).stdout.toString());
    const image = fitSize(geometry);
    const step = ++this.step;
    const name = stepFileName(step, label);
    const path = `${this.deps.artifactDir}/${name}`;
    const capture = this.deps.capture;
    const grabPath = capture ? `${capture.dir}/${name}` : path;
    const scaledPath = `${path}${MODEL_IMAGE_SUFFIX}`;
    const grab = (out: string, size?: Size) =>
      this.deps.exec("ffmpeg", [
        "-y", "-loglevel", "error", "-f", "x11grab",
        "-video_size", `${geometry.width}x${geometry.height}`,
        "-i", this.deps.display ?? DEFAULT_DISPLAY,
        "-frames:v", "1",
        ...(size ? ["-vf", `scale=${size.width}:${size.height}:flags=lanczos`] : []),
        out,
      ]);
    const grabScaledPath = `${grabPath}${MODEL_IMAGE_SUFFIX}`;
    let data: string;
    if (capture) {
      const write = this.deps.fs.writeFile;
      if (!write) throw new Error("fs.writeFile is required when capture is remote");
      await this.deps.exec("mkdir", ["-p", capture.dir]);
      await grab(grabPath);
      await grab(grabScaledPath, image);
      const [full, scaled] = await Promise.all([capture.readFile(grabPath), capture.readFile(grabScaledPath)]);
      await write(path, full);
      await write(scaledPath, scaled);
      data = scaled.toString("base64");
    } else {
      await grab(path);
      await grab(scaledPath, image);
      data = (await this.deps.fs.readFile(scaledPath)).toString("base64");
    }
    this.scale = { display: geometry, image };
    return {
      content: [
        { type: "image", data, mimeType: "image/png" },
        {
          type: "text",
          text: `saved ${path} (${geometry.width}x${geometry.height}); image shown is ${image.width}x${image.height}; give coordinates in the shown image's pixels`,
        },
      ],
    };
  }

  private async moveTo(x: number, y: number): Promise<{ x: number; y: number }> {
    const p = toDisplayPoint(this.requireScale(), x, y);
    await this.xdo(["mousemove", String(p.x), String(p.y)]);
    return p;
  }

  async click(a: Args<"click">): Promise<ToolResult> {
    const p = await this.moveTo(a.x, a.y);
    const args = ["click"];
    if (a.double) args.push("--repeat", "2", "--delay", "80");
    args.push(CLICK_BUTTON[a.button]);
    await this.xdo(args);
    return this.ok(`${a.double ? "double-" : ""}clicked ${a.button} at display (${p.x}, ${p.y})`);
  }

  async type({ text }: Args<"type">): Promise<ToolResult> {
    await this.xdo(["type", "--delay", String(TYPE_DELAY_MS), "--", text]);
    return this.ok(`typed ${text.length} characters`);
  }

  async key({ keys }: Args<"key">): Promise<ToolResult> {
    await this.xdo(["key", "--", ...keys.split(" ")]);
    return this.ok(`pressed ${keys}`);
  }

  async scroll(a: Args<"scroll">): Promise<ToolResult> {
    const p = await this.moveTo(a.x, a.y);
    await this.xdo(["click", "--repeat", String(a.amount), "--delay", "30", SCROLL_BUTTON[a.direction]]);
    return this.ok(`scrolled ${a.direction} x${a.amount} at display (${p.x}, ${p.y})`);
  }

  async move(a: Args<"move">): Promise<ToolResult> {
    const p = await this.moveTo(a.x, a.y);
    return this.ok(`moved to display (${p.x}, ${p.y})`);
  }

  async wait({ ms }: Args<"wait">): Promise<ToolResult> {
    await this.deps.sleep(ms);
    return this.ok(`waited ${ms} ms`);
  }
}
