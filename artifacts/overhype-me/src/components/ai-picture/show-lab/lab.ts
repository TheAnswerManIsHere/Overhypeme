/**
 * @purpose The drawing show lab page (prototype phase, #2046; plan docs/plans/PLAN_DRAWING_SHOW_LAB.md): picks a blind sample and a wait, runs the shared harness — clock, bar, inputs, sound, haptics, quality ladder, still image — and hands each frame to the sample. PROTOTYPE, served only by the dev server.
 * @subsystem visual-pipeline
 */
import { readClock, stageLine, type WaitMode } from "./clock";
import { createLadder, LEVEL_SCALE, type Ladder, type Level } from "./quality";
import { createInputHub, motionNeedsPermission, requestMotion } from "./input";
import { createHaptics, createSoundBus, type SoundBus } from "./feel";
import { drawStandIn } from "./picture";
import { ROSTER } from "./roster";
import type { LabContext, Sample } from "./types";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const frameEl = $<HTMLDivElement>("frame");
const fill = $<HTMLElement>("fill");
const stage = $<HTMLElement>("stage");
const phrase = $<HTMLElement>("phrase");
const debug = $<HTMLElement>("debug");
const muteBtn = $<HTMLButtonElement>("mute");
const invite = $<HTMLButtonElement>("invite");
const startNote = $<HTMLElement>("start");
const letters = document.querySelector<HTMLElement>(".letters")!;

const build = (import.meta.env.VITE_SENTRY_RELEASE as string | undefined) ?? "dev";
$("build").textContent = `build ${build.slice(0, 7)}`;

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const picture = drawStandIn();
const input = createInputHub();
const haptics = createHaptics();
let bus: SoundBus | null = null;
let motionAnswered = !motionNeedsPermission();

let letter = ROSTER[0]!.letter;
let mode: WaitMode = "normal";
let sample: Sample | null = null;
let canvas: HTMLCanvasElement | null = null;
let ladder: Ladder = createLadder();
let level: Level = reducedMotion ? 3 : 0;
let startMs = 0;
let lastS = 0;
let raf = 0;
let winkUntil = 0;
let running = false;

for (const { letter: l } of ROSTER) {
  const b = document.createElement("button");
  b.textContent = l;
  b.dataset.letter = l;
  b.setAttribute("aria-pressed", "false");
  b.addEventListener("click", () => { letter = l; start(); });
  letters.appendChild(b);
}
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-wait]")) {
  b.setAttribute("aria-pressed", "false");
  b.addEventListener("click", () => { mode = b.dataset.wait as WaitMode; start(); });
}

function ensureBus(): SoundBus {
  if (!bus) {
    bus = createSoundBus();
    muteBtn.textContent = bus.muted ? "🔇" : "🔊";
  }
  bus.unlock();
  return bus;
}

muteBtn.addEventListener("click", () => {
  const b = ensureBus();
  b.setMuted(!b.muted);
  muteBtn.textContent = b.muted ? "🔇" : "🔊";
  muteBtn.setAttribute("aria-label", b.muted ? "Unmute" : "Mute");
  haptics.haptic(10);
});

invite.addEventListener("click", () => {
  // Motion permission and audio start in the same tap, neither waiting for the other.
  ensureBus();
  haptics.haptic(15);
  void requestMotion().then((ok) => {
    motionAnswered = true;
    invite.hidden = true;
    if (ok) input.startMotion();
  });
});
if (motionAnswered) input.startMotion();

function wink(text: string) {
  phrase.textContent = text;
  winkUntil = performance.now() + 3000;
}

function teardown() {
  cancelAnimationFrame(raf);
  if (sample) { try { sample.dispose(); } catch { /* a broken sample must not break the lab */ } }
  sample = null;
  canvas?.remove();
  canvas = null;
}

/** A still frame for reduced motion, the lowest quality step or no WebGL: a warm glow that resolves into the picture. */
function drawStill(c: HTMLCanvasElement, progress: number, reveal: number) {
  const g = c.getContext("2d")!;
  const W = c.width, H = c.height;
  g.globalAlpha = 1;
  g.fillStyle = "#000"; g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(W / 2, H * 0.55, 0, W / 2, H * 0.55, H * 0.5);
  glow.addColorStop(0, `hsla(36,100%,${55 + progress * 25}%,${0.35 + progress * 0.5})`);
  glow.addColorStop(0.4, "hsla(24,100%,45%,0.35)");
  glow.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = glow; g.fillRect(0, 0, W, H);
  if (reveal > 0) {
    g.globalAlpha = reveal;
    const img = picture.image, s = Math.max(W / img.width, H / img.height);
    g.drawImage(img, (W - img.width * s) / 2, (H - img.height * s) / 2, img.width * s, img.height * s);
    g.globalAlpha = 1;
  }
}

