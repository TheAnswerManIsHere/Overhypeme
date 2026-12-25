/**
 * What drawingShow.spec.ts stands on (plan docs/plans/PLAN_DRAWING_SHOW_LIVE.md): the real drawing
 * screen on the real page, against typed answers for the pictures, with the browser itself under
 * control. Nothing here reaches into the product. It drives and reads the browser's own boundary:
 *
 * - Time. Playwright's page clock, with animation frames on a timer of a chosen length, so a slow
 *   phone can be driven on purpose and two runs show the same moment.
 * - Chance. `Math.random` restarts from the same seed at each frame, so two runs with the same input
 *   draw the same thing and a difference between them is the input's doing.
 * - The frame. Its canvas is copied, small, right after the page draws it.
 * - Sound. Whatever reaches a Web Audio destination is measured; recordings are counted by address
 *   and by where in them they start.
 * - Vibration, tilt, shake and the iPhone's permission prompt, by the browser events and calls a phone uses.
 *
 * The sound card runs on real time whatever the page's clock says, so a sound is listened to for a
 * short real while.
 */
import zlib from "node:zlib";
import type { BrowserContext, Page, Request } from "@playwright/test";
import { factDetail, stubPublicFacts } from "../helpers/apiStubs";
import { boxOf } from "../helpers/box";
import { FACT_ID, FACT_TEXT, SLUG, json, aiImagePage, stubAiImages } from "../helpers/aiImageStubs";
import { PAID_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "../helpers/testAccounts";
import { expect } from "./fixture";

export const APPROVED = ["vessel", "star", "hero", "honey", "forge"] as const;
export const RETIRED = ["vortex", "mist", "sketch", "constellation", "powerup", "neon", "tuning", "dust"] as const;
export type Shape = "landscape" | "square" | "portrait";

/** The pace every stubbed picture is given: a minute is typical, a minute and a half is long. */
export const PACING = { medianMs: 60_000, p90Ms: 90_000 };
const CREATED = Date.parse("2026-12-20T10:00:00Z");

export interface Drawing {
  attemptId: number;
  status: "drawing" | "done";
  /** How long the server says it has been drawing, at the next page load. */
  elapsedMs: number;
  ordinal: number | null;
  seed: number;
  shape: Shape;
  figure: "human" | "pet";
  kind: "me" | "pet" | "someone";
  image: Buffer;
  /** What the finished picture's address does: answers, waits to be released, or fails. */
  imageAnswer: "serve" | "hold" | "fail";
}

export const drawing = (over: Partial<Drawing> = {}): Drawing => ({
  attemptId: 5, status: "drawing", elapsedMs: 20_000, ordinal: 0, seed: 7, shape: "landscape",
  figure: "human", kind: "me", image: QUADRANTS.landscape, imageAnswer: "serve", ...over,
});

/** The same picture `n` times over, each with its own id: a member who asked for it again and again. Opening the next is a fresh show at the same moment. */
export const copies = (d: Drawing, n: number): Drawing[] => Array.from({ length: n }, (_, i) => ({ ...d, attemptId: d.attemptId + 1000 * (i + 1) }));

// ── pictures the tests can recognise ───────────────────────────────────────────

function png(w: number, h: number, at: (x: number, y: number) => [number, number, number]): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(at(x, y), y * (w * 3 + 1) + 1 + x * 3);
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(8 + body.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), 4 + body.length);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** Top left red, top right green, bottom left blue, bottom right white, with a cyan edge all round: a picture zoomed into loses its edge. */
export const QUADRANT_COLOURS: Record<"tl" | "tr" | "bl" | "br", [number, number, number]> = {
  tl: [220, 30, 30], tr: [30, 190, 60], bl: [40, 60, 220], br: [240, 240, 240],
};
export const EDGE_COLOUR: [number, number, number] = [20, 200, 220];
const quadrants = (w: number, h: number) => png(w, h, (x, y) =>
  Math.min(x, y, w - 1 - x, h - 1 - y) < 0.08 * Math.min(w, h) ? EDGE_COLOUR : QUADRANT_COLOURS[`${y < h / 2 ? "t" : "b"}${x < w / 2 ? "l" : "r"}` as "tl"]);
