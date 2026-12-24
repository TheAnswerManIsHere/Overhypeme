/**
 * @purpose Runs one celebration over the whole screen (docs/plans/PLAN_PURCHASE_CELEBRATION.md): in the browser's top layer, so everything beneath is inert whatever opens there; heard from the start where the browser allows it; on the wall clock however few frames are drawn; stepping down fast on a weak phone; and gone at once on Close, Escape or Back, which nothing beneath hears of. Touch, tilt, vibration, the mute and the easing are the drawing screen's own.
 * @subsystem membership
 */
import "./celebration.css";
import { createHaptics } from "@/components/ai-picture/show/haptics";
import { createInputHub, motionAccess, requestMotion } from "@/components/ai-picture/show/input";
import { readMuted, rememberMuted } from "@/components/ai-picture/show/sound";
import { focusReadingPosition } from "@/lib/dialogFocus";
import { mainHeading } from "@/lib/routeFocus";
import { takeArmedSound } from "./armedSound";
import { createSound } from "./audio";
import { crowd } from "./crowd";
import { entrance } from "./entrance";
import { forge } from "./forge";
import { breakName, FACE } from "./lettering";
import { secondLine, type Device, type Direction, type Purchase } from "./purchase";
import { reaction } from "./reaction";
import type { Scene, SceneContext } from "./scene";
import { sky } from "./sky";
import { createFlashLimit, createTimeline, LEGENDARY, PACE, PACK } from "./timeline";

const SCENES: Record<Direction, (c: SceneContext) => Scene> = { entrance, forge, reaction, sky, crowd };
const INVITE: Record<Direction, string> = { entrance: "Drag the light", forge: "Tap to strike", reaction: "Tap to scatter them", sky: "Stroke the stars", crowd: "Tap to make them roar" };
/** Under this for half a second, after a quarter of a second to settle, and it draws less. */
const SLOW_FPS = 24;
/** Pixels drawn for each on screen, by step; after the last comes the still. */
const SCALES = [1.5, 0.8, 0.55];
/** A browser that will allow sound does so within this; after it, the buyer is asked for a tap. */
const GRACE_S = 0.4;
/** The first tap waits this long for its sound before its effect goes ahead without. */
const SOUND_WAIT_S = 0.2;
const FADE_MS = 320;

export interface Options { direction: Direction; purchase: Purchase; name: string; turn: number; device: Device; onClosed: (how: "ended" | "left") => void }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ""): HTMLElementTagNameMap[K] => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return e; };

/** Resolves once the lettering's font is there for this name, or cannot be. */
export const lettersReady = (name: string): Promise<unknown> => document.fonts.load(`700 40px ${FACE}`, `${name.toUpperCase()}LEGENDARYHYPIUM+0123456789`).catch(() => undefined);

let shown = 0;