function sizeCanvas(c: HTMLCanvasElement): { w: number; h: number; scale: number } {
  const r = frameEl.getBoundingClientRect();
  const dpr = Math.min(1.5, window.devicePixelRatio || 1);
  const scale = dpr * (level < 3 ? LEVEL_SCALE[level as 0 | 1 | 2] : 1);
  c.width = Math.max(1, Math.round(r.width * scale));
  c.height = Math.max(1, Math.round(r.height * scale));
  return { w: r.width, h: r.height, scale };
}

function mount() {
  teardown();
  canvas = document.createElement("canvas");
  frameEl.insertBefore(canvas, frameEl.firstChild);
  input.attach(canvas);
  if (level >= 3) { sizeCanvas(canvas); return; }
  const entry = ROSTER.find((r) => r.letter === letter)!.entry;
  const b = ensureBus();
  const ctx: LabContext = { canvas, audio: b.audio, out: b.out, haptic: (p) => haptics.haptic(p), wink, picture };
  try {
    sample = entry.create();
    sample.init(ctx);
    sample.setQuality(Math.min(2, level) as 0 | 1 | 2);
    const { w, h, scale } = sizeCanvas(canvas);
    sample.resize(w, h, scale);
  } catch (err) {
    console.warn("[show-lab] sample failed, showing the still image", err);
    sample = null;
    level = 3;
    // A canvas that held a WebGL context cannot give a 2D one: start over on a fresh canvas.
    canvas.remove();
    canvas = document.createElement("canvas");
    frameEl.insertBefore(canvas, frameEl.firstChild);
    input.attach(canvas);
    sizeCanvas(canvas);
  }
}

function start() {
  ensureBus();
  haptics.haptic(12);
  startNote.hidden = true;
  if (!motionAnswered) invite.hidden = false;
  for (const b of letters.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.letter === letter));
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-wait]")) b.setAttribute("aria-pressed", String(b.dataset.wait === mode));
  level = reducedMotion ? 3 : 0;
  ladder = createLadder(level);
  phrase.textContent = "";
  winkUntil = 0;
  startMs = performance.now();
  lastS = startMs / 1000;
  mount();
  running = true;
  raf = requestAnimationFrame(tick);
}

function tick(nowMs: number) {
  if (!running) return;
  const s = nowMs / 1000;
  const dt = Math.min(0.1, Math.max(0, s - lastS));
  lastS = s;
  const reading = readClock(mode, nowMs - startMs);
  const frameInput = input.read(s);

  const stepped = level < 3 ? ladder.tick(dt) : null;
  if (stepped !== null) {
    level = stepped;
    if (level >= 3) mount();
    else if (sample && canvas) {
      sample.setQuality(level as 0 | 1 | 2);
      const { w, h, scale } = sizeCanvas(canvas);
      sample.resize(w, h, scale);
    }
  }

  if (sample) {
    try {
      sample.frame({ progress: reading.progress, reveal: reading.reveal, longWait: reading.longWait, t: (nowMs - startMs) / 1000, dt, input: frameInput });
    } catch (err) {
      console.warn("[show-lab] sample frame failed, showing the still image", err);
      level = 3; mount();
    }
  } else if (canvas) {
    drawStill(canvas, reading.progress, reading.reveal);
  }

  fill.style.width = `${(reading.progress * 100).toFixed(1)}%`;
  stage.textContent = stageLine(reading);
  if (winkUntil && nowMs > winkUntil) { phrase.textContent = ""; winkUntil = 0; }
  if (reading.done && !winkUntil && !phrase.textContent) phrase.textContent = "Your picture is ready!";
  frameEl.dataset.progress = reading.progress.toFixed(3);
  frameEl.dataset.reveal = reading.reveal.toFixed(3);
  frameEl.dataset.level = String(level);
  debug.textContent = `${letter} · ${mode} · ${(reading.elapsedMs / 1000).toFixed(0)}s · quality ${level === 3 ? "still" : level} · ${ladder.fps().toFixed(0)} fps · tilt ${input.motionLive ? "on" : "off"} · haptics ${haptics.kind}`;
  raf = requestAnimationFrame(tick);
}

let resizeTimer = 0;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    if (!canvas) return;
    const { w, h, scale } = sizeCanvas(canvas);
    sample?.resize(w, h, scale);
  }, 120);
});
document.addEventListener("visibilitychange", () => {
  if (!bus) return;
  if (document.hidden) void bus.audio.suspend(); else if (running) void bus.audio.resume();
});

// Test hook: lets the scripted lane force a quality level and read state without touching the sample code.
(window as unknown as { __showLab: unknown }).__showLab = {
  forceLevel(l: Level) { level = l; ladder = createLadder(l); if (running) { mount(); raf = requestAnimationFrame(tick); } },
  /** Jump the simulated clock to `ms` since the start (testing only; the sample sees time as before). */
  seek(ms: number) { startMs = performance.now() - ms; },
  /** Freeze the quality ladder (software-rendered test browsers are slow, not unusable phones). */
  holdLevel() { ladder = { level, tick: () => null, fps: () => 0 } as unknown as Ladder; },
  get level() { return level; },
};
