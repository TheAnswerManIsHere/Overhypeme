/**
 * @purpose Runs one celebration over the whole screen (prototype, #2186; plan docs/plans/PLAN_PURCHASE_CELEBRATION_LAB.md): starts silent, takes sound and tilt from the first tap inside it, steps down fast on a weak phone, and is gone at once on Close, Escape or Back. Touch, tilt, vibration, the mute and the easing are the drawing screen's own.
 * @subsystem membership
 */
import { createHaptics } from "@/components/ai-picture/show/haptics";
import { createInputHub, motionAccess, requestMotion } from "@/components/ai-picture/show/input";
import { readMuted, rememberMuted } from "@/components/ai-picture/show/sound";
import { createSound } from "./audio";
import { entrance } from "./entrance";
import { forge } from "./forge";
import { breakName, FACE } from "./lettering";
import type { Device, Direction, Purchase } from "./purchase";
import { reaction } from "./reaction";
import { crowd } from "./crowd";
import { sky } from "./sky";
import type { Scene, SceneContext } from "./scene";
import { createFlashLimit, createTimeline, LEGENDARY, PACK } from "./timeline";

const SCENES: Record<Direction, (c: SceneContext) => Scene> = { entrance, forge, reaction, sky, crowd };
const INVITE: Record<Direction, string> = { entrance: "Tap for sound. Drag the light.", forge: "Tap to strike, with sound.", reaction: "Tap to scatter them, with sound.", sky: "Tap or stroke the stars, with sound.", crowd: "Tap to make them roar." };
/** Under this for half a second, after a quarter of a second to settle, and it draws less. */
const SLOW_FPS = 24;
/** The first tap waits this long for its sound before its effect goes ahead without. */
const SOUND_WAIT_S = 0.2;

export interface Options { direction: Direction; purchase: Purchase; name: string; device: Device; onClosed: (how: "ended" | "left") => void }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ""): HTMLElementTagNameMap[K] => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return e; };

/** Resolves once the lettering's font is there, or soon enough without it. */
export const lettersReady = (): Promise<unknown> => Promise.race([document.fonts.load(`700 40px ${FACE}`, "ABC123Hy"), new Promise((r) => setTimeout(r, 1_500))]).catch(() => undefined);

