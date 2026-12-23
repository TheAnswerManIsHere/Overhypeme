/**
 * @purpose Runs one dealt animation in the drawing screen's frame (plan docs/plans/PLAN_DRAWING_SHOW_LIVE.md): loads it, hands it each frame's progress, input and quality, keeps its sound and vibration, gives it the finished picture whenever that arrives, and falls back to a still image. Everything it starts ends with `dispose`.
 * @subsystem visual-pipeline
 */
import { createHaptics } from "./haptics";
import { createInputHub, motionAccess, requestMotion } from "./input";
import { clamp } from "./math";
import { createLadder, LEVEL_SCALE } from "./quality";
import { loadShow, RECORDINGS, SURPRISES, type ShowName } from "./roster";
import { startSound, type ShowSound } from "./sound";
import type { QualityLevel, Show, ShowPicture } from "./types";

/** The reveal starts this long after the picture is ready, or when it has loaded if that is later, and takes this long. */
const REVEAL_DELAY_MS = 300;
const REVEAL_MS = 1_600;
/** A long press or a shake that the animation has said nothing about for this long gets the show's own line. */
const SURPRISE_AFTER_MS = 900;
/** Between two of those lines, so an insistent shaker reads one before the next. */
const SURPRISE_GAP_MS = 6_000;

export interface ShowMoment {
  bar: number;
  elapsedMs: number;
  longWait: boolean;
  /** Milliseconds since the server said the picture was ready, or null. */
  sinceDoneMs: number | null;
}

export interface HostOptions {
  name: ShowName;
  figure: "human" | "pet";
  /** Reduced motion: the still image from the start. */
  still: boolean;
  muted: boolean;
  /** The wait at an instant of the page's monotonic clock. The host only ever reads it. */
  moment: (mono: number) => ShowMoment;
  onWink: (text: string) => void;
  /** What is waiting for the member's tap. */
  onWaiting: (waiting: { sound: boolean; tilt: boolean }) => void;
}

export interface ShowHost {
  setPicture(picture: ShowPicture): void;
  setMuted(muted: boolean): void;
  /** The member tapped the invitation. */
  accept(): void;
  /** The server says the picture is ready: the sound fades out, and nothing asks for a tap any more. */
  finish(): void;
  dispose(): void;
}

