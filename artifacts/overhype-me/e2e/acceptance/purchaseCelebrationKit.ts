/**
 * What the purchase-celebration acceptance tests share (docs/plans/PLAN_PURCHASE_CELEBRATION.md, Issue #2186).
 * LOCKED with them: .agents/acceptance/purchase-celebration.json lists it.
 *
 * Purchases are real, on the purchase stack (`purchaseKit.ts`). What a browser
 * cannot show directly is observed at its own boundary, never through a hook in
 * the product: what reaches the speakers, the frames the page asks for, the
 * tilt events a phone sends, a missing WebGL.
 */
import type { Browser, Page } from "@playwright/test";
import { expect } from "./fixture";
import { cardForm, celebration, choose, hypiumOf, keepCelebrations, member, SOON, type MemberOptions, type Person, type Purchase } from "./purchaseKit";

export const FIVE = ["crowd", "entrance", "forge", "reaction", "sky"];

export interface Phone {
  /** The page draws a celebration's frames only when the test asks, 41 ms apart (an odd length, so no cue falls exactly between two frames), with the same chance every time. */
  stepped?: boolean;
  /** Milliseconds between frames, on a device that cannot keep up. */
  frameMs?: number;
  /** On a machine too slow to draw every frame, the ones it missed are run when the next one comes, so a celebration keeps to the clock and is not given the still, which has other sounds. Nothing is painted, so that costs little. For a test of what is heard. */
  steady?: boolean;
  noWebgl?: boolean;
  /** Hold sound until a touch, whatever came before, as a phone does on a page it has only just loaded. */
  soundNeedsTouch?: boolean;
  /** Only an audio session started inside a press is ever heard, as on an iPhone: the page having been touched is not enough. */
  soundNeedsPress?: boolean;
  /** Ask before tilt, as an iPhone does. The question stays up until `answerTilt`. */
  tiltPrompt?: boolean;
  reducedMotion?: boolean;
}

interface Kit { step: (frames: number) => void; contexts: number; loud: (recordings?: boolean) => number; asked: number; answer: () => void; allowed: boolean; shown: number; stayed: number; heardAfter: number | null; widths: number[] }
type KitWindow = Window & { __celebrationKit: Kit };