export function celebrate({ direction, purchase, name, device, onClosed }: Options): () => void {
  const root = el("div", "celebration"), stage = el("div", "stage"), flashEl = el("div", "flash"), titleEl = el("div", "title"), said = el("p", "said"), inviting = INVITE[direction] + (purchase.legendary && motionAccess() === "ask" ? " Your phone may ask about motion." : ""), invite = el("p", "invite", inviting);
  const close = el("button", "close", "Close"), mute = el("button", "mute");
  root.setAttribute("role", "dialog"); root.setAttribute("aria-modal", "true"); root.setAttribute("aria-label", "Purchase complete");
  for (const e of [stage, titleEl, flashEl, invite]) e.setAttribute("aria-hidden", "true");
  said.setAttribute("role", "status"); close.type = mute.type = "button";
  root.append(stage, titleEl, flashEl, said, invite, mute, close);
  const before = document.activeElement as HTMLElement | null, beneath = [...document.body.children] as HTMLElement[];
  for (const b of beneath) b.inert = true;
  document.body.append(root);
  // Added after the region exists, so a screen reader says it, once.
  requestAnimationFrame(() => { said.textContent = purchase.words; });
  close.focus({ preventScroll: true });

  let muted = readMuted(), gone = false, raf = 0, last: number | null = null, asking = false, tapped = false, shake = 0, glare = 0, level = device === "light" ? 1 : 0, avg = 1 / 60, slowFor = 0;
  let half: [number, number] = [0.5, 1];
  const sound = createSound(muted), timeline = createTimeline(purchase.legendary ? LEGENDARY : PACK), mayFlash = createFlashLimit();
  const haptics = createHaptics(), pending: Array<{ x: number; y: number; due: number }> = [];
  const showMute = () => { mute.textContent = muted ? "Sound off" : "Sound on"; mute.setAttribute("aria-pressed", String(muted)); mute.setAttribute("aria-label", "Mute"); };
  showMute();

  // ── the picture, or the still ─────────────────────────────────────────────
  const canvas = document.createElement("canvas");
  let gl = device === "reduced" ? null : canvas.getContext("webgl2", { alpha: false, antialias: device === "full", powerPreference: "high-performance" });
  let scene: Scene | null = null;
  const fit = () => {
    const w = Math.max(1, root.clientWidth), h = Math.max(1, root.clientHeight), unit = Math.min(w, h * 0.62);
    half = [w / unit / 2, h / unit / 2];
    const s = Math.min(window.devicePixelRatio || 1, [1.5, 0.8, 0.55][level]!);
    canvas.width = Math.round(w * s); canvas.height = Math.round(h * s);
    gl?.viewport(0, 0, canvas.width, canvas.height);
  };
  const still = () => {
    invite.style.display = mute.style.display = "none"; // nothing here plays or moves
    gl = null; scene?.dispose(); scene = null; canvas.remove(); titleEl.textContent = ""; root.dataset["level"] = "still";
    const s = el("div", "still"), lines = purchase.legendary ? [...breakName(name), "LEGENDARY"] : [`+${purchase.hy}`, "HYPIUM"];
    lines.forEach((l, i) => { const p = el("div", i === lines.length - 1 || !purchase.legendary ? "hot" : "", l); p.style.fontSize = `min(${Math.min(150 / l.length, 34)}vw, ${Math.min(90 / l.length, 21)}svh)`; s.append(p); });
    stage.append(s);
  };
  if (gl) {
    stage.append(canvas); fit(); root.dataset["level"] = String(level);
    try {
      scene = SCENES[direction]({
        gl, purchase, name, sound, light: () => level > 0, half: () => half, haptic: haptics.haptic,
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
    } catch (e) { console.error("celebration: showing the still", e); still(); }
  } else still();
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); if (!gone) still(); });

  // ── touch, sound and tilt ─────────────────────────────────────────────────
  if (haptics.surface) stage.append(haptics.surface.element);
  const target = haptics.surface?.target ?? stage, input = createInputHub(target);
  if (device !== "reduced" && motionAccess() === "ready") input.startMotion();
  // A phone counts a touch as the buyer's own act when it is lifted, so sound and tilt are asked for here, side by side.
  const lifted = () => {
    if (gone) return;
    sound.unlock();
    // A pack is over too soon to put a question in front of; it leans if tilt was ever allowed.
    if (device === "reduced" || !purchase.legendary || asking || motionAccess() !== "ask") return;
    asking = true;
    void requestMotion().finally(() => { asking = false; if (!gone && motionAccess() === "ready") input.startMotion(); });
  };
  target.addEventListener("pointerup", lifted); target.addEventListener("click", lifted);
  mute.addEventListener("click", () => { muted = !muted; rememberMuted(muted); sound.setMuted(muted); showMute(); });

  // ── leaving ───────────────────────────────────────────────────────────────
  history.pushState({ celebration: true }, "");
  const end = (how: "ended" | "left", popped = false) => {
    if (gone) return;
    gone = true; cancelAnimationFrame(raf); sound.dispose(); navigator.vibrate?.(0); input.dispose();
    window.removeEventListener("popstate", back); window.removeEventListener("keydown", key); window.removeEventListener("resize", fit);
    const finish = () => { scene?.dispose(); gl?.getExtension("WEBGL_lose_context")?.loseContext(); root.remove(); };
    for (const b of beneath) b.inert = false;
    before?.focus({ preventScroll: true });
    if (!popped) history.back();
    if (how === "ended") { root.classList.add("leaving"); setTimeout(finish, 320); } else finish();
    onClosed(how);
  };
  const back = () => end("left", true);
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") end("left");
    else if (e.key === "Tab") { e.preventDefault(); (document.activeElement === close ? mute : close).focus(); }
  };
  window.addEventListener("popstate", back); window.addEventListener("keydown", key); window.addEventListener("resize", fit);
  close.addEventListener("click", () => end("left"));

  // ── each frame ────────────────────────────────────────────────────────────
  const frame = (now: number) => {
    if (gone) return;
    raf = requestAnimationFrame(frame);
    const s = now / 1000, real = last === null ? 1 / 60 : Math.max(0.001, s - last), dt = asking ? 0 : Math.min(0.1, real);
    last = s;
    const seen = input.read(s), heard = sound.state === "playing";
    for (const p of heard ? seen.downs : seen.ups) pending.push({ ...p, due: heard ? 0 : s + SOUND_WAIT_S });
    const now_ = asking ? [] : pending.filter((p) => sound.state === "playing" || p.due <= s);
    if (now_.length) { pending.splice(0); tapped = true; }
    const was = timeline.finaleAt;
    timeline.tick(dt, seen.pointers.length > 0, now_.length > 0);
    const at = timeline.finaleAt;
    if (at !== null && was === null) root.dataset["finale"] = timeline.t.toFixed(2);
    root.dataset["sound"] = sound.state;
    invite.textContent = timeline.ready ? "Now!" : inviting;
    invite.classList.toggle("now", timeline.ready);
    invite.hidden = at !== null || (tapped && !timeline.ready);
    if (scene) {
      scene.frame({ t: timeline.t, dt, after: at === null ? null : timeline.t - at, finale: at !== null && was === null, input: seen, taps: now_.map((p) => [(p.x - 0.5) * 2 * half[0], (0.5 - p.y) * 2 * half[1]]) });
      shake *= Math.exp(-dt * 6.5); glare *= Math.exp(-dt * 9);
      const px = shake > 0.01 ? shake * 20 : 0;
      stage.style.transform = titleEl.style.transform = px ? `translate(${(Math.sin(s * 91) * px).toFixed(1)}px, ${(Math.cos(s * 77) * px).toFixed(1)}px) rotate(${(Math.sin(s * 63) * px * 0.06).toFixed(2)}deg)` : "";
      flashEl.style.opacity = glare.toFixed(3);
      // Half a second of frames too slow to enjoy, and it draws less: a pack has no time to find out slowly.
      avg += (Math.min(real, 0.5) - avg) * 0.25;
      slowFor = timeline.t > 0.25 && avg > 1 / SLOW_FPS ? slowFor + real : 0;
      if (slowFor > 0.5 && level < 2) { level += 1; slowFor = 0; avg = 1 / 60; root.dataset["level"] = String(level); fit(); }
    }
    if (timeline.over) end("ended");
  };
  raf = requestAnimationFrame(frame);
  return () => end("left");
}