export function mountShow(frame: HTMLElement, opts: HostOptions): ShowHost {
  let gone = false;
  let show: Show | null = null;
  let canvas: HTMLCanvasElement;
  /** The still image for good: asked for, or fallen back to. Before the show has loaded it only stands in. */
  let still = opts.still;
  let level: QualityLevel = 0;
  let picture: ShowPicture | null = null;
  let pictureAt = 0;
  let sound: ShowSound | null = null;
  let raf = 0;
  let last: number | null = null;
  /** Seconds into the wait when the show began, so its own clock runs smoothly from there. */
  let began: { mono: number; at: number } | null = null;
  /** A gesture waiting for the animation's own line, and when one last showed. */
  let surprise: { line: string; due: number } | null = null;
  let winkedAt = -Infinity;
  const ladder = createLadder();
  const haptics = createHaptics();
  const input = createInputHub(haptics.surface?.target ?? frame);
  const isDone = () => opts.moment(performance.now()).sinceDoneMs !== null;

  // ── the canvas ────────────────────────────────────────────────────────────
  function freshCanvas(): void {
    canvas?.remove();
    canvas = document.createElement("canvas");
    canvas.className = "block h-full w-full";
    canvas.dataset["testid"] = "ai-picture-show-canvas";
    frame.insertBefore(canvas, frame.firstChild);
  }
  function fit(): { w: number; h: number; scale: number } {
    const r = frame.getBoundingClientRect();
    const scale = Math.min(1.5, window.devicePixelRatio || 1) * (still ? 1 : LEVEL_SCALE[level]);
    canvas.width = Math.max(1, Math.round(r.width * scale));
    canvas.height = Math.max(1, Math.round(r.height * scale));
    return { w: r.width, h: r.height, scale };
  }

  // ── the still image: a warm glow that grows with the wait, then the picture ─
  function drawStill(): void {
    const g = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
    if (!g) return;
    const { width: W, height: H } = canvas;
    if (picture && isDone()) {
      const s = Math.max(W / picture.width, H / picture.height);
      g.drawImage(picture.image as CanvasImageSource, (W - picture.width * s) / 2, (H - picture.height * s) / 2, picture.width * s, picture.height * s);
      return;
    }
    const { bar } = opts.moment(performance.now());
    g.fillStyle = "#000"; g.fillRect(0, 0, W, H);
    const glow = g.createRadialGradient(W / 2, H * 0.55, 0, W / 2, H * 0.55, Math.max(W, H) * 0.5);
    glow.addColorStop(0, `hsla(36,100%,${55 + bar * 25}%,${0.35 + bar * 0.5})`);
    glow.addColorStop(0.4, "hsla(24,100%,45%,0.35)");
    glow.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = glow; g.fillRect(0, 0, W, H);
  }
  function showStill(): void {
    freshCanvas();
    fit();
    drawStill();
  }
  function fallBack(): void {
    if (gone || still) return;
    still = true;
    endShow();
    showStill();
    tell();
  }
  function endShow(): void {
    const s = show;
    show = null;
    try { s?.dispose(); } catch { /* a broken show must not break the screen */ }
  }

  // ── hidden rewards ────────────────────────────────────────────────────────
  function wink(text: string): void {
    winkedAt = performance.now();
    surprise = null;
    opts.onWink(text);
  }
  function watchForSurprise(now: number, press: boolean, shake: number): void {
    if (now - winkedAt < SURPRISE_GAP_MS) return;
    if (!surprise && (press || shake > 0.5)) surprise = { line: SURPRISES[opts.name][press ? "press" : "shake"], due: now + (press ? SURPRISE_AFTER_MS : 100) };
    if (surprise && now >= surprise.due) wink(surprise.line);
  }

  // ── the show ──────────────────────────────────────────────────────────────
  function begin(loaded: Show): void {
    freshCanvas();
    const mine = canvas;
    mine.addEventListener("webglcontextlost", () => { if (canvas === mine) fallBack(); });
    show = loaded;
    show.init({
      canvas, figure: opts.figure,
      sound: () => sound?.port ?? null,
      zap: (on) => sound?.zap(on),
      haptic: haptics.haptic,
      wink,
    });
    const { w, h, scale } = fit();
    show.resize(w, h, scale);
    if (picture) show.setPicture(picture);
  }
  function tick(now: number): void {
    raf = requestAnimationFrame(tick);
    if (document.hidden) { last = null; return; }
    const dt = last === null ? 1 / 60 : Math.max(0, (now - last) / 1000);
    last = now;
    const m = opts.moment(now);
    sound?.update(m.bar);
    const read = input.read(now / 1000);
    if (!show) { sound?.zap(false); return; } // no star left to let go of its electricity
    began ??= { mono: now, at: m.elapsedMs / 1000 };
    const stepped = ladder.tick(dt);
    if (stepped === 3) { fallBack(); return; }
    try {
      if (stepped !== null) {
        level = stepped;
        show.setQuality(stepped);
        const { w, h, scale } = fit();
        show.resize(w, h, scale);
      }
      const reveal = m.sinceDoneMs === null || !picture ? 0
        : clamp((now - Math.max(now - m.sinceDoneMs + REVEAL_DELAY_MS, pictureAt)) / REVEAL_MS);
      show.frame({ progress: m.bar, reveal, longWait: m.longWait, t: began.at + (now - began.mono) / 1000, dt: Math.min(0.1, dt), input: read });
      watchForSurprise(now, read.longPress !== null, read.shake);
    } catch (err) {
      console.warn("[drawing show] the animation failed; showing the still image", err);
      fallBack();
    }
  }

  // ── sound and tilt ────────────────────────────────────────────────────────
  function openSound(): void {
    if (gone || sound || isDone()) return;
    sound = startSound(RECORDINGS[opts.name], () => opts.moment(performance.now()).elapsedMs / 1000, tell);
    sound?.setHidden(document.hidden);
  }
  const wantsTilt = () => !still && motionAccess() === "ask";
  function tell(): void {
    if (gone) return;
    opts.onWaiting({ sound: sound?.needsTap ?? false, tilt: !isDone() && wantsTilt() });
  }

  const onTouch = () => sound?.unlock();
  // Some browsers stop the frames altogether out of sight: time away is not a slow frame.
  const onHidden = () => { last = null; sound?.setHidden(document.hidden); tell(); };
  let resizing = 0;
  const onResize = () => {
    // A running show is stretched, never re-laid: starting its ink again mid-wait would look like a restart.
    cancelAnimationFrame(resizing);
    resizing = requestAnimationFrame(() => { if (!gone && !show) { fit(); drawStill(); } });
  };

  if (haptics.surface) frame.appendChild(haptics.surface.element);
  showStill();
  if (!opts.still) {
    if (motionAccess() === "ready") input.startMotion();
    loadShow(opts.name).then((s) => { if (!gone) begin(s); }).catch((err) => {
      console.warn("[drawing show] could not start the animation; showing the still image", err);
      fallBack();
    });
  }
  if (!opts.muted) openSound();
  tell();
  raf = requestAnimationFrame(tick);
  // The still image keeps up with the wait; the show draws itself.
  const slow = setInterval(() => { if (!show) drawStill(); }, 1000);
  // A browser counts some of these as the tap that allows sound, and which one differs.
  const taps = ["pointerdown", "pointerup", "click"] as const;
  for (const t of taps) frame.addEventListener(t, onTouch);
  document.addEventListener("visibilitychange", onHidden);
  window.addEventListener("resize", onResize);

  return {
    setPicture(p) {
      if (gone) return;
      picture = p;
      pictureAt = performance.now();
      if (show) { try { show.setPicture(p); } catch { fallBack(); } } else drawStill();
    },
    setMuted(m) {
      if (m) { sound?.dispose(); sound = null; } else { openSound(); sound?.unlock(); }
      tell();
    },
    accept() {
      // Both are asked inside this one tap; neither waits for the other.
      sound?.unlock();
      haptics.haptic(15);
      if (!wantsTilt()) return;
      void requestMotion().then(() => {
        if (gone) return;
        if (motionAccess() === "ready") input.startMotion();
        tell();
      });
    },
    finish() {
      sound?.finish();
      tell();
    },
    dispose() {
      gone = true;
      cancelAnimationFrame(raf);
      cancelAnimationFrame(resizing);
      clearInterval(slow);
      for (const t of taps) frame.removeEventListener(t, onTouch);
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("resize", onResize);
      input.dispose();
      endShow();
      sound?.dispose();
      sound = null;
      haptics.surface?.element.remove();
      canvas.remove();
    },
  };
}