function install(o: Phone): void {
  const kit: Kit = { step: () => {}, contexts: 0, loud: () => 0, asked: 0, answer: () => {}, allowed: !o.soundNeedsTouch, shown: 0, stayed: 0, heardAfter: null, widths: [] };
  (window as unknown as KitWindow).__celebrationKit = kit;

  // When the celebration now up appeared, and how long the last one stayed, by the page's own clock.
  new MutationObserver(() => {
    const now = document.querySelector("[data-celebration]"), up = now !== null;
    if (up && kit.shown === 0) kit.widths = [];
    // Every size its picture is drawn at, as it changes; none once the still has taken its place.
    const canvas = now?.querySelector("canvas"), width = canvas ? (canvas.hasAttribute("width") ? canvas.width : undefined) : kit.widths.length > 0 && up ? 0 : undefined;
    if (width !== undefined && width !== kit.widths.at(-1)) kit.widths.push(width);
    if (up === kit.shown > 0) return;
    if (!up) kit.stayed = performance.now() - kit.shown;
    kit.shown = up ? performance.now() : 0;
    if (up) kit.heardAfter = null;
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["width"] });

  if (o.noWebgl) {
    const real = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, type: string, ...rest: unknown[]) => unknown;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) { return /webgl/.test(type) ? null : real.call(this, type, ...rest); } as typeof HTMLCanvasElement.prototype.getContext;
  }

  const raf = window.requestAnimationFrame.bind(window);
  if (o.steady) {
    for (const draw of ["drawArrays", "drawArraysInstanced"]) Object.assign(WebGL2RenderingContext.prototype, { [draw]: () => {} });
    // 40 ms apart: a celebration draws less when frames come more than 1/24 s apart. Only what one frame asks of the next can have
    // missed any: something new starts at the frame it is given, as in any browser.
    const apart = 40;
    let waiting = new Map<number, { f: FrameRequestCallback; goesOn: boolean }>(), now = waiting, ids = 1e6, last = 0, booked = false, running = false;
    const run = (at: number, missed: boolean) => {
      now = waiting; waiting = new Map(); running = true;
      for (const [id, w] of now) {
        if (missed && !w.goesOn) waiting.set(id, w);
        else try { w.f(at); } catch (e) { reportError(e); }
      }
      running = false;
    };
    const frame = (at: number) => {
      booked = false;
      for (let t = last + apart; t < at; t += apart) run(t, true);
      run(at, false); last = at;
    };
    window.requestAnimationFrame = (f) => { if (!booked) { booked = true; raf(frame); } waiting.set(++ids, { f, goesOn: running }); return ids; };
    window.cancelAnimationFrame = (id) => { waiting.delete(id); now.delete(id); };
  }
  if (o.frameMs) window.requestAnimationFrame = (f) => window.setTimeout(() => f(performance.now()), o.frameMs) as unknown as number;
  if (o.frameMs) window.cancelAnimationFrame = (id) => { window.clearTimeout(id); };
  if (o.stepped) {
    // Muted, as a member may have left it: a sound is timed by the sound card, not by the frames, and would take chance at its own moments.
    localStorage.setItem("overhype.drawingShow.muted", "1");
    let waiting = new Map<number, FrameRequestCallback>(), ids = 1e6, now = 0, seed = 1, frame = 0, on = false;
    const cancel = window.cancelAnimationFrame.bind(window);
    const open = HTMLDialogElement.prototype.showModal;
    const append = Element.prototype.append;
    // From the moment a modal is put on the page, chance and frames are the test's.
    Element.prototype.append = function (this: Element, ...n: (Node | string)[]) {
      if (n.some((x) => x instanceof HTMLDialogElement)) { on = true; seed = 1; frame = 0; now = performance.now(); }
      append.apply(this, n);
    };
    HTMLDialogElement.prototype.showModal = function () { open.call(this); };
    const chance = Math.random;
    Math.random = () => {
      if (!on) return chance();
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    window.requestAnimationFrame = (f) => {
      if (!document.querySelector("dialog[open]") && !on) return raf(f);
      waiting.set(++ids, f);
      return ids;
    };
    window.cancelAnimationFrame = (id) => { if (!waiting.delete(id)) cancel(id); };
    kit.step = (frames) => {
      for (let i = 0; i < frames; i++) {
        const run = waiting; waiting = new Map(); now += 41;
        // Afresh each frame, so whatever else on the page asks for chance between two frames changes neither.
        seed = (++frame * 7919) >>> 0;
        for (const f of run.values()) f(now);
      }
      if (!document.querySelector("dialog[open]")) on = false;
    };
  }

  // Everything that reaches the speakers, whichever context it came from.
  const Real = window.AudioContext, ears: AnalyserNode[] = [], pressed = new WeakSet<BaseAudioContext>(), recorded = new WeakSet<BaseAudioContext>();
  let pressing = false;
  const may = (a: BaseAudioContext) => kit.allowed && (!o.soundNeedsPress || pressed.has(a));
  class Counted extends Real {
    constructor(opts?: AudioContextOptions) { super(opts); kit.contexts++; if (!may(this)) void super.suspend(); }
    override get state(): AudioContextState { return may(this) ? super.state : "suspended"; }
    /** The drawing screen plays recordings; a celebration's sounds are made in code. That tells whose sound it is. */
    override decodeAudioData(...a: Parameters<AudioContext["decodeAudioData"]>) { recorded.add(this); return super.decodeAudioData(...a); }
    override resume() { if (pressing) pressed.add(this); return may(this) ? super.resume() : new Promise<void>(() => { /* held until a touch */ }); }
  }
  Object.assign(window, { AudioContext: Counted, webkitAudioContext: Counted });
  const connect = AudioNode.prototype.connect as (this: AudioNode, ...a: unknown[]) => unknown;
  AudioNode.prototype.connect = function (this: AudioNode, ...a: unknown[]) {
    if (a[0] instanceof AudioDestinationNode) { const e = new AnalyserNode(this.context, { fftSize: 32768 }); connect.call(this, e); ears.push(e); }
    return connect.apply(this, a);
  } as typeof AudioNode.prototype.connect;
  kit.loud = (recordings = false) => {
    let sum = 0;
    for (const e of ears) {
      if (e.context.state !== "running" || (recordings && !recorded.has(e.context))) continue;
      const d = new Float32Array(e.fftSize); e.getFloatTimeDomainData(d);
      for (const x of d) sum += (x * x) / d.length;
    }
    return Math.sqrt(sum);
  };
  // How long after it appeared a celebration was first heard, however late the test asks.
  window.setInterval(() => { if (kit.shown && kit.heardAfter === null && kit.loud() > 0.002) kit.heardAfter = performance.now() - kit.shown; }, 50);
  for (const t of ["pointerup", "click", "keydown"]) window.addEventListener(t, (e) => {
    kit.allowed = true;
    // A press is the buyer's own. The stand-in payment page presses its button by script, and no phone would take that for one.
    if (e.isTrusted) { pressing = true; setTimeout(() => { pressing = false; }); }
  }, true);

  for (const E of [window.DeviceOrientationEvent, window.DeviceMotionEvent] as unknown as Array<{ requestPermission?: () => Promise<string> }>) {
    if (o.tiltPrompt) E.requestPermission = () => { kit.asked++; return new Promise((yes) => { const was = kit.answer; kit.answer = () => { was(); yes("granted"); }; }); };
    else delete E.requestPermission;
  }
}