export function celebrate({ direction, purchase, name, turn, device, onClosed }: Options): () => void {
  const L = purchase.legendary, pace = L ? PACE : 1;
  const root = el("dialog", "celebration"), stage = el("div", "stage"), flashEl = el("div", "flash"), titleEl = el("div", "title"), said = el("p", "said"), invite = el("p", "invite");
  const close = el("button", "close", "Close"), mute = el("button", "mute");
  // Said outright, because what waits for a window to close looks for these.
  root.setAttribute("role", "dialog"); root.setAttribute("aria-modal", "true"); root.setAttribute("aria-label", "Purchase complete"); root.dataset["testid"] = "purchase-celebration"; root.dataset["celebration"] = direction;
  for (const e of [stage, titleEl, flashEl, invite]) e.setAttribute("aria-hidden", "true");
  said.setAttribute("role", "status"); close.type = mute.type = "button";
  root.append(stage, titleEl, flashEl, said, invite, mute, close);
  document.body.append(root);
  root.showModal();
  close.focus({ preventScroll: true });
  // Added once the region exists, so a screen reader says it, once.
  const saying = requestAnimationFrame(() => { said.append(purchase.words, el("small", "", secondLine(purchase, name))); });

  let muted = readMuted(), gone = false, raf = 0, last: number | null = null, asking = false, tapped = false, shake = 0, glare = 0, level = device === "light" ? 1 : 0, avg = 1 / 60, slowFor = 0, began: number | null = null;
  let half: [number, number] = [0.5, 1];
  const sound = createSound(muted, takeArmedSound()), timeline = createTimeline(L ? LEGENDARY : PACK), mayFlash = createFlashLimit();
  const haptics = createHaptics(), pending: Array<{ x: number; y: number; due: number }> = [];
  sound.unlock();
  const showMute = () => { mute.textContent = muted ? "Sound off" : "Sound on"; mute.setAttribute("aria-pressed", String(muted)); mute.setAttribute("aria-label", "Mute"); };
  showMute();

  // ── the picture, or the still ─────────────────────────────────────────────
  const canvas = document.createElement("canvas");
  let gl = device === "reduced" ? null : canvas.getContext("webgl2", { alpha: false, antialias: device === "full", powerPreference: "high-performance" });
  let scene: Scene | null = null;
  const fit = () => {
    const w = Math.max(1, root.clientWidth), h = Math.max(1, root.clientHeight), unit = Math.min(w, h * 0.62);
    half = [w / unit / 2, h / unit / 2];
    const s = Math.min(window.devicePixelRatio || 1, SCALES[level]!);
    canvas.width = Math.round(w * s); canvas.height = Math.round(h * s);
    gl?.viewport(0, 0, canvas.width, canvas.height);
  };
  const drop = () => { try { scene?.dispose(); } catch { /* it has gone with its context */ } scene = null; };
  const still = () => {
    gl = null; drop(); canvas.remove(); titleEl.textContent = ""; stage.style.transform = ""; flashEl.style.opacity = "0"; root.dataset["level"] = "still";
    const s = el("div", "still"), lines = L ? [...breakName(name), "LEGENDARY"] : [`+${purchase.hy}`, "HYPIUM"];
    lines.forEach((l, i) => { const p = el("div", i === lines.length - 1 || !L ? "hot" : "", l); p.style.fontSize = `min(${Math.min(150 / l.length, 34)}vw, ${Math.min(90 / l.length, 21)}svh)`; s.append(p); });
    stage.append(s);
  };
  const failed = (e: unknown) => { console.error("celebration: showing the still", e); still(); };
  if (gl) {
    stage.append(canvas); fit(); root.dataset["level"] = String(level);
    try {
      scene = SCENES[direction]({
        gl, purchase, name, turn, sound, light: () => level > 0, half: () => half, haptic: haptics.haptic,
        shake: (a) => { shake = Math.max(shake, a); },
        flash: (a) => { if (mayFlash(timeline.t)) glare = Math.max(glare, a); },
        title(text, kind) {
          if (kind === "count") { titleEl.className = "title count"; titleEl.style.fontSize = ""; if (titleEl.textContent !== text) titleEl.textContent = text; return; }
          titleEl.className = "title fact";
          // The longest word sets the size, so none is ever broken.
          titleEl.style.fontSize = `min(${Math.min(12.5, 150 / Math.max(1, ...text.split(/\s|(?<=-)/).map((w) => w.length))).toFixed(1)}vw, 7.5svh, 72px)`;
          titleEl.replaceChildren(...text.split(" ").filter(Boolean).flatMap((w, i) => { const s = el("span", "", w); s.style.animationDelay = `${i * 0.07}s`; return [s, " "]; }));
        },
      });
    } catch (e) { failed(e); }
  } else still();
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); if (!gone && scene) still(); });

  // ── leaving, which nothing beneath hears of ───────────────────────────────
  const mark = `celebration-${Date.now()}-${++shown}`;
  const onTop = () => (history.state as { celebration?: string } | null)?.celebration === mark;
  /** A browser honours a Back step only when a touch has just happened, so this is made in the first one. */
  let step = false;
  const makeStep = () => {
    if (step) return;
    step = true;
    // The browser's own, not the patched one, which would tell the router.
    History.prototype.pushState.call(history, { celebration: mark }, "", window.location.href);
  };
  const end = (how: "ended" | "left", popped = false) => {
    if (gone) return;
    gone = true;
    cancelAnimationFrame(raf); cancelAnimationFrame(saying); sound.dispose(); navigator.vibrate?.(0); input.dispose();
    window.removeEventListener("keydown", key, true); window.removeEventListener("resize", fit);
    if (step && !popped && onTop()) {
      // Its own step goes with it, and that is not news to the page.
      const swallow = (e: Event) => { e.stopImmediatePropagation(); window.removeEventListener("popstate", swallow, true); };
      window.removeEventListener("popstate", back, true);
      window.addEventListener("popstate", swallow, true);
      history.back();
    } else window.removeEventListener("popstate", back, true);
    const finish = () => { drop(); gl?.getExtension("WEBGL_lose_context")?.loseContext(); if (root.open) root.close(); root.remove();
      // What had focus went with checkout: the reader starts at this page's heading, as after any change of page.
      const h = document.activeElement === document.body ? mainHeading() : null;
      if (h) focusReadingPosition(h);
    };
    if (how === "ended") { root.classList.add("leaving"); setTimeout(finish, FADE_MS); } else finish();
    onClosed(how);
  };
  function back(e: Event): void {
    if (!step || onTop()) return;
    e.stopImmediatePropagation();
    end("left", true);
  }
  function key(e: KeyboardEvent): void {
    // Before any window beneath, which listens for Escape too.
    if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); end("left"); }
  }
  window.addEventListener("popstate", back, true); window.addEventListener("keydown", key, true); window.addEventListener("resize", fit);
  root.addEventListener("cancel", (e) => { e.preventDefault(); end("left"); });
  close.addEventListener("click", () => end("left"));
  // A touch here is not the buyer taking the page over.
  for (const type of ["pointerdown", "touchstart", "wheel", "keydown", "click"] as const) root.addEventListener(type, (e) => { e.stopPropagation(); if (type === "wheel") e.preventDefault(); }, { passive: false });

  // ── touch, sound and tilt ─────────────────────────────────────────────────
  if (haptics.surface) stage.append(haptics.surface.element);
  const target = haptics.surface?.target ?? stage, input = createInputHub(target);
  if (device !== "reduced" && motionAccess() === "ready") input.startMotion();
  // A phone counts a touch as the buyer's own act when it is lifted, so sound and tilt are asked for here, side by side.
  const lifted = () => {
    if (gone) return;
    makeStep();
    sound.unlock();
    // A pack is over too soon to put a question in front of; it leans if tilt was ever allowed.
    if (!scene || !L || asking || motionAccess() !== "ask") return;
    asking = true;
    void requestMotion().finally(() => { asking = false; if (!gone && motionAccess() === "ready") input.startMotion(); });
  };
  target.addEventListener("pointerup", lifted); target.addEventListener("click", lifted);
  mute.addEventListener("click", () => { makeStep(); muted = !muted; rememberMuted(muted); sound.setMuted(muted); sound.unlock(); showMute(); });

  // ── each frame ────────────────────────────────────────────────────────────
  const words = () => {
    const held = sound.held && began !== null && timeline.t > GRACE_S;
    const ask = L && scene && motionAccess() === "ask" ? " Your phone may ask about motion." : "";
    return held ? `Tap for sound.${ask}` : scene ? `${INVITE[direction]}.${ask}` : "";
  };
  const frame = (now: number) => {
    if (gone) return;
    raf = requestAnimationFrame(frame);
    const s = now / 1000, real = last === null ? 0 : Math.max(0, s - last);
    last = s; began ??= s;
    // The phone's own question stops the story; nothing else does.
    const step_ = asking ? 0 : real, dt = Math.min(0.1, step_);
    const seen = input.read(s), heard = sound.state === "playing" || muted;
    for (const p of heard ? seen.downs : seen.ups) pending.push({ ...p, due: heard ? 0 : s + SOUND_WAIT_S });
    const taps = asking ? [] : pending.filter((p) => sound.state === "playing" || p.due <= s);
    if (taps.length) { pending.splice(0); tapped = true; }
    const was = timeline.finaleAt;
    timeline.tick(step_, seen.pointers.length > 0, taps.length > 0);
    const at = timeline.finaleAt, finale = at !== null && was === null;
    const text = timeline.ready && scene ? "Tap anywhere now!" : words();
    if (invite.textContent !== text) invite.textContent = text;
    invite.classList.toggle("now", timeline.ready && !!scene);
    invite.hidden = !text || (!sound.held && (at !== null || (tapped && !timeline.ready)));
    if (scene) {
      try {
        scene.frame({ t: timeline.t / pace, step: step_ / pace, dt, after: at === null ? null : timeline.t - at, finale, input: seen, taps: taps.map((p) => [(p.x - 0.5) * 2 * half[0], (0.5 - p.y) * 2 * half[1]]) });
      } catch (e) { failed(e); }
      shake *= Math.exp(-dt * 6.5); glare *= Math.exp(-dt * 9);
      const px = shake > 0.01 ? shake * 20 : 0;
      stage.style.transform = titleEl.style.transform = px ? `translate(${(Math.sin(s * 91) * px).toFixed(1)}px, ${(Math.cos(s * 77) * px).toFixed(1)}px) rotate(${(Math.sin(s * 63) * px * 0.06).toFixed(2)}deg)` : "";
      flashEl.style.opacity = glare.toFixed(3);
      // Half a second of frames too slow to enjoy, and it draws less: a pack has no time to find out slowly.
      if (real > 0) avg += (Math.min(real, 0.5) - avg) * 0.25;
      slowFor = s - began > 0.25 && avg > 1 / SLOW_FPS ? slowFor + real : 0;
      if (slowFor > 0.5) {
        level += 1; slowFor = 0; avg = 1 / 60;
        if (level >= SCALES.length) still(); else { root.dataset["level"] = String(level); fit(); }
      }
    } else if (finale) { sound.boom(L ? 1.4 : 0.7); sound.brass(L); }
    if (timeline.over) end("ended");
  };
  raf = requestAnimationFrame(frame);
  return () => end("left");
}