export const QUADRANTS: Record<Shape, Buffer> = { landscape: quadrants(320, 180), square: quadrants(240, 240), portrait: quadrants(180, 320) };
/** Another picture altogether: magenta all over. */
export const MAGENTA_COLOUR: [number, number, number] = [230, 20, 220];
export const MAGENTA = png(320, 180, () => MAGENTA_COLOUR);

// ── the browser under control ──────────────────────────────────────────────────

/** A small copy of the frame: rows from the top, three bytes a pixel, and the canvas's own size. */
export interface Frame { w: number; h: number; px: number[]; canvasW: number }

interface PageKit {
  frameMs: number;
  frame: number;
  grab: boolean;
  shot: Frame | null;
  copy: () => Frame | null;
  contexts: number;
  allowed: boolean;
  /** Starts listening afresh. */
  hush: () => void;
  /** The loudest fifth of a second since `hush` (or in the last 4.7 s, if that is longer ago), and the brightest. */
  level: () => { rms: number; bright: number };
  playing: Array<{ seconds: number; offset: number; loop: boolean; at: number }>;
  buzzes: number;
  asked: number;
  clicks: number;
}
type KitWindow = Window & { __kit: PageKit };

export interface Browser {
  /** Milliseconds between animation frames: 40 is a steady 25 a second, slower than any phone the show must stay live on. */
  frameMs?: number;
  /** Hold sound until the member taps, as a phone does. */
  soundNeedsTap?: boolean;
  /** Ask before tilt, as an iPhone does, and answer this. */
  tiltPrompt?: "granted" | "denied";
  noWebgl?: boolean;
  noAudio?: boolean;
}