/** A signed-in member on a phone-sized browser that leaves celebrations up. */
export async function buyer(browser: Browser, label: string, phone: Phone = {}, opts: MemberOptions = {}): Promise<Person> {
  const person = await member(browser, label, opts);
  await onPhone(person, person.page, phone);
  return person;
}
export async function onPhone(person: Person, page: Page, phone: Phone = {}): Promise<void> {
  await keepCelebrations(page);
  await page.setViewportSize({ width: 320, height: 640 });
  if (phone.reducedMotion) await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(install, phone);
  await page.reload();
}

/** The payment completes in Stripe's own frame: nothing in our page is touched. */
export async function payUntouched(page: Page): Promise<void> {
  await cardForm(page);
  await page.getByTestId("stripe-stub-pay").evaluate((b) => { (b as HTMLButtonElement).click(); });
}
/** From a page inside the app to paid, by the footer's Pricing link, or on the two making pages, which have no footer, by the Hypium balance. */
export async function buyFrom(page: Page, at: string | null, what: Purchase): Promise<void> {
  if (at !== null) await page.goto(at);
  // The link itself, wherever this page's own bars leave it on a small screen.
  await page.locator("[data-testid=footer-pricing], [data-making-page] [data-testid=nav-credits-chip]").evaluate((way) => { (way as HTMLElement).click(); });
  await choose(page, what);
  await payUntouched(page);
}

