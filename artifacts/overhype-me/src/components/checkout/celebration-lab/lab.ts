/**
 * @purpose The purchase celebration lab page (prototype, #2186; plan docs/plans/PLAN_PURCHASE_CELEBRATION_LAB.md): picks a direction, a pretend purchase, a name and a device, waits as a payment does, then plays it over a page with half-written work on it. PROTOTYPE, served only by the dev server.
 * @subsystem membership
 */
import "@fontsource/oswald/700.css";
import "@fontsource/inter/400.css";
import "@fontsource/inter/600.css";
import { motionAccess, requestMotion } from "@/components/ai-picture/show/input";
import { dealShow } from "@/components/ai-picture/show/deal";
import { celebrate, lettersReady } from "./celebration";
import { DIRECTIONS, PURCHASES, type Device, type Direction, type PurchaseId } from "./purchase";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const chosen = { direction: "turn" as Direction | "turn", purchase: "legendary" as PurchaseId, device: (matchMedia("(prefers-reduced-motion: reduce)").matches ? "reduced" : "full") as Device };
$("build").textContent = ((import.meta.env.VITE_SENTRY_RELEASE as string | undefined) ?? "dev").slice(0, 7);

for (const key of ["direction", "purchase", "device"] as const) {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>(`[data-${key}]`)];
  const show = () => { for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset[key] === chosen[key])); };
  for (const b of buttons) b.addEventListener("click", () => { Object.assign(chosen, { [key]: b.dataset[key] }); show(); });
  show();
}
const name = $<HTMLInputElement>("name");
$("long").addEventListener("click", () => { name.value = "Maximiliana Featherstonehaugh-Cholmondeley"; });
$("tilt").hidden = motionAccess() !== "ask";
$("tilt").addEventListener("click", () => { void requestMotion().then(() => { $("tilt").hidden = motionAccess() !== "ask"; }); });

/** Taking turns: a buyer meets all five before any comes back, with their own order for Legendary and for packs. */
const NAMES: Record<Direction, string> = { entrance: "The Entrance", forge: "The Forge", reaction: "The Reaction", sky: "The Sky", crowd: "The Crowd" };
function nextTurn(kind: string): Direction {
  const kept = (k: string, or: number) => { const n = Number(localStorage.getItem(k) ?? NaN); return Number.isInteger(n) ? n : or; };
  const seed = kept("celebrationLab.seed", Math.floor(Math.random() * 2 ** 31)), had = kept(`celebrationLab.${kind}`, 0);
  try { localStorage.setItem("celebrationLab.seed", String(seed)); localStorage.setItem(`celebrationLab.${kind}`, String(had + 1)); } catch { /* not remembered */ }
  return DIRECTIONS[dealShow(kind === "pack" ? seed + 1 : seed, DIRECTIONS.length, had)]!;
}

const waiting = $("waiting"), play = $<HTMLButtonElement>("play");
void lettersReady();
play.addEventListener("click", () => {
  play.disabled = true; waiting.hidden = false; $("last").textContent = "";
  // The time a real payment takes to be confirmed, so the press above is not the tap that starts the sound.
  void Promise.all([lettersReady(), new Promise((r) => setTimeout(r, 1_300))]).then(() => {
    waiting.hidden = true; play.disabled = false;
    const began = performance.now(), purchase = PURCHASES[chosen.purchase], direction = chosen.direction === "turn" ? nextTurn(purchase.legendary ? "legendary" : "pack") : chosen.direction;
    celebrate({
      direction, purchase, name: name.value.trim() || "Casey Morgan", device: chosen.device,
      onClosed: (how) => { $("last").textContent = `${NAMES[direction]}. ${how === "ended" ? "It ended by itself" : "You closed it"} after ${((performance.now() - began) / 1000).toFixed(1)} seconds.`; $("tilt").hidden = motionAccess() !== "ask"; },
    });
  });
});