function install(o: Required<Omit<Browser, "tiltPrompt">> & { tiltPrompt: string | null }): void {
  function copy(): Frame | null {
    const c = document.querySelector<HTMLCanvasElement>("[data-testid=ai-picture-show-canvas]");
    if (!c || !c.width) return null;
    const long = 48, w = Math.round(c.width >= c.height ? long : (long * c.width) / c.height), h = Math.round(c.width >= c.height ? (long * c.height) / c.width : long);
    const s = document.createElement("canvas");
    s.width = w; s.height = h;
    const g = s.getContext("2d", { willReadFrequently: true })!;
    g.imageSmoothingQuality = "high";
    g.fillRect(0, 0, w, h);
    g.drawImage(c, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data, px: number[] = [];
    for (let i = 0; i < d.length; i += 4) px.push(d[i]!, d[i + 1]!, d[i + 2]!);
    return { w, h, px, canvasW: c.width };
  }
  const kit: PageKit = { frameMs: o.frameMs, frame: 0, grab: false, shot: null, copy, contexts: 0, allowed: !o.soundNeedsTap, hush: () => {}, level: () => ({ rms: 0, bright: 0 }), playing: [], buzzes: 0, asked: 0, clicks: 0 };
  (window as unknown as KitWindow).__kit = kit;

  // Chance: the same numbers at the same frame, and again whenever a WebGL scene is made.
  let seed = 1;
  const restart = (n: number) => { seed = (n * 7919 + 1) >>> 0; };
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // Frames: every waiting callback runs together, `frameMs` after the last frame, then the copy is taken.
  let waiting = new Map<number, FrameRequestCallback>(), ids = 0, armed: ReturnType<typeof setTimeout> | undefined;
  const run = () => {
    armed = undefined;
    const now = waiting;
    waiting = new Map();
    restart(++kit.frame);
    for (const f of now.values()) f(performance.now());
    if (kit.grab && (kit.shot = copy())) kit.grab = false;
  };
  window.requestAnimationFrame = (f) => {
    waiting.set(++ids, f);
    armed ??= setTimeout(run, kit.frameMs);
    return ids;
  };
  window.cancelAnimationFrame = (id) => { waiting.delete(id); };

  // A scene's first frame comes one whole interval after it is made, whatever was being drawn before it.
  const fresh = () => {
    restart(kit.frame = 0);
    if (armed !== undefined) { clearTimeout(armed); armed = setTimeout(run, kit.frameMs); }
  };

  const context = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, type: string, ...rest: unknown[]) => unknown;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
    if (/webgl/.test(type)) { if (o.noWebgl) return null; fresh(); }
    return context.call(this, type, ...rest);
  } as typeof HTMLCanvasElement.prototype.getContext;

  // Sound: everything that reaches the speakers, whichever context it came from.
  const Real = window.AudioContext;
  // Readers at each destination: a short one for what it sounds like now, and long ones that look back. A long one holds only 0.7 s, so
  // each of the others hears the same sound later than the one before, half a second or so at a time: a sound is still heard however long a stalled page goes between two looks, up to 4.7 s.
  const LOOKS_BACK = 9;
  const taps: Array<{ now: AnalyserNode; past: Array<{ reader: AnalyserNode; high: AnalyserNode; late: number }>; from: number }> = [];
  if (o.noAudio) {
    Object.assign(window, { AudioContext: undefined, webkitAudioContext: undefined });
  } else {
    class Counted extends Real {
      constructor(opts?: AudioContextOptions) { super(opts); kit.contexts++; if (!kit.allowed) void super.suspend(); }
      override get state() { return kit.allowed ? super.state : "suspended"; }
      override resume() { return kit.allowed ? super.resume() : new Promise<void>(() => { /* held until a tap */ }); }
    }
    Object.assign(window, { AudioContext: Counted, webkitAudioContext: Counted });
    const connect = AudioNode.prototype.connect as (this: AudioNode, ...a: unknown[]) => unknown;
    AudioNode.prototype.connect = function (this: AudioNode, ...a: unknown[]) {
      if (a[0] instanceof AudioDestinationNode) {
        const reader = (fftSize: number) => new AnalyserNode(this.context, { fftSize, smoothingTimeConstant: 0 });
        const now = reader(8192);
        connect.call(this, now);
        // Each overlaps the next by one piece, so no fifth of a second falls between two of them.
        const past = Array.from({ length: LOOKS_BACK }, (_, i) => ({ reader: reader(32768), high: reader(32768), late: (i * (32768 - 8192)) / this.context.sampleRate }));
        // What lies between 2,500 and 6,000 Hz, where the lightning is and the music hardly reaches: steep enough that none of the music below leaks through.
        let high: AudioNode = this;
        for (const type of ["highpass", "highpass", "highpass", "highpass", "highpass", "lowpass", "lowpass"] as const) {
          const cut = new BiquadFilterNode(this.context, { type, frequency: type === "highpass" ? 2500 : 6000 });
          connect.call(high, cut);
          high = cut;
        }
        for (const { reader: to, high: too, late } of past) {
          if (!late) { connect.call(this, to); connect.call(high, too); continue; }
          const after = new DelayNode(this.context, { maxDelayTime: late, delayTime: late });
          connect.call(high, after);
          connect.call(after, too);
          const wait = new DelayNode(this.context, { maxDelayTime: late, delayTime: late });
          connect.call(this, wait);
          connect.call(wait, to);
        }
        taps.push({ now, past, from: 0 });
      }
      return connect.apply(this, a);
    } as typeof AudioNode.prototype.connect;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when?: number, offset?: number, duration?: number) {
      if (this.buffer && this.buffer.duration > 3) kit.playing.push({ seconds: this.buffer.duration, offset: offset ?? 0, loop: this.loop, at: performance.now() });
      if (duration === undefined) start.call(this, when, offset); else start.call(this, when, offset, duration);
    };
    kit.hush = () => { for (const t of taps) t.from = t.now.context.currentTime; };
    kit.level = () => {
      let sum = 0, bright = 0;
      for (const { now: t, past, from: since } of taps) {
        if (t.context.state !== "running") continue;
        const piece = t.fftSize, heard = t.context.currentTime - since;
        /** The power of the strongest fifth of a second a long reader holds from since `hush`. */
        const strongest = (reader: AnalyserNode, late: number) => {
          const d = new Float32Array(reader.fftSize);
          reader.getFloatTimeDomainData(d);
          const oldest = Math.max(0, d.length - Math.floor((heard - late) * t.context.sampleRate));
          let most = 0;
          for (let end = d.length; end - piece >= oldest; end -= piece / 4) {
            let power = 0;
            for (let i = end - piece; i < end; i++) power += (d[i]! * d[i]!) / piece;
            most = Math.max(most, power);
          }
          return most;
        };
        let loudest = 0, brightest = 0;
        for (const { reader, high, late } of past) {
          // Nothing in this one is from since `hush`, nor in those later still.
          if (late >= heard) break;
          loudest = Math.max(loudest, strongest(reader, late));
          brightest = Math.max(brightest, strongest(high, late));
        }
        sum += loudest; bright += brightest;
      }
      return { rms: Math.sqrt(sum), bright: Math.sqrt(bright) };
    };
  }
  // The gesture a browser waits for before it lets a page be heard.
  for (const t of ["pointerup", "click", "keydown"]) window.addEventListener(t, () => { kit.allowed = true; }, true);

  Object.defineProperty(navigator, "vibrate", { configurable: true, value: () => { kit.buzzes++; return true; } });
  for (const E of [window.DeviceOrientationEvent, window.DeviceMotionEvent] as unknown as Array<{ requestPermission?: () => Promise<string> }>) {
    if (o.tiltPrompt === null) delete E.requestPermission;
    else E.requestPermission = () => { kit.asked++; return Promise.resolve(o.tiltPrompt!); };
  }
}