/** The celebration is up; which of the five it is. */
export async function celebrating(page: Page): Promise<string> {
  await expect(celebration(page)).toBeVisible(SOON);
  return (await celebration(page).getAttribute("data-celebration"))!;
}
/** How long the celebration has been up, in milliseconds, however late the test noticed it. */
export const upFor = (page: Page): Promise<number> => page.evaluate(() => performance.now() - (window as unknown as KitWindow).__celebrationKit.shown);
/** How long the one that has just gone was up, in milliseconds. */
/** The sizes the last celebration was drawn at, in turn, kept by the page itself: a test asking now and then can miss one. 0 is the still. */
export const drawnAt = (page: Page): Promise<number[]> => page.evaluate(() => (window as unknown as KitWindow).__celebrationKit.widths);
export const stayed = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as KitWindow).__celebrationKit.stayed);
/** How long after it appeared this one was first heard, in milliseconds. */
export async function heardAfter(page: Page): Promise<number> {
  const at = () => page.evaluate(() => (window as unknown as KitWindow).__celebrationKit.heardAfter);
  await expect.poll(at, { message: "something reaches the speakers", timeout: SOON.timeout }).not.toBeNull();
  return (await at())!;
}
/** None is up now. Looked at once: one that is playing ends by itself, so asking until there is none would always be answered. */
export async function noneUp(page: Page): Promise<void> { expect(await page.locator("[data-celebration]").count(), "no celebration is up").toBe(0); }
/** None has come. A pack's, the shortest, is up for over five seconds, longer than any wait here, so one that came is still there to be seen. */
export async function none(page: Page, forMs = 2_500): Promise<void> {
  await page.waitForTimeout(forMs);
  await noneUp(page);
}
/** Off the page: one a window beneath has hidden from screen readers is still on the screen, so it is not looked for by its role. */
export async function gone(page: Page, within = 20_000): Promise<void> { await expect(page.locator("[data-celebration]")).toHaveCount(0, { timeout: within }); }
export const leaveBy = (page: Page) => celebration(page).getByRole("button", { name: "Close" });

export const loud = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as KitWindow).__celebrationKit.loud());
export const contexts = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as KitWindow).__celebrationKit.contexts);
export const askedForTilt = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as KitWindow).__celebrationKit.asked);
export const answerTilt = (page: Page): Promise<void> => page.evaluate(() => { (window as unknown as KitWindow).__celebrationKit.answer(); });
export const heard = (page: Page, within = SOON.timeout): Promise<void> => expect.poll(() => loud(page), { message: "something reaches the speakers", timeout: within }).toBeGreaterThan(0.002);
/** How loud the drawing screen's recordings are at the speakers, whatever else is playing. */
export const drawingLoud = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as KitWindow).__celebrationKit.loud(true));
export async function silent(page: Page): Promise<void> {
  await page.waitForTimeout(900);
  expect(await loud(page), "nothing reaches the speakers").toBeLessThan(0.0005);
}

/** The buyer leans the phone: `right` is how far its right edge dips, in degrees. */
export const lean = (page: Page, right: number): Promise<void> =>
  page.evaluate((g) => { window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 0, beta: 45, gamma: g })); }, right);
export const step = (page: Page, frames: number): Promise<void> => page.evaluate((n) => { (window as unknown as KitWindow).__celebrationKit.step(n); }, frames);
/** The next frame, as 24 by 48 cells of colour. */
export const picture = (page: Page): Promise<number[]> => page.evaluate(() => {
  (window as unknown as KitWindow).__celebrationKit.step(1);
  const c = document.querySelector<HTMLCanvasElement>("dialog[open] canvas")!, s = document.createElement("canvas");
  s.width = 24; s.height = 48;
  const g = s.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingQuality = "high"; g.drawImage(c, 0, 0, 24, 48);
  return [...g.getImageData(0, 0, 24, 48).data].filter((_, i) => i % 4 !== 3);
});
/** How far apart two frames are, per cell, on a scale of 255. */
export const apart = (a: number[], b: number[]): number => a.reduce((s, v, i) => s + Math.abs(v - b[i]!), 0) / a.length;

/** Everything a screen reader is told from now on, by any live region. */
export async function listen(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const said: string[] = []; (window as unknown as { __said: string[] }).__said = said;
    const live = (n: Node | null): Element | null => (n instanceof Element ? n : n?.parentElement ?? null)?.closest('[role="status"],[role="alert"],[aria-live="polite"],[aria-live="assertive"]') ?? null;
    // A region filled in one go is read out in one go, however many pieces it was filled with.
    new MutationObserver((ms) => {
      const filled = new Set<Element>();
      for (const m of ms) for (const n of m.addedNodes) if (live(n) && n.textContent?.trim()) filled.add(live(n)!);
      for (const region of filled) said.push(region.textContent!.trim());
    }).observe(document.body, { childList: true, subtree: true });
  });
  return () => page.evaluate(() => (window as unknown as { __said: string[] }).__said);
}
export { hypiumOf };