const breathe = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** This worker's signed-in session. One real sign-in serves all its tests: an account may sign in only 30 times in 15 minutes. */
let session: Awaited<ReturnType<BrowserContext["cookies"]>> | null = null;

export class Screen {
  /** Every audio recording the page asked for, by address. */
  readonly recordings: string[] = [];
  /** Audio requests: answered, kept waiting, or failed. */
  audioAnswer: "serve" | "hold" | "fail" = "serve";
  private heldAudio: Array<() => void> = [];
  private heldImages: Array<() => void> = [];
  private showing: Drawing | null = null;
  /** Requests on their way, but for those a test is holding back. */
  private busy = new Set<Request>();

  private constructor(readonly page: Page, readonly drawings: Drawing[]) {}

  /** Signs in, stands the page's answers and the browser's controls up, and opens nothing yet. */
  static async prepare(page: Page, drawings: Drawing[], browser: Browser = {}): Promise<Screen> {
    const s = new Screen(page, drawings);
    page.on("request", (r) => s.busy.add(r));
    for (const over of ["requestfinished", "requestfailed"] as const) page.on(over as "requestfinished", (r) => s.busy.delete(r));
    page.on("framenavigated", (f) => { if (f === page.mainFrame()) s.busy.clear(); });
    await page.setViewportSize({ width: 340, height: 800 });
    if (session) await page.context().addCookies(session);
    else {
      await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
      session = await page.context().cookies();
    }
    await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canDrawAiImage: true })] });
    await stubAiImages(page);
    await page.route(/\/api\/member-pictures$/, (r) => json(r, { pictures: drawings.map((d) => s.state(d)), credits: 2 }));
    await page.route(/\/api\/member-pictures\/\d+$/, (r) => {
      const d = drawings.find((x) => r.request().url().endsWith(`/${x.attemptId}`));
      return d ? json(r, { picture: s.state(d), credits: 2 }) : json(r, {}, 404);
    });
    await page.route(/\/api\/overhypes\/ai-user\/image/, async (r) => {
      const d = drawings.find((x) => r.request().url().includes(`pic${x.attemptId}.png`))!;
      if (d.imageAnswer === "fail") return r.abort();
      if (d.imageAnswer === "hold") { s.busy.delete(r.request()); await new Promise<void>((go) => s.heldImages.push(go)); }
      return r.fulfill({ status: 200, contentType: "image/png", body: d.image });
    });
    await page.route(new RegExp(`/api/ai-images/${SLUG}$`), (r) => json(r, aiImagePage(true)));
    // Vite serves a source file and its address-only module alike; only a request for the sound itself counts.
    await page.route(/\.(mp3|m4a|aac|ogg|opus|webm|wav)(\?.*)?$/, async (r) => {
      if (r.request().resourceType() === "script") return r.continue();
      s.recordings.push(new URL(r.request().url()).pathname);
      if (s.audioAnswer === "fail") return r.abort();
      if (s.audioAnswer === "hold") { s.busy.delete(r.request()); await new Promise<void>((go) => s.heldAudio.push(go)); }
      return r.continue();
    });
    // Paused: installed alone, the page's clock would also run on by itself.
    const now = Date.now();
    await page.clock.install({ time: now });
    await page.clock.pauseAt(now + 1_000);
    await page.addInitScript(install, {
      frameMs: browser.frameMs ?? 40, soundNeedsTap: browser.soundNeedsTap ?? false, tiltPrompt: browser.tiltPrompt ?? null,
      noWebgl: browser.noWebgl ?? false, noAudio: browser.noAudio ?? false,
    });
    return s;
  }

  private state(d: Drawing): Record<string, unknown> {
    const done = d.status === "done";
    return {
      attemptId: d.attemptId, factId: FACT_ID, status: d.status, reason: null, creditReturned: false,
      aiImageId: done ? 77 : null, imageUrl: done ? `/api/overhypes/ai-user/image?storagePath=pic${d.attemptId}.png` : null,
      aspectRatio: d.shape, caption: null, drawnAs: { name: "Rex", pronouns: "he/him" }, slug: done ? SLUG : null,
      createdAt: new Date(CREATED).toISOString(), serverNow: new Date(CREATED + d.elapsedMs).toISOString(),
      gagId: 9, subject: { kind: d.kind, name: "Rex", pronouns: "he/him" },
      pacing: PACING, showOrdinal: d.ordinal, showSeed: d.seed, figure: d.figure,
    };
  }

  get section() { return this.page.getByTestId("ai-picture-drawing-progress"); }
  get canvas() { return this.page.getByTestId("ai-picture-show-canvas"); }
  get phrase() { return this.page.getByTestId("ai-picture-phrase"); }
  get wink() { return this.page.getByTestId("ai-picture-show-wink"); }
  get invite() { return this.page.getByTestId("ai-picture-show-invite"); }
  get mute() { return this.page.getByTestId("ai-picture-show-mute"); }
  get continueButton() { return this.page.getByTestId("ai-picture-continue"); }

  /**
   * Opens the drawing screen for a picture and waits for its show to arrive: by its link the first
   * time, as from the Library, and from then on by its Show button on the page, as a member with
   * several pictures under way does. `reload` always comes in by the link.
   */
  async open(d: Drawing = this.drawings[0]!, how: "switch" | "reload" = "switch"): Promise<void> {
    if (how === "switch" && this.showing && this.showing !== d) {
      const row = this.drawings.filter((x) => x !== this.showing).indexOf(d);
      await this.canvas.evaluate((el) => { (el as HTMLElement).dataset["leaving"] = "1"; });
      await this.page.getByTestId("ai-picture-other-drawing").nth(row).getByRole("button", { name: "Show" }).click();
      await this.until(async () => (await this.page.locator("[data-testid=ai-picture-show-canvas]:not([data-leaving])").count()) > 0, 1);
    } else {
      await this.page.goto(`/facts/${FACT_ID}/ai-image?attempt=${d.attemptId}`);
      await this.until(() => this.section.isVisible(), 20);
    }
    this.showing = d;
    await this.arrive();
  }

  /** Lets everything the page asked for land, then draws its first second. The clock waits meanwhile, so every opening of a picture begins its show at the same moment. */
  async arrive(): Promise<void> {
    const end = Date.now() + 30_000;
    for (let quietSince = Date.now(); Date.now() - quietSince < 250;) {
      if (this.busy.size) quietSince = Date.now();
      if (Date.now() > end) throw new Error(`still loading: ${[...this.busy].map((r) => r.url())}`);
      await breathe(25);
    }
    await this.run(1000);
  }

  /** Moves the page's clock until something on it is so. */
  async until(ok: () => Promise<boolean>, stepMs = 100, realMs = 30_000): Promise<void> {
    const end = Date.now() + realMs;
    while (!(await ok())) {
      if (Date.now() > end) throw new Error("the page never got there");
      await this.page.clock.runFor(stepMs);
      await breathe(20);
    }
  }

  /** Moves the page's clock on. */
  run(ms: number): Promise<void> { return this.page.clock.runFor(ms); }

  /** Moves the clock on in steps with real time between them, for a page that is waiting on answers too. */
  async pass(ms: number, stepMs = 500, realMs = 60): Promise<void> {
    for (let t = 0; t < ms; t += stepMs) { await this.run(Math.min(stepMs, ms - t)); await breathe(realMs); }
  }

  /** The animation the screen says it is showing. */
  async name(): Promise<string> { return (await this.section.getAttribute("data-animation")) ?? ""; }

  bar(): Promise<number> {
    return this.page.getByTestId("ai-picture-bar").evaluate((el) => parseFloat((el as HTMLElement).style.width));
  }

  /** The frame as it is right after the next time the page draws. */
  async shot(): Promise<Frame> {
    await this.page.evaluate(() => { const k = (window as unknown as KitWindow).__kit; k.shot = null; k.grab = true; });
    await this.run(110);
    // A screen that asks for no frames holds a still image: read it as it stands.
    const f = await this.page.evaluate(() => { const k = (window as unknown as KitWindow).__kit; return k.shot ?? k.copy(); });
    if (!f) throw new Error("the frame was never drawn");
    return f;
  }

  setFrameMs(ms: number): Promise<void> { return this.page.evaluate((v) => { (window as unknown as KitWindow).__kit.frameMs = v; }, ms); }
  kit<K extends "contexts" | "buzzes" | "asked" | "playing">(k: K): Promise<PageKit[K]> {
    return this.page.evaluate((key) => (window as unknown as KitWindow).__kit[key], k) as Promise<PageKit[K]>;
  }

  /** The loudest moment, and the brightest, of what reached the speakers over a real while; the page's clock keeps up. What is done `during` it is heard from its first instant. */
  async listen(realMs: number, during?: () => Promise<void>): Promise<{ rms: number; bright: number }> {
    const top = { rms: 0, bright: 0 };
    const look = async () => {
      const l = await this.page.evaluate(() => (window as unknown as KitWindow).__kit.level());
      top.rms = Math.max(top.rms, l.rms); top.bright = Math.max(top.bright, l.bright);
    };
    await this.page.evaluate(() => (window as unknown as KitWindow).__kit.hush());
    await during?.();
    const end = Date.now() + realMs;
    let last = Date.now();
    while (Date.now() < end) {
      await look();
      // Never ahead of real time, however fast the machine looks, or a listen after ready would outlast Continue's countdown.
      await breathe(Math.max(0, last + 34 - Date.now()));
      const now = Date.now();
      await this.run(now - last);
      last = now;
    }
    // A starved machine's looks can all fall in the first moments, before there is a fifth of a second to judge.
    await look();
    return top;
  }

  // ── what a member does ──────────────────────────────────────────────────────

  private async point(x: number, y: number): Promise<[number, number]> {
    await this.canvas.scrollIntoViewIfNeeded();
    const b = await boxOf(this.canvas, "the show");
    return [b.x + b.width * x, b.y + b.height * y];
  }
  async down(x: number, y: number): Promise<void> { await this.page.mouse.move(...(await this.point(x, y))); await this.page.mouse.down(); }
  async move(x: number, y: number): Promise<void> { await this.page.mouse.move(...(await this.point(x, y))); }
  async up(): Promise<void> { await this.page.mouse.up(); }
  /** One second across the middle of the show and back. */
  async drag(): Promise<void> {
    await this.down(0.3, 0.45);
    for (let i = 1; i <= 15; i++) { await this.move(0.5 - 0.2 * Math.cos((i / 15) * Math.PI * 2), 0.5 + 0.12 * Math.sin((i / 15) * Math.PI * 2)); await this.run(66); }
    await this.up();
  }
  async tap(x = 0.5, y = 0.5): Promise<void> { await this.down(x, y); await this.run(66); await this.up(); }
  /** Leans the phone from however it is being held (45 degrees back), in degrees: right edge down, and top tipped away. */
  async tilt(rollDeg: number, tipDeg: number): Promise<void> {
    // A phone held back reports a lean to the side alone in both its angles. Turning `gamma` by itself tips it as well, and a show deaf to the side would answer that.
    const deg = Math.PI / 180, roll = rollDeg * deg, tip = (45 + tipDeg) * deg;
    const beta = Math.asin(Math.cos(roll) * Math.sin(tip)) / deg, gamma = Math.atan2(Math.sin(roll), Math.cos(roll) * Math.cos(tip)) / deg;
    await this.page.evaluate((lean) => { window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 0, ...lean })); }, { beta, gamma });
  }
  async shake(): Promise<void> {
    for (let i = 0; i < 8; i++) {
      await this.page.evaluate((s) => {
        const a = { x: 26 * s, y: 9 * s, z: 4 };
        window.dispatchEvent(new DeviceMotionEvent("devicemotion", { acceleration: a, accelerationIncludingGravity: { ...a, z: 13.8 }, interval: 16 }));
      }, i % 2 ? -1 : 1);
      await this.run(66);
    }
  }

  // ── what the server and the network do ─────────────────────────────────────

  /** Leaves for the library over a slow connection: this screen has gone, and the next page's code has not come. Returns what lets it come. */
  async leave(): Promise<() => void> {
    const held: Array<() => void> = [];
    let slow = true;
    await this.page.route("**/*", async (r) => {
      if (slow && r.request().resourceType() === "script") await new Promise<void>((go) => held.push(go));
      await r.fallback();
    });
    await this.page.getByTestId("ai-picture-drawing-library").click();
    await this.until(async () => !(await this.section.isVisible()));
    return () => { slow = false; for (const go of held.splice(0)) go(); };
  }

  /** The server says a picture is ready; the page hears it at its next read. */
  async finish(d: Drawing = this.drawings[0]!): Promise<void> {
    d.elapsedMs += 5_000;
    d.status = "done";
    await this.until(async () => (await this.page.getByTestId("ai-picture-stage-done").getAttribute("aria-current")) === "step");
  }
  /** How many finished pictures the page has asked for and is still waiting on. */
  get imagesWaiting(): number { return this.heldImages.length; }
  releaseImages(): void { for (const go of this.heldImages.splice(0)) go(); }
  releaseAudio(): void { this.audioAnswer = "serve"; for (const go of this.heldAudio.splice(0)) go(); }
}

// ── reading frames ─────────────────────────────────────────────────────────────

/** The share of the frame that visibly differs: pixels whose colour moved by more than `by` (of 255) on some channel. */
export function changed(a: Frame, b: Frame, by = 12): number {
  expect([b.w, b.h]).toEqual([a.w, a.h]);
  let n = 0;
  for (let i = 0; i < a.px.length; i += 3) if (Math.max(...[0, 1, 2].map((c) => Math.abs(a.px[i + c]! - b.px[i + c]!))) > by) n++;
  return n / (a.px.length / 3);
}
/** The share of the frame painted in one colour. */
export function painted(f: Frame, colour: readonly number[], within = 50): number {
  let n = 0;
  for (let i = 0; i < f.px.length; i += 3) if (colour.every((v, c) => Math.abs(f.px[i + c]! - v) <= within)) n++;
  return n / (f.px.length / 3);
}
/** Mean difference per channel, of 255. */
export function distance(a: Frame, b: Frame): number {
  return a.px.reduce((s, v, i) => s + Math.abs(v - b.px[i]!), 0) / a.px.length;
}
/** How much a series of moments differs from the same moments of another, at its most. */
export function mostChanged(a: Frame[], b: Frame[]): number { return Math.max(...a.map((f, i) => changed(f, b[i]!))); }
/** What stays lit through all of these moments: a drawn shape holds its place while the ink around it moves on. */
export const lasting = (frames: Frame[]): Frame => ({ ...frames[0]!, px: frames[0]!.px.map((_, i) => Math.min(...frames.map((f) => f.px[i]!))) });
/** These moments averaged: what the show has grown to, without the churn of one moment. */
export const average = (frames: Frame[]): Frame => ({ ...frames[0]!, px: frames[0]!.px.map((_, i) => frames.reduce((n, f) => n + f.px[i]!, 0) / frames.length) });
/** How far a frame's light spreads down against across: above 1 stands, below 1 lies. Weighted by brightness, on the frame's own proportions. */
export function stance(f: Frame): number {
  let n = 0, mx = 0, my = 0, xx = 0, yy = 0;
  for (let pass = 0; pass < 2; pass++) for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) {
    const i = (y * f.w + x) * 3, light = Math.max(0, Math.max(f.px[i]!, f.px[i + 1]!, f.px[i + 2]!) - 70);
    if (pass === 0) { n += light; mx += light * x; my += light * y; } else { xx += light * (x - mx / n) ** 2; yy += light * (y - my / n) ** 2; }
  }
  return Math.sqrt(yy / Math.max(1e-6, xx));
}
/** The mean colour of a rectangle of the frame, given as shares of it. */
export function colourAt(f: Frame, x0: number, y0: number, x1: number, y1: number): [number, number, number] {
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = Math.floor(y0 * f.h); y < y1 * f.h; y++) for (let x = Math.floor(x0 * f.w); x < x1 * f.w; x++) {
    for (let c = 0; c < 3; c++) sum[c]! += f.px[(y * f.w + x) * 3 + c]!;
    n++;
  }
  return sum.map((v) => v / n) as [number, number, number];
}
